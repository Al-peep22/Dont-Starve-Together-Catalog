const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = name => fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", name
), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));

function element() {
    return {
        children: [],
        hidden: false,
        disabled: false,
        textContent: "",
        append(...items) { this.children.push(...items); },
        replaceChildren(...items) { this.children = items; },
        addEventListener(name, callback) { this[name] = callback; },
        get childElementCount() { return this.children.length; }
    };
}

test("user management pages through results and opens profiles, comments, and restrictions", async () => {
    const list = element();
    const previous = element();
    const next = element();
    const label = element();
    const search = element();
    const level = element();
    const filters = { ...element(), elements: { search, level } };
    const status = element();
    const user = { id: "123", username: "player", email: "player@example.test", flags: 1, restricted: false };
    const calls = [];
    const nodes = {
        "[data-user-list]": list, "[data-user-filters]": filters,
        "[data-users-previous]": previous, "[data-users-next]": next, "[data-users-page]": label
    };
    class FormDataMock {
        *[Symbol.iterator]() { yield ["search", search.value || ""]; yield ["level", level.value || "all"]; }
    }
    const adminRequest = async (url, method, data) => {
        calls.push({ url, method, data });
        if (url.startsWith("/api/admin/users?")) {
            return { users: [user], hasMore: new URL(url, "http://localhost").searchParams.get("page") === "1" };
        }
        if (url.endsWith("/comments")) return [{ text: "Hello", status: "pending" }];
        if (url.endsWith("/restriction")) return { success: true };
        return { ...user, favorites: [{ name: "Axe", category: "Item", url: "/item" }] };
    };
    vm.runInNewContext(script("admin_users.js"), {
        document: { querySelector: selector => nodes[selector], createElement: element },
        adminStatus: status, adminRequest,
        makeButton: (text, action) => ({ textContent: text, action }),
        userLabel: name => name, entryLink: () => element(),
        window: { location: { origin: "http://localhost" } },
        URL, URLSearchParams, FormData: FormDataMock, setTimeout, clearTimeout, console
    });
    await flush();
    assert.equal(previous.disabled, true);
    assert.equal(next.disabled, false);

    next.click();
    await flush();
    assert.equal(label.textContent, "Page 2");
    assert.equal(next.disabled, true);
    assert.equal(previous.disabled, false);

    const card = list.children[0];
    const [profileButton, commentsButton, restrictButton] = card.children[1].children;
    await profileButton.action(profileButton);
    assert.equal(card.children[2].hidden, false);
    assert.equal(card.children[2].children[2].children[0].children[0].href, "http://localhost/item");
    await commentsButton.action(commentsButton);
    assert.equal(card.children[3].hidden, false);
    assert.match(card.children[3].children[0].children[1], /pending/);
    await restrictButton.action(restrictButton);
    assert.equal(calls.find(call => call.url.endsWith("/restriction")).data.restricted, true);

    level.value = "restricted";
    level.change();
    await flush();
    assert.equal(label.textContent, "Page 1");
    assert.match(calls.at(-1).url, /level=restricted.*page=1/);
});

test("pending review updates restrictions consistently and does not offer them for admins", async () => {
    const list = element();
    const pending = [
        { id: "1", userId: "player", username: "player", flags: 0, restricted: false },
        { id: "2", userId: "player", username: "player", flags: 0, restricted: false },
        { id: "3", userId: "admin", username: "admin", flags: 0, restricted: false, isAdmin: true }
    ];
    vm.runInNewContext(script("admin_comments.js"), {
        document: { querySelector: () => list, createElement: element },
        adminStatus: element(),
        adminRequest: async () => pending,
        makeButton: (text, action) => ({ textContent: text, action }),
        userLabel: () => element(), entryLink: () => element(), console
    });
    await flush();
    assert.equal(list.children[2].children[3].children.length, 2);
    const restrict = list.children[0].children[3].children[2];
    await restrict.action(restrict);
    assert.equal(list.children[0].children[3].children[2].textContent, "Remove restriction");
    assert.equal(list.children[1].children[3].children[2].textContent, "Remove restriction");
});
