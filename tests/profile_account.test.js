const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "profile.js"
), "utf8");

async function showAccountType(user) {
    const profileAdmin = { textContent: "" };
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
    return profileAdmin.textContent;
}

test("profile identifies catalog administrators and standard users", async () => {
    assert.equal(
        await showAccountType({ username: "admin", isAdmin: true }),
        "Account type: Catalog administrator"
    );
    assert.equal(
        await showAccountType({ username: "player", isAdmin: false }),
        "Account type: Standard user"
    );
});
