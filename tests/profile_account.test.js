const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "profile.js"
), "utf8");
const htmlDirectory = path.join(__dirname, "..", "DontStarveTogetherCatalog", "frontend", "html");

test("admin page links are in the profile, not the shared navigation", () => {
    const profile = fs.readFileSync(path.join(htmlDirectory, "profile.html"), "utf8");
    const header = fs.readFileSync(path.join(htmlDirectory, "partials", "header.html"), "utf8");
    const links = profile.match(/<div data-profile-admin-links hidden>([\s\S]*?)<\/div>/)[1];
    for (const url of ["/add", "/admin/comments", "/admin/users"]) {
        assert.ok(links.includes(`href="${url}"`));
        assert.ok(!header.includes(`href="${url}"`));
    }
});

async function showAccountType(user) {
    const profileAdmin = { textContent: "" };
    const profileAdminLinks = { hidden: true };
    const profileStatus = { textContent: "" };
    const accountForms = { hidden: false };
    const profile = { hidden: true };
    const favoritesList = { replaceChildren() {}, append() {} };
    const profileName = { textContent: "" };
    const form = { addEventListener() {}, querySelector() { return { disabled: false }; } };
    const logoutButton = { addEventListener() {} };
    const elements = {
        "[data-profile-status]": profileStatus,
        "[data-account-forms]": accountForms,
        "[data-profile]": profile,
        "[data-profile-admin]": profileAdmin,
        "[data-profile-admin-links]": profileAdminLinks,
        "[data-favorites-list]": favoritesList,
        "[data-profile-name]": profileName,
        "[data-login-form]": form,
        "[data-register-form]": form,
        "[data-recovery-form]": form,
        "[data-reset-form]": form,
        "[data-logout]": logoutButton
    };
    const fetch = async url => url === "/api/auth/me"
        ? { ok: true, json: async () => ({ user }) }
        : { ok: true, json: async () => [] };

    vm.runInNewContext(script, {
        document: {
            querySelector: selector => elements[selector],
            querySelectorAll: () => [],
            dispatchEvent() {},
            createElement: () => ({ append() {} })
        },
        fetch,
        window: { location: { origin: "http://localhost" }, addEventListener() {} },
        URL, URLSearchParams,
        FormData,
        Event,
        console
    });
    await new Promise(resolve => setImmediate(resolve));
    return { text: profileAdmin.textContent, linksHidden: profileAdminLinks.hidden };
}

test("profile identifies catalog administrators and standard users", async () => {
    assert.deepEqual(
        await showAccountType({ username: "admin", isAdmin: true }),
        { text: "Account type: Catalog administrator", linksHidden: false }
    );
    assert.deepEqual(
        await showAccountType({ username: "player", isAdmin: false }),
        { text: "Account type: Standard user", linksHidden: true }
    );
});

