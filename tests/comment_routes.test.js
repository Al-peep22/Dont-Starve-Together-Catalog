const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

test("comments wait for admin approval, flag declined authors, and respect restrictions", async t => {
    process.env.ADMIN_TOKEN = "test-admin-code";
    const accounts = new Map();
    const sessions = new Map();
    const comments = [];
    let sequence = 9;
    const hex = n => n.toString(16).padStart(24, "0");

    class FakeUserService {
        async ensureIndexes() {}
        async register(user) {
            const account = { ...user, _id: hex(++sequence), flags: 0, restricted: false };
            accounts.set(account._id, account);
            return account;
        }
        async authenticate(identifier, password) {
            return [...accounts.values()].find(user =>
                (user.username === identifier || user.email === identifier) && user.password === password
            ) || null;
        }
        async grantAdmin(id) {
            const account = accounts.get(String(id));
            if (account.adminRevoked) return false;
            account.isAdmin = true;
            return true;
        }
        async createSession(userId) {
            const token = (++sequence).toString(16).padStart(64, "0");
            sessions.set(token, userId);
            return token;
        }
        async getSession(token) { return accounts.get(sessions.get(token)) || null; }
        async getUser(id) { return accounts.get(String(id)); }
        async getUserProfile(id) { return accounts.get(String(id)) || null; }
        async addFlag(id) { accounts.get(String(id)).flags++; }
        async clearFlags(id) {
            const account = accounts.get(id);
            if (!account) return false;
            account.flags = 0;
            return true;
        }
        async setRestricted(id, restricted) {
            const account = accounts.get(id);
            if (!account || account.isAdmin) return false;
            account.restricted = restricted;
            return true;
        }
        async setAdmin(id, isAdmin) {
            const account = accounts.get(id);
            if (!account) return false;
            account.isAdmin = isAdmin;
            account.adminRevoked = !isAdmin;
            return true;
        }
        async listUsers({ search, level, offset }) {
            return [...accounts.values()].filter(user =>
                (!search || user.username.includes(search) || user.email.includes(search)) &&
                (level !== "admin" || user.isAdmin))
                .sort((a, b) => a.username.localeCompare(b.username))
                .slice(offset, offset + 51);
        }
    }
    class FakeCommentService {
        async create(comment) {
            const saved = { ...comment, _id: hex(100 + comments.length), createdAt: new Date() };
            comments.push(saved);
            return saved;
        }
        async findById(id) { return comments.find(comment => comment._id === id); }
        async listApproved(category, entryId) {
            return comments.filter(c => c.status === "approved" && c.category === category && c.entryId === entryId);
        }
        async listPending() { return comments.filter(comment => comment.status === "pending"); }
        async listByUser(id) { return comments.filter(comment => String(comment.userId) === id); }
        async getThread(id) {
            const parent = comments.find(comment => comment._id === comments.find(c => c._id === id).parentId);
            return parent ? [parent] : [];
        }
        async review(id, status, reviewerId) {
            const comment = comments.find(c => c._id === id && c.status === "pending" && String(c.userId) !== String(reviewerId));
            if (comment) comment.status = status;
            return comment || null;
        }
    }

    const paths = ["user_service", "app_service", "comment_service", "routes/index"]
        .map(name => require.resolve(`../DontStarveTogetherCatalog/backend/${name}`));
    const [userPath, appPath, commentPath, routerPath] = paths;
    for (const [file, exports] of [[userPath, FakeUserService], [appPath, class {}], [commentPath, FakeCommentService]]) {
        require.cache[file] = { id: file, filename: file, loaded: true, exports };
    }
    t.after(() => paths.forEach(file => delete require.cache[file]));

    const app = express();
    app.use(express.json());
    app.use(require(routerPath));
    const server = await new Promise(resolve => {
        const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const headers = { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" };
    const send = (method, url, cookie, body = {}) => fetch(base + url, {
        method, headers: cookie ? { ...headers, Cookie: cookie } : headers,
        body: method === "GET" ? undefined : JSON.stringify(body)
    });
    const register = async (username, extra = {}) => {
        const response = await send("POST", "/api/auth/register", null, {
            username, email: `${username}@example.test`, password: "a long test password", ...extra
        });
        return response.headers.get("set-cookie").split(";")[0];
    };
    const user = await register("player");
    const admin = await register("moderator", { admin_code: "test-admin-code" });
    const entry = { category: "Item", id: "abc", name: "Axe" };

    assert.equal((await send("POST", "/api/comments", null, { ...entry, text: "hi" })).status, 401);
    assert.equal((await send("GET", "/api/admin/comments/pending", user)).status, 403);

    const posted = await send("POST", "/api/comments", user, { ...entry, text: "Nice axe" });
    assert.equal((await posted.json()).status, "pending");
    assert.deepEqual(await (await send("GET", "/api/comments?category=Item&id=abc")).json(), []);

    const pending = await (await send("GET", "/api/admin/comments/pending", admin)).json();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].username, "player");
    assert.equal((await send("POST", `/api/admin/comments/${pending[0].id}/approve`, user)).status, 403);
    assert.equal((await send("POST", `/api/admin/comments/${pending[0].id}/approve`, admin)).status, 200);
    const visible = await (await send("GET", "/api/comments?category=Item&id=abc")).json();
    assert.equal(visible[0].text, "Nice axe");
    assert.equal((await send("POST", `/api/admin/comments/${pending[0].id}/approve`, admin)).status, 404);

    const reply = await send("POST", "/api/comments", user, { ...entry, text: "Reply", parentId: visible[0].id });
    assert.equal(reply.status, 201);
    const replyId = (await reply.json()).comment.id;
    assert.equal((await send("POST", "/api/comments", user, { ...entry, id: "other", text: "x", parentId: visible[0].id })).status, 400);
    const thread = await (await send("GET", `/api/admin/comments/${replyId}/thread`, admin)).json();
    assert.equal(thread[0].text, "Nice axe");

    assert.equal((await send("POST", `/api/admin/comments/${replyId}/decline`, admin)).status, 200);
    assert.equal([...accounts.values()].find(a => a.username === "player").flags, 1);

    const playerId = [...accounts.values()].find(a => a.username === "player")._id;
    assert.equal((await send("PUT", `/api/admin/users/${playerId}/restriction`, admin, { restricted: true })).status, 200);
    assert.equal((await send("POST", "/api/comments", user, { ...entry, text: "again" })).status, 403);
    assert.equal((await (await send("GET", "/api/auth/me", user)).json()).user.restricted, true);
    assert.equal((await send("PUT", `/api/admin/users/${playerId}/restriction`, user, { restricted: false })).status, 403);

    const adminId = [...accounts.values()].find(a => a.username === "moderator")._id;
    assert.equal((await send("PUT", `/api/admin/users/${adminId}/restriction`, admin, { restricted: true })).status, 404);
    const adminComment = await send("POST", "/api/comments", admin, { ...entry, text: "Official" });
    const adminCommentResult = await adminComment.json();
    assert.equal(adminCommentResult.status, "pending");
    assert.deepEqual((await (await send("GET", "/api/comments?category=Item&id=abc")).json()).map(c => c.text), ["Nice axe"]);
    const adminPending = await (await send("GET", "/api/admin/comments/pending", admin)).json();
    assert.equal(adminPending[0].isAdmin, true);
    assert.equal(adminPending[0].isCurrentUser, true);
    assert.equal((await send("POST", `/api/admin/comments/${adminCommentResult.comment.id}/approve`, admin)).status, 403);
    assert.equal((await send("POST", `/api/admin/comments/${adminCommentResult.comment.id}/decline`, admin)).status, 403);
    assert.equal(comments.find(comment => comment._id === adminCommentResult.comment.id).status, "pending");
    assert.equal(accounts.get(adminId).flags, 0);
    const otherAdmin = await register("reviewer", { admin_code: "test-admin-code" });
    const otherPending = await (await send("GET", "/api/admin/comments/pending", otherAdmin)).json();
    assert.equal(otherPending[0].isCurrentUser, false);
    assert.equal((await send("POST", `/api/admin/comments/${adminCommentResult.comment.id}/approve`, otherAdmin)).status, 200);
    assert.deepEqual((await (await send("GET", "/api/comments?category=Item&id=abc")).json()).map(c => c.text), ["Nice axe", "Official"]);
    const secondAdminComment = await (await send("POST", "/api/comments", admin, { ...entry, text: "Second" })).json();
    assert.equal((await send("POST", `/api/admin/comments/${secondAdminComment.comment.id}/decline`, otherAdmin)).status, 200);
    assert.equal(accounts.get(adminId).flags, 1);

    assert.equal((await send("GET", `/api/admin/users/${playerId}`, user)).status, 403);
    assert.equal((await send("GET", "/api/admin/users/not-an-id", admin)).status, 400);
    assert.equal((await send("GET", `/api/admin/users/${hex(999)}`, admin)).status, 404);
    accounts.get(playerId).favorites = [{ name: "Axe", category: "Item", url: "/pages/Items/individual_item.html?id=abc", internal: "not exposed" }];
    const profile = await (await send("GET", `/api/admin/users/${playerId}`, admin)).json();
    assert.equal(profile.username, "player");
    assert.equal(profile.restricted, true);
    assert.equal(profile.flags, 1);
    assert.equal(profile.favorites[0].name, "Axe");
    assert.equal(profile.favorites[0].internal, undefined);
    assert.equal(profile.password, undefined);
    const playerComments = await (await send("GET", `/api/admin/users/${playerId}/comments`, admin)).json();
    assert.deepEqual(playerComments.map(c => c.status), ["approved", "declined"]);

    const flagsUrl = id => `/api/admin/users/${id}/flags`;
    assert.equal((await send("PUT", flagsUrl(playerId), null)).status, 401);
    assert.equal((await send("PUT", flagsUrl(playerId), user)).status, 403);
    assert.equal((await send("PUT", flagsUrl("invalid"), admin)).status, 400);
    assert.equal((await send("PUT", flagsUrl(hex(999)), admin)).status, 404);
    assert.equal((await send("PUT", flagsUrl(adminId.toUpperCase()), admin)).status, 403);
    assert.equal(accounts.get(adminId).flags, 1);
    assert.equal((await send("PUT", flagsUrl(adminId), otherAdmin)).status, 200);
    assert.equal(accounts.get(adminId).flags, 0);
    assert.equal((await send("PUT", flagsUrl(playerId), admin)).status, 200);
    assert.equal(accounts.get(playerId).flags, 0);
    assert.equal(accounts.get(playerId).restricted, true);
    assert.deepEqual((await (await send("GET", `/api/admin/users/${playerId}/comments`, admin)).json()).map(c => c.status), ["approved", "declined"]);

    const admins = await (await send("GET", "/api/admin/users?level=admin", admin)).json();
    assert.deepEqual(admins.users.map(entry => entry.username), ["moderator", "reviewer"]);
    for (let i = 0; i < 55; i++) {
        const id = hex(1000 + i);
        accounts.set(id, { _id: id, username: `user${String(i).padStart(2, "0")}`, email: `${i}@example.test` });
    }
    const firstPage = await (await send("GET", "/api/admin/users?page=1", admin)).json();
    const secondPage = await (await send("GET", "/api/admin/users?page=2", admin)).json();
    assert.equal(firstPage.users.length, 50);
    assert.equal(firstPage.hasMore, true);
    assert.equal(secondPage.users.length, 8);
    assert.equal(secondPage.hasMore, false);
    assert.equal(new Set([...firstPage.users, ...secondPage.users].map(u => u.id)).size, 58);
    const searched = await (await send("GET", "/api/admin/users?search=54%40example.test", admin)).json();
    assert.deepEqual(searched.users.map(u => u.username), ["user54"]);
    assert.equal((await send("GET", "/api/admin/users?page=0", admin)).status, 400);

    const adminUrl = id => `/api/admin/users/${id}/admin`;
    assert.equal((await send("PUT", adminUrl(playerId), null, { isAdmin: true })).status, 401);
    assert.equal((await send("PUT", adminUrl(playerId), user, { isAdmin: true })).status, 403);
    assert.equal((await send("PUT", adminUrl("invalid"), admin, { isAdmin: true })).status, 400);
    assert.equal((await send("PUT", adminUrl(playerId), admin, { isAdmin: "true" })).status, 400);
    assert.equal((await send("PUT", adminUrl(hex(999)), admin, { isAdmin: true })).status, 404);
    assert.equal((await send("PUT", adminUrl(adminId.toUpperCase()), admin, { isAdmin: false })).status, 403);
    const listed = await (await send("GET", "/api/admin/users?search=moderator", admin)).json();
    assert.equal(listed.users[0].isCurrentUser, true);

    assert.equal((await send("PUT", adminUrl(playerId), admin, { isAdmin: true })).status, 200);
    assert.equal((await (await send("GET", "/api/auth/me", user)).json()).user.isAdmin, true);
    assert.equal(accounts.get(playerId).restricted, true);
    assert.equal((await send("PUT", adminUrl(adminId), user, { isAdmin: false })).status, 200);
    assert.equal((await send("GET", "/api/admin/users", admin)).status, 403);
    assert.equal((await (await send("GET", "/api/auth/me", admin)).json()).user.isAdmin, false);
    assert.equal((await send("POST", "/api/auth/login", null, {
        identifier: "moderator", password: "a long test password", admin_code: "test-admin-code"
    })).status, 403);
    assert.equal((await send("POST", "/api/auth/login", null, {
        identifier: "moderator", password: "a long test password"
    })).status, 200);
    assert.equal((await send("PUT", adminUrl(adminId), user, { isAdmin: true })).status, 200);
    assert.equal((await send("GET", "/api/admin/users", admin)).status, 200);
    assert.equal((await send("PUT", adminUrl(playerId), admin, { isAdmin: false })).status, 200);
    assert.equal(accounts.get(playerId).restricted, true);
    assert.equal((await send("POST", "/api/comments", user, { ...entry, text: "again" })).status, 403);
});
