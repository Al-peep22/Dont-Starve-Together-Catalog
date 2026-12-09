const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "header.js"
), "utf8");

function createHeader(fetchAccount) {
    const listeners = {};
    const accountLink = { textContent: "Loading account..." };
    const adminLinks = [{ hidden: true }, { hidden: true }];
    const element = {
        addEventListener() {},
        classList: { toggle() {} },
        setAttribute() {},
        contains() { return false; }
    };
    const header = {
        dataset: {},
        querySelectorAll: () => adminLinks,
        querySelector(selector) {
            if (selector === "[data-account-link]") return accountLink;
            if (selector === "[data-page-title]") return {};
            return element;
        }
    };
    const errors = [];
    const document = {
        querySelector: () => header,
        addEventListener: (name, callback) => { listeners[name] = callback; }
    };
    vm.runInNewContext(script, {
        document,
        console: { error: (...args) => errors.push(args) },
        fetch: url => url === "/pages/partials/header.html"
            ? Promise.resolve({ ok: true, text: async () => "" })
            : fetchAccount()
    });
    return { accountLink, adminLinks, listeners, errors };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
const accountResponse = user => ({ ok: true, json: async () => ({ user }) });

test("header displays account state and refreshes after account changes", async () => {
    let user = null;
    const header = createHeader(async () => accountResponse(user));
    await flush();
    assert.equal(header.accountLink.textContent, "Sign up / Log in");

    user = { username: "guest123" };
    await header.listeners["account-changed"]();
    assert.equal(header.accountLink.textContent, "Signed in as guest123");
    assert.ok(header.adminLinks.every(link => link.hidden));

    user = { username: "moderator", isAdmin: true };
    await header.listeners["account-changed"]();
    assert.ok(header.adminLinks.every(link => !link.hidden));

    user = null;
    await header.listeners["account-changed"]();
    assert.equal(header.accountLink.textContent, "Sign up / Log in");
    assert.ok(header.adminLinks.every(link => link.hidden));
});

test("a stale account response cannot overwrite a newer account change", async () => {
    let resolveFirst;
    let requests = 0;
    const header = createHeader(() => {
        requests += 1;
        return requests === 1
            ? new Promise(resolve => { resolveFirst = resolve; })
            : Promise.resolve(accountResponse({ username: "guest123" }));
    });
    await flush();
    await header.listeners["account-changed"]();
    resolveFirst(accountResponse(null));
    await flush();
    assert.equal(header.accountLink.textContent, "Signed in as guest123");
});

test("account lookup failures are reported rather than shown as signed out", async () => {
    const header = createHeader(async () => ({ ok: false, status: 500 }));
    await flush();
    assert.equal(header.accountLink.textContent, "Account unavailable");
    assert.equal(header.errors.length, 1);
});