test("favorites render linked cards with current catalog and lore images", async () => {
    function element(tag = "") {
        return {
            tag, children: [], listeners: {}, hidden: false, textContent: "",
            append(...items) { this.children.push(...items); },
            appendChild(item) { this.append(item); },
            replaceChildren(...items) { this.children = items; },
            querySelector(selector) { return this.children.find(child => child.tag === selector) || null; },
            addEventListener(name, callback) { this.listeners[name] = callback; },
            setAttribute() {},
            remove() {}
        };
    }
    const list = element();
    const status = element();
    const form = element();
    const elements = {
        "[data-profile-status]": status,
        "[data-account-forms]": element(),
        "[data-profile]": element(),
        "[data-profile-admin]": element(),
        "[data-profile-admin-links]": element(),
        "[data-favorites-list]": list,
        "[data-profile-name]": element(),
        "[data-login-form]": form,
        "[data-register-form]": form,
        "[data-recovery-form]": form,
        "[data-reset-form]": form,
        "[data-logout]": element()
    };
    const favorites = [
        { category: "Item", id: "axe", name: "Axe", url: "/pages/Items/individual_item.html?id=axe" },
        { category: "Item", id: "deleted", name: "Old item", url: "/pages/Items/individual_item.html?id=deleted" },
        { category: "Ingredient", id: "carrot", name: "Carrot", url: "/pages/Recipes/recipes.html?food=Ingredient&id=carrot" },
        { category: "Lore", id: "2", name: "Story", url: "/pages/lore.html?page=2" },
        { category: "Lore", id: "0", name: "Introduction", url: "/pages/lore.html?page=0" },
        { category: "World", id: "world", name: "World", url: "/pages/World/individual_world.html?id=world" }
    ];
    const calls = [];
    const errors = [];
    const context = vm.createContext({
        document: { querySelector: selector => elements[selector] || null, querySelectorAll: () => [], createElement: element },
        window: { location: { origin: "http://localhost" }, addEventListener() {} },
        fetch: async url => {
            calls.push(url);
            if (url === "/api/auth/me") return { ok: true, json: async () => ({ user: { username: "player" } }) };
            if (url === "/api/favorites") return { ok: true, json: async () => favorites };
            if (url === "/api/forms?category=Item") return { ok: true, json: async () => [{ _id: "axe", image: "images/items/axe.png" }] };
            if (url === "/api/forms?category=Ingredient") return { ok: true, json: async () => [{ _id: "carrot", name: "Carrot", image: "carrot.png" }] };
            if (url === "/api/lore/2") return { ok: true, json: async () => ({ page: { media: [{ type: "image", url: "images/story.png" }] } }) };
            return { ok: false, status: 500 };
        },
        URL, URLSearchParams, FormData, Event,
        console: { error: (...args) => errors.push(args) }
    });
    const jsDirectory = path.join(htmlDirectory, "..", "js");
    for (const name of ["recipes.js", "catalog.js", "profile.js"]) {
        vm.runInContext(fs.readFileSync(path.join(jsDirectory, name), "utf8"), context);
    }
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(list.children.length, favorites.length);
    const cards = list.children.map(item => item.children[0]);
    assert.equal(cards[0].href, "http://localhost/pages/Items/individual_item.html?id=axe");
    assert.equal(cards[0].children[1].textContent, "Axe");
    assert.equal(cards[0].children[0].querySelector("img").src, "/images/items/axe.png");
    assert.equal(cards[1].children[0].children[0].textContent, "Image unavailable");
    assert.equal(cards[2].href, "http://localhost/pages/Recipes/recipes.html?food=Ingredient&id=carrot");
    assert.equal(cards[2].children[0].querySelector("img").src, "/images/food/ingredients/carrot.png");
    assert.equal(cards[3].children[0].querySelector("img").src, "http://localhost/images/story.png");
    assert.equal(cards[4].children[0].querySelector("img").src, "/images/backgrounds/background_desk.png");
    assert.equal(cards[5].children[0].children[0].textContent, "Image unavailable");
    assert.equal(calls.filter(url => url === "/api/forms?category=Item").length, 1);
    assert.match(status.textContent, /Some favorite images could not be loaded/);
    assert.equal(errors.length, 1);
    cards[0].children[0].querySelector("img").listeners.error();
    assert.equal(cards[0].children[0].children[0].hidden, false);
});

