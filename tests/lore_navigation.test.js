const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "lore.js"
), "utf8");

function element() {
    return {
        dataset: {},
        children: [],
        listeners: {},
        value: "",
        textContent: "",
        disabled: true,
        addEventListener(type, handler) { this.listeners[type] = handler; },
        append(...nodes) { this.children.push(...nodes); },
        replaceChildren(...nodes) { this.children = nodes; },
        setAttribute() {},
        dispatch(type, event = {}) { this.listeners[type](event); }
    };
}

async function loadPage(number, response) {
    const elements = {
        "[data-lore-status]": element(),
        "[data-lore-content]": element(),
        "#lore-page-number": element(),
        "[data-page-form]": element(),
        "[data-previous-page]": element(),
        "[data-next-page]": element(),
        "[data-current-page]": element()
    };
    const navigations = [];
    const context = vm.createContext({
        URL, URLSearchParams, console,
        window: {
            location: {
                search: `?page=${number}`,
                origin: "http://localhost",
                assign: url => navigations.push({ type: "assign", url }),
                replace: url => navigations.push({ type: "replace", url })
            }
        },
        document: {
            querySelector: selector => elements[selector],
            createElement: element
        },
        setupFavorite() {},
        fetch: async () => response
    });
    vm.runInContext(script, context);
    await new Promise(resolve => setImmediate(resolve));
    return { elements, navigations };
}

function success(previousPage, nextPage) {
    return {
        status: 200,
        ok: true,
        json: async () => ({
            previousPage, nextPage,
            page: { title: "Lore", paragraphs: [], media: [] }
        })
    };
}

test("arrows navigate to available neighbors and stop at both ends", async () => {
    const first = await loadPage(0, success(null, 2));
    assert.equal(first.elements["[data-previous-page]"].disabled, true);
    first.elements["[data-next-page]"].dispatch("click");
    assert.equal(first.navigations[0].url, "/pages/lore.html?page=2");

    const middle = await loadPage(2, success(0, 5));
    middle.elements["[data-previous-page]"].dispatch("click");
    assert.equal(middle.navigations[0].url, "/pages/lore.html?page=0");

    const last = await loadPage(5, success(2, null));
    assert.equal(last.elements["[data-next-page]"].disabled, true);
    last.elements["[data-previous-page]"].dispatch("click");
    assert.equal(last.navigations[0].url, "/pages/lore.html?page=2");
});

test("page entry navigates on blur or submit and clamps negative numbers", async () => {
    const blur = await loadPage(2, success(0, 5));
    blur.elements["#lore-page-number"].value = "5";
    blur.elements["#lore-page-number"].dispatch("blur");
    blur.elements["[data-next-page]"].dispatch("click");
    assert.deepEqual(blur.navigations, [{ type: "assign", url: "/pages/lore.html?page=5" }]);

    const submit = await loadPage(2, success(0, 5));
    submit.elements["#lore-page-number"].value = "-8";
    let prevented = false;
    submit.elements["[data-page-form]"].dispatch("submit", { preventDefault() { prevented = true; } });
    assert.equal(prevented, true);
    assert.equal(submit.navigations[0].url, "/pages/lore.html?page=0");

    const invalid = await loadPage(2, success(0, 5));
    invalid.elements["#lore-page-number"].value = "";
    invalid.elements["#lore-page-number"].dispatch("blur");
    assert.equal(invalid.navigations.length, 0);
    assert.match(invalid.elements["[data-lore-status]"].textContent, /whole page number/);
});

test("missing page numbers resolve to the nearest available page", async () => {
    for (const [requested, previousPage, nextPage, expected] of [
        [1, 0, 2, 0],
        [3, 2, 5, 2],
        [4, 2, 5, 5],
        [100, 5, null, 5],
        [10, 0, null, 0]
    ]) {
        const page = await loadPage(requested, {
            status: 404,
            ok: false,
            json: async () => ({ previousPage, nextPage })
        });
        assert.deepEqual(page.navigations, [{
            type: "replace",
            url: `/pages/lore.html?page=${expected}`
        }]);
    }
});
