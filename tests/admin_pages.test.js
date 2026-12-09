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
    const [profileButton, commentsButton, , restrictButton] = card.children[1].children;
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

test("clearing flags requires confirmation and refreshes the user list", async () => {
    const list = element();
    const filters = { ...element(), elements: { search: element(), level: element() } };
    const nodes = {
        "[data-user-list]": list, "[data-user-filters]": filters,
        "[data-users-previous]": element(), "[data-users-next]": element(), "[data-users-page]": element()
    };
    const user = { id: "123", username: "player", email: "player@example.test", flags: 3, restricted: true };
    let confirmed = false;
    let requests = 0;
    class FormDataMock {
        *[Symbol.iterator]() { yield ["search", ""]; yield ["level", "all"]; }
    }
    vm.runInNewContext(script("admin_users.js"), {
        document: { querySelector: selector => nodes[selector], createElement: element },
        adminStatus: element(),
        adminRequest: async (url, method, data) => {
            if (method === "PUT") {
                assert.equal(url, "/api/admin/users/123/flags");
                assert.deepEqual(Object.keys(data), []);
                requests++;
                user.flags = 0;
            }
            return { users: [user], hasMore: false };
        },
        makeButton: (text, action) => ({ textContent: text, action }),
        userLabel: (name, flags) => `${name} (${flags})`,
        window: { confirm: () => confirmed },
        URLSearchParams, FormData: FormDataMock, setTimeout, clearTimeout, console
    });
    await flush();
    const buttons = () => list.children[0].children[1].children;
    const clear = buttons().find(button => button.textContent === "Clear all flags");
    await clear.action();
    assert.equal(requests, 0);
    confirmed = true;
    await clear.action();
    assert.equal(requests, 1);
    assert.equal(user.restricted, true);
    assert.equal(list.children[0].children[0].children[0], "player (0)");
    assert.equal(buttons().some(button => button.textContent === "Clear all flags"), false);
});

test("pending review updates restrictions consistently and does not offer them for admins", async () => {
    const list = element();
    const pending = [
        { id: "1", userId: "player", username: "player", flags: 0, restricted: false },
        { id: "2", userId: "player", username: "player", flags: 0, restricted: false },
        { id: "3", userId: "admin", username: "admin", flags: 0, restricted: false, isAdmin: true },
        { id: "4", userId: "self", username: "self", flags: 0, restricted: false, isAdmin: true, isCurrentUser: true, isReply: true }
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
    const ownActions = list.children[3].children[3].children;
    assert.equal(ownActions.some(action => action.textContent === "Approve" || action.textContent === "Decline"), false);
    assert.equal(ownActions[0].textContent, "View more");
    assert.match(ownActions[1].textContent, /Another admin/);
    const restrict = list.children[0].children[3].children[2];
    await restrict.action(restrict);
    assert.equal(list.children[0].children[3].children[2].textContent, "Remove restriction");
    assert.equal(list.children[1].children[3].children[2].textContent, "Remove restriction");
});

test("user management grants and removes admin access only on other accounts", async () => {
    const list = element();
    const filters = { ...element(), elements: { search: element(), level: element() } };
    const nodes = {
        "[data-user-list]": list, "[data-user-filters]": filters,
        "[data-users-previous]": element(), "[data-users-next]": element(), "[data-users-page]": element()
    };
    const users = [
        { id: "self", username: "self", email: "self@example.test", isAdmin: true, isCurrentUser: true, flags: 2 },
        { id: "other", username: "other", email: "other@example.test", isAdmin: true, flags: 2 },
        { id: "player", username: "player", email: "player@example.test", isAdmin: false }
    ];
    const changes = [];
    let confirm = true;
    class FormDataMock {
        *[Symbol.iterator]() { yield ["search", ""]; yield ["level", "all"]; }
    }
    vm.runInNewContext(script("admin_users.js"), {
        document: { querySelector: selector => nodes[selector], createElement: element },
        adminStatus: element(),
        adminRequest: async (url, method, data) => {
            if (method === "PUT") {
                changes.push({ url, data });
                users.find(user => url.includes(`/${user.id}/`)).isAdmin = data.isAdmin;
                return { success: true };
            }
            return { users, hasMore: false };
        },
        makeButton: (text, action) => ({ textContent: text, action }),
        userLabel: name => name,
        window: { confirm: () => confirm },
        URLSearchParams, FormData: FormDataMock, setTimeout, clearTimeout, console
    });
    await flush();
    const buttons = index => list.children[index].children[1].children;
    assert.equal(buttons(0).some(button => button.textContent === "Remove admin"), false);
    assert.equal(buttons(0).some(button => button.textContent === "Clear all flags"), false);
    assert.equal(buttons(1).some(button => button.textContent === "Clear all flags"), true);
    assert.equal(buttons(1).at(-1).textContent, "Remove admin");
    assert.equal(buttons(2).at(-1).textContent, "Grant admin");

    confirm = false;
    await buttons(1).at(-1).action();
    assert.equal(changes.length, 0);
    confirm = true;
    await buttons(1).at(-1).action();
    assert.equal(changes[0].url, "/api/admin/users/other/admin");
    assert.equal(changes[0].data.isAdmin, false);
    assert.equal(buttons(1).at(-1).textContent, "Grant admin");
    await buttons(2).at(-1).action();
    assert.equal(changes[1].url, "/api/admin/users/player/admin");
    assert.equal(changes[1].data.isAdmin, true);
    assert.equal(buttons(2).at(-1).textContent, "Remove admin");
});