test("sign-in submits the catalog editor code with the account credentials", async () => {
    let submittedBody;
    let signedInUser = null;
    const loginForm = {
        values: {
            identifier: "player",
            password: "a long test password",
            admin_code: "editor-secret"
        },
        addEventListener(eventName, handler) {
            if (eventName === "submit") this.submit = handler;
        },
        querySelector() { return { disabled: false }; },
        querySelectorAll() { return []; },
        reset() {}
    };
    const otherForm = {
        addEventListener() {},
        querySelector() { return { disabled: false }; }
    };
    const elements = {
        "[data-profile-status]": { textContent: "" },
        "[data-account-forms]": { hidden: false },
        "[data-profile]": { hidden: true },
        "[data-profile-admin]": { textContent: "" },
        "[data-profile-admin-links]": { hidden: true },
        "[data-favorites-list]": { replaceChildren() {}, append() {} },
        "[data-profile-name]": { textContent: "" },
        "[data-login-form]": loginForm,
        "[data-register-form]": otherForm,
        "[data-recovery-form]": otherForm,
        "[data-reset-form]": otherForm,
        "[data-logout]": { addEventListener() {} }
    };
    class FormDataMock {
        constructor(form) {
            this.values = Object.entries(form.values);
        }
        [Symbol.iterator]() {
            return this.values[Symbol.iterator]();
        }
    }

    vm.runInNewContext(script, {
        document: {
            querySelector: selector => elements[selector],
            querySelectorAll: () => [],
            dispatchEvent() {},
            createElement: () => ({ append() {} })
        },
        fetch: async (url, options = {}) => {
            if (url === "/api/auth/login") {
                submittedBody = JSON.parse(options.body);
                signedInUser = { username: "player", isAdmin: true };
                return { ok: true, status: 200, json: async () => ({ user: signedInUser }) };
            }
            if (url === "/api/auth/me") {
                return { ok: true, json: async () => ({ user: signedInUser }) };
            }
            return { ok: true, json: async () => [] };
        },
        window: { location: { origin: "http://localhost" }, addEventListener() {} },
        URL, URLSearchParams,
        FormData: FormDataMock,
        Event,
        console
    });

    await new Promise(resolve => setImmediate(resolve));
    await loginForm.submit({ preventDefault() {} });
    assert.deepEqual(submittedBody, {
        identifier: "player",
        password: "a long test password",
        admin_code: "editor-secret"
    });
});

test("recovery links open the reset form even when the profile page is already open", async () => {
    const panels = ["login", "register", "recovery", "reset"].map(name => ({
        dataset: { accountPanel: name }, hidden: name !== "login"
    }));
    const form = { addEventListener() {} };
    const accountForms = { hidden: true };
    const profile = { hidden: false };
    const elements = {
        "[data-profile-status]": { textContent: "" },
        "[data-account-forms]": accountForms,
        "[data-profile]": profile,
        "[data-profile-admin]": {},
        "[data-profile-admin-links]": {},
        "[data-favorites-list]": {},
        "[data-login-form]": form,
        "[data-register-form]": form,
        "[data-recovery-form]": form,
        "[data-reset-form]": form,
        "[data-logout]": form
    };
    let hashchange;
    let replaced;
    const adminInput = { disabled: true, value: "" };
    const adminDetails = {
        open: false,
        addEventListener(event, handler) { if (event === "toggle") this.toggle = handler; },
        querySelector() { return adminInput; }
    };
    const window = {
        location: { hash: "", pathname: "/pages/profile.html", search: "", origin: "http://localhost" },
        history: { replaceState: (state, title, url) => { replaced = url; } },
        addEventListener: (event, handler) => { if (event === "hashchange") hashchange = handler; }
    };
    vm.runInNewContext(script, {
        document: {
            querySelector: selector => elements[selector],
            querySelectorAll: selector => {
                if (selector === "[data-account-panel]") return panels;
                if (selector === "[data-admin-code-toggle]") return [adminDetails];
                return [];
            }
        },
        window, URLSearchParams, console,
        fetch: async () => ({ ok: true, json: async () => ({ user: null }) })
    });
    await new Promise(resolve => setImmediate(resolve));
    adminDetails.open = true;
    adminDetails.toggle();
    assert.equal(adminInput.disabled, false);
    adminInput.value = "editor-code";
    adminDetails.open = false;
    adminDetails.toggle();
    assert.equal(adminInput.disabled, true);
    assert.equal(adminInput.value, "");
    window.location.hash = `#recover=${"a".repeat(64)}`;
    hashchange();
    assert.equal(replaced, "/pages/profile.html");
    assert.equal(accountForms.hidden, false);
    assert.equal(profile.hidden, true);
    assert.deepEqual(panels.map(panel => panel.hidden), [true, true, true, false]);
});
