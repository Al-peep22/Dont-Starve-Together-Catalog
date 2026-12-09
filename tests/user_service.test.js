const test = require("node:test");
const assert = require("node:assert/strict");
const { MongoClient, ObjectId } = require("mongodb");

process.env.MONGO_URI = "mongodb://127.0.0.1:27017";
const UserService = require("../DontStarveTogetherCatalog/backend/user_service");

test("accounts authenticate and keep separate, removable favorites", async t => {
    const accounts = [];
    const sessions = [];
    const collections = {
        catalog_accounts: {
            async insertOne(user) {
                user._id = `user-${accounts.length}`;
                accounts.push(user);
                return { insertedId: user._id };
            },
            async findOne(query) {
                if (query.$or) {
                    return accounts.find(user => query.$or.some(condition =>
                        Object.entries(condition).every(([key, value]) => user[key] === value)
                    )) || null;
                }
                return accounts.find(user => user._id === query._id) || null;
            },
            async updateOne(query, update) {
                const user = accounts.find(account => account._id === query._id);
                if (!user) return { matchedCount: 0 };
                if (update.$push) {
                    const favorite = update.$push.favorites;
                    if (!user.favorites.some(item => item.category === favorite.category && item.id === favorite.id)) {
                        user.favorites.push(favorite);
                    }
                } else if (update.$pull) {
                    const { category, id } = update.$pull.favorites;
                    user.favorites = user.favorites.filter(item => item.category !== category || item.id !== id);
                } else if (update.$set) {
                    Object.assign(user, update.$set);
                }
                return { matchedCount: 1 };
            }
        },
        sessions: {
            async insertOne(session) {
                sessions.push(session);
            },
            async findOne(query) {
                return sessions.find(session =>
                    session.tokenHash === query.tokenHash && session.expiresAt > query.expiresAt.$gt
                ) || null;
            },
            async deleteOne(query) {
                const index = sessions.findIndex(session => session.tokenHash === query.tokenHash);
                if (index >= 0) sessions.splice(index, 1);
            }
        }
    };
    t.mock.method(MongoClient.prototype, "connect", async function () { return this; });
    t.mock.method(MongoClient.prototype, "db", () => ({
        collection(name) { return collections[name]; }
    }));
    t.mock.method(MongoClient.prototype, "close", async () => {});

    const service = new UserService();
    const password = "a long test password";
    const first = await service.register({ username: "first", email: "first@example.test", password });
    const second = await service.register({
        username: "second",
        email: "second@example.test",
        password,
        isAdmin: true
    });

    assert.notEqual(accounts[0].passwordHash, password);
    assert.notEqual(accounts[0].passwordHash, accounts[1].passwordHash);
    assert.equal(first.isAdmin, false);
    assert.equal(second.isAdmin, true);
    assert.equal((await service.authenticate("first", password)).username, "first");
    assert.equal(await service.authenticate("first", "wrong password"), null);
    assert.equal(await service.authenticate("missing", password), null);
    await service.grantAdmin(first._id);
    assert.equal(accounts[0].isAdmin, true);

    const token = await service.createSession(first._id);
    assert.notEqual(sessions[0].tokenHash, token);
    assert.equal((await service.getSession(token)).username, "first");

    const favorite = { category: "Lore", id: "2", name: "Story", url: "/pages/lore.html?page=2" };
    await service.addFavorite(first._id, favorite);
    await service.addFavorite(first._id, favorite);
    assert.equal((await service.getFavorites(first._id)).length, 1);
    assert.deepEqual(await service.getFavorites(second._id), []);
    await service.removeFavorite(first._id, "Lore", "2");
    assert.deepEqual(await service.getFavorites(first._id), []);
    await service.saveFridge(first._id, [{ id: "carrot", quantity: 2 }]);
    assert.deepEqual(await service.getFridge(first._id), [{ id: "carrot", quantity: 2 }]);
    assert.deepEqual(await service.getFridge(second._id), []);
    await assert.rejects(service.saveFridge("missing", []), /Account no longer exists/);

    await service.deleteSession(token);
    assert.equal(await service.getSession(token), null);
});

test("user search escapes input and fetches the requested page", async t => {
    let query;
    let projection;
    let sort;
    let offset;
    let limit;
    const cursor = {
        sort(value) { sort = value; return this; },
        skip(value) { offset = value; return this; },
        limit(value) { limit = value; return this; },
        async toArray() { return []; }
    };
    t.mock.method(MongoClient.prototype, "connect", async function () { return this; });
    t.mock.method(MongoClient.prototype, "db", () => ({
        collection: () => ({
            find(filter, options) { query = filter; projection = options.projection; return cursor; }
        })
    }));
    t.mock.method(MongoClient.prototype, "close", async () => {});

    await new UserService().listUsers({ search: "a.*", level: "restricted", offset: 50 });
    assert.equal(query.$or[0].username.test("A.*"), true);
    assert.equal(query.$or[0].username.test("anything"), false);
    assert.equal(query.restricted, true);
    assert.deepEqual(sort, { username: 1 });
    assert.equal(offset, 50);
    assert.equal(limit, 51);
    assert.equal(projection.passwordHash, undefined);
});

test("admin access changes persist and revoked accounts cannot use the editor code", async t => {
    const user = { _id: new ObjectId(), isAdmin: false, restricted: true };
    const collection = {
        async updateOne(query, update) {
            if (!user._id.equals(query._id) || (query.adminRevoked && user.adminRevoked === true)) {
                return { matchedCount: 0 };
            }
            Object.assign(user, update.$set);
            return { matchedCount: 1 };
        },
        async findOne(query) { return user._id.equals(query._id) ? user : null; }
    };
    t.mock.method(MongoClient.prototype, "connect", async function () { return this; });
    t.mock.method(MongoClient.prototype, "db", () => ({ collection: () => collection }));
    t.mock.method(MongoClient.prototype, "close", async () => {});

    const service = new UserService();
    assert.equal(await service.grantAdmin(user._id), true);
    assert.equal(await service.setAdmin(String(user._id), false), true);
    assert.equal(user.isAdmin, false);
    assert.equal(user.adminRevoked, true);
    assert.equal(await service.grantAdmin(user._id), false);
    assert.equal(await service.setAdmin(String(user._id), true), true);
    assert.equal(user.isAdmin, true);
    assert.equal(user.adminRevoked, false);
    assert.equal(user.restricted, true);
    assert.equal(await service.setAdmin(String(new ObjectId()), true), false);
    await assert.rejects(service.grantAdmin(new ObjectId()), /Account no longer exists/);
});
