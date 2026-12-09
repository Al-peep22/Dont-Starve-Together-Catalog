const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

test("account routes require sessions and persist favorites through sign-in", async t => {
    const accounts = new Map();
    const sessions = new Map();
    let sequence = 0;
    const previousAdminToken = process.env.ADMIN_TOKEN;
    process.env.ADMIN_TOKEN = "test-admin-code";
    t.after(() => {
        if (previousAdminToken === undefined) {
            delete process.env.ADMIN_TOKEN;
        } else {
            process.env.ADMIN_TOKEN = previousAdminToken;
        }
    });
    class FakeUserService {
        async ensureIndexes() {}
        async register(user) {
            const account = { ...user, _id: user.username, favorites: [] };
            accounts.set(user.username, account);
            return account;
        }
        async authenticate(identifier, password) {
            return [...accounts.values()].find(user =>
                (user.username === identifier || user.email === identifier) && user.password === password
            ) || null;
        }
        async grantAdmin(userId) {
            const account = accounts.get(userId);
            account.isAdmin = true;
            return true;
        }
        async createSession(userId) {
            const token = (++sequence).toString(16).padStart(64, "0");
            sessions.set(token, userId);
            return token;
        }
        async getSession(token) {
            return accounts.get(sessions.get(token)) || null;
        }
        async deleteSession(token) {
            sessions.delete(token);
        }
        async getFavorites(userId) {
            return accounts.get(userId).favorites;
        }
        async addFavorite(userId, favorite) {
            accounts.get(userId).favorites.push(favorite);
        }
        async removeFavorite(userId, category, id) {
            const account = accounts.get(userId);
            account.favorites = account.favorites.filter(item => item.category !== category || item.id !== id);
        }
        async getFridge(userId) { return accounts.get(userId).fridge || []; }
        async saveFridge(userId, fridge) { accounts.get(userId).fridge = fridge; }
    }

    let updatedEntry;
    let deletedEntry;
    let createdEntry;
    const userServicePath = require.resolve("../DontStarveTogetherCatalog/backend/user_service");
    const appServicePath = require.resolve("../DontStarveTogetherCatalog/backend/app_service");
    const routerPath = require.resolve("../DontStarveTogetherCatalog/backend/routes/index");
    require.cache[userServicePath] = { id: userServicePath, filename: userServicePath, loaded: true, exports: FakeUserService };
    require.cache[appServicePath] = {
        id: appServicePath, filename: appServicePath, loaded: true,
        exports: class {
            async getForms(category) { return [{ name: "Carrot", catalogCategory: category }]; }
            async addForm(entry) { createdEntry = entry; }
            async updateForm(category, id, fields) {
                updatedEntry = { category, id, fields };
                return true;
            }
            async deleteForm(category, id) {
                deletedEntry = { category, id };
                return true;
            }
        }
    };
    const commentServicePath = require.resolve("../DontStarveTogetherCatalog/backend/comment_service");
    require.cache[commentServicePath] = { id: commentServicePath, filename: commentServicePath, loaded: true, exports: class {} };
    t.after(() => {
        delete require.cache[commentServicePath];
        delete require.cache[userServicePath];
        delete require.cache[appServicePath];
        delete require.cache[routerPath];
    });

    const app = express();
    app.use(express.json());
    app.use(require(routerPath));
    const server = await new Promise(resolve => {
        const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" };
    const post = (url, body, cookie) => fetch(base + url, {
        method: "POST",
        headers: cookie ? { ...headers, Cookie: cookie } : headers,
        body: JSON.stringify(body)
    });

    const ingredients = await fetch(base + "/api/forms?category=Ingredient");
    assert.equal(ingredients.status, 200);
    assert.deepEqual(await ingredients.json(), [{ name: "Carrot", catalogCategory: "Ingredient" }]);
    const sourceImages = await fetch(base + "/api/food-source-images");
    assert.equal(sourceImages.status, 200);
    const imageMap = await sourceImages.json();
    assert.deepEqual(imageMap.carrotplant, {
        group: "Plants", url: "/images/world/plants/carrot_plant.webp"
    });
    assert.deepEqual(imageMap.bunnyman, {
        group: "Creatures", url: "/images/creatures/cave/bunnyman.png"
    });
    const ingredientImage = await fetch(base + "/api/ingredient-image/cooked_frog_legs");
    assert.equal(ingredientImage.status, 200);
    assert.match(ingredientImage.headers.get("content-type"), /^image\/webp/);
    assert.equal((await fetch(base + "/api/ingredient-image/not_an_ingredient")).status, 404);
    assert.equal((await fetch(base + "/api/ingredient-image/---")).status, 400);

    const anonymous = await post("/api/favorites", { category: "Lore", id: "2", name: "Story" });
    assert.equal(anonymous.status, 401);
    assert.equal((await fetch(base + "/api/fridge")).status, 401);
    const blocked = await fetch(base + "/api/auth/login", {
        method: "POST",
        headers: { ...headers, Origin: "https://other.example" },
        body: "{}"
    });
    assert.equal(blocked.status, 403);

    const password = "a long test password";
    const registration = await post("/api/auth/register", {
        username: "MixedCase", email: "test@example.test", password
    });
    assert.equal(registration.status, 201);
    const cookie = registration.headers.get("set-cookie").split(";")[0];
    assert.match(registration.headers.get("set-cookie"), /HttpOnly/);
    assert.match(registration.headers.get("set-cookie"), /SameSite=Lax/);
    assert.equal((await registration.json()).user.username, "mixedcase");

    const catalogId = "0123456789abcdef01234567";
    const deniedEdit = await fetch(`${base}/api/forms/Item/${catalogId}`, {
        method: "PUT",
        headers: { ...headers, Cookie: cookie },
        body: JSON.stringify({ name: "Unauthorized", fields: {} })
    });
    assert.equal(deniedEdit.status, 403);

    const adminRegistration = await post("/api/auth/register", {
        username: "catalogadmin",
        email: "admin@example.test",
        password,
        admin_code: " test-admin-code "
    });
    assert.equal(adminRegistration.status, 201);
    const adminCookie = adminRegistration.headers.get("set-cookie").split(";")[0];
    assert.equal((await adminRegistration.json()).user.isAdmin, true);
    const adminProfile = await fetch(`${base}/api/auth/me`, { headers: { Cookie: adminCookie } });
    assert.equal((await adminProfile.json()).user.isAdmin, true);

    const incorrectCodeRegistration = await post("/api/auth/register", {
        username: "regularuser",
        email: "regular@example.test",
        password,
        admin_code: "incorrect-code"
    });
    assert.equal(incorrectCodeRegistration.status, 403);
    assert.deepEqual(await incorrectCodeRegistration.json(), {
        error: "The catalog editor code is incorrect."
    });
    assert.equal(accounts.has("regularuser"), false);

    const regularRegistration = await post("/api/auth/register", {
        username: "regularuser", email: "regular@example.test", password
    });
    assert.equal(regularRegistration.status, 201);
    assert.equal((await regularRegistration.json()).user.isAdmin, false);

    const incorrectCodeLogin = await post("/api/auth/login", {
        identifier: "regularuser",
        password,
        admin_code: "incorrect-code"
    });
    assert.equal(incorrectCodeLogin.status, 403);
    assert.deepEqual(await incorrectCodeLogin.json(), {
        error: "The catalog editor code is incorrect."
    });

    delete process.env.ADMIN_TOKEN;
    const unconfiguredRegistration = await post("/api/auth/register", {
        username: "anotheruser", email: "another@example.test", password, admin_code: "test-admin-code"
    });
    assert.equal(unconfiguredRegistration.status, 503);
    assert.equal(accounts.has("anotheruser"), false);
    const unconfiguredLogin = await post("/api/auth/login", {
        identifier: "regularuser", password, admin_code: "test-admin-code"
    });
    assert.equal(unconfiguredLogin.status, 503);
    assert.deepEqual(await unconfiguredLogin.json(), {
        error: "Catalog editor access is not configured on this server."
    });
    const existingAdminLogin = await post("/api/auth/login", {
        identifier: "catalogadmin", password
    });
    assert.equal(existingAdminLogin.status, 200);
    assert.equal((await existingAdminLogin.json()).user.isAdmin, true);
    process.env.ADMIN_TOKEN = "test-admin-code";

    const deniedCreate = await fetch(`${base}/create-form`, {
        method: "POST",
        headers: { Cookie: cookie, "X-Requested-With": "XMLHttpRequest" },
        body: new FormData()
    });
    assert.equal(deniedCreate.status, 403);
    const createForm = new FormData();
    createForm.set("name", "Lantern");
    createForm.set("category", "Item");
    createForm.set("durability", "10");
    createForm.set("description", "A portable light source.");
    createForm.set("details", '{"damage": 34}');
    const createResponse = await fetch(`${base}/create-form`, {
        method: "POST",
        headers: { Cookie: adminCookie, "X-Requested-With": "XMLHttpRequest" },
        body: createForm
    });
    assert.equal(createResponse.status, 201);
    assert.deepEqual(createdEntry, {
        name: "Lantern",
        category: "Item",
        durability: 10,
        description: "A portable light source.",
        damage: 34
    });
    const invalidCreateForm = new FormData();
    invalidCreateForm.set("name", "Lantern");
    invalidCreateForm.set("category", "Item");
    invalidCreateForm.set("durability", "10");
    invalidCreateForm.set("details", "not-json");
    const invalidCreate = await fetch(`${base}/create-form`, {
        method: "POST",
        headers: { Cookie: adminCookie, "X-Requested-With": "XMLHttpRequest" },
        body: invalidCreateForm
    });
    assert.equal(invalidCreate.status, 400);

    const promotedLogin = await post("/api/auth/login", {
        identifier: "regularuser",
        password,
        admin_code: "test-admin-code"
    });
    assert.equal(promotedLogin.status, 200);
    assert.equal((await promotedLogin.json()).user.isAdmin, true);
    const promotedCookie = promotedLogin.headers.get("set-cookie").split(";")[0];
    assert.equal((await (await fetch(`${base}/api/auth/me`, {
        headers: { Cookie: promotedCookie }
    })).json()).user.isAdmin, true);

    const edit = await fetch(`${base}/api/forms/Item/${catalogId}`, {
        method: "PUT",
        headers: { ...headers, Cookie: adminCookie },
        body: JSON.stringify({ name: "Updated item", fields: { durability: 12 } })
    });
    assert.equal(edit.status, 200);
    assert.deepEqual(updatedEntry, {
        category: "Item",
        id: catalogId,
        fields: { durability: 12, name: "Updated item", category: "Item" }
    });
    const deleteEntry = await fetch(`${base}/api/forms/Item/${catalogId}`, {
        method: "DELETE",
        headers: { ...headers, Cookie: adminCookie },
        body: "{}"
    });
    assert.equal(deleteEntry.status, 204);
    assert.deepEqual(deletedEntry, { category: "Item", id: catalogId });

    const favoriteResponse = await post("/api/favorites", { category: "Lore", id: "2", name: "Story" }, cookie);
    assert.equal(favoriteResponse.status, 200);
    assert.equal((await favoriteResponse.json())[0].url, "/pages/lore.html?page=2");
    assert.equal((await post("/api/auth/logout", {}, cookie)).status, 204);
    assert.equal((await fetch(base + "/api/favorites", { headers: { Cookie: cookie } })).status, 401);

    const login = await post("/api/auth/login", { identifier: "MIXEDCASE", password });
    assert.equal(login.status, 200);
    const newCookie = login.headers.get("set-cookie").split(";")[0];
    const putFridge = (fridge, currentCookie = newCookie) => fetch(base + "/api/fridge", {
        method: "PUT",
        headers: { ...headers, Cookie: currentCookie },
        body: JSON.stringify({ fridge })
    });
    assert.equal((await putFridge([{ id: "carrot", quantity: 0 }])).status, 400);
    assert.equal((await putFridge([{ id: "carrot", quantity: 1 }, { id: "carrot", quantity: 2 }])).status, 400);
    const savedFridge = await putFridge([{ id: "carrot", quantity: 3 }]);
    assert.equal(savedFridge.status, 200);
    assert.deepEqual(await savedFridge.json(), [{ id: "carrot", quantity: 3 }]);
    assert.deepEqual(await (await fetch(base + "/api/fridge", { headers: { Cookie: newCookie } })).json(),
        [{ id: "carrot", quantity: 3 }]);
    assert.deepEqual(await (await fetch(base + "/api/fridge", { headers: { Cookie: adminCookie } })).json(), []);
    assert.equal((await fetch(base + "/api/fridge", {
        method: "PUT", headers: { ...headers, Origin: "https://other.example", Cookie: newCookie },
        body: JSON.stringify({ fridge: [] })
    })).status, 403);
    const favorites = await fetch(base + "/api/favorites", { headers: { Cookie: newCookie } });
    assert.equal((await favorites.json())[0].name, "Story");
    const removal = await fetch(base + "/api/favorites", {
        method: "DELETE",
        headers: { ...headers, Cookie: newCookie },
        body: JSON.stringify({ category: "Lore", id: "2" })
    });
    assert.deepEqual(await removal.json(), []);

    const ingredientFavorite = await post("/api/favorites", {
        category: "Ingredient", id: "carrot & greens", name: "Carrot"
    }, newCookie);
    assert.equal(ingredientFavorite.status, 200);
    assert.equal((await ingredientFavorite.json())[0].url,
        "/pages/Recipes/recipes.html?food=Ingredient&id=carrot%20%26%20greens");
    const ingredientRemoval = await fetch(base + "/api/favorites", {
        method: "DELETE",
        headers: { ...headers, Cookie: newCookie },
        body: JSON.stringify({ category: "Ingredient", id: "carrot & greens" })
    });
    assert.deepEqual(await ingredientRemoval.json(), []);
});
