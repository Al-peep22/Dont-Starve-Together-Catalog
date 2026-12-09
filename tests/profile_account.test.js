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
        "[data-logout]": logoutButton
    };
    const fetch = async url => url === "/api/auth/me"
        ? { ok: true, json: async () => ({ user }) }
        : { ok: true, json: async () => [] };

    vm.runInNewContext(script, {
        document: {
            querySelector: selector => elements[selector],
            dispatchEvent() {},
            createElement: () => ({ append() {} })
        },
        fetch,
        window: { location: { origin: "http://localhost" } },
        URL,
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
        window: { location: { origin: "http://localhost" } },
        URL,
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
