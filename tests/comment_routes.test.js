const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");

test("comments wait for admin approval, flag declined authors, and respect restrictions", async t => {
    process.env.ADMIN_TOKEN = "test-admin-code";
    const accounts = new Map();
    const sessions = new Map();
    const comments = [];
    let sequence = 0;
    const hex = n => n.toString(16).padStart(24, "0");

    class FakeUserService {
        async ensureIndexes() {}
        async register(user) {
            const account = { ...user, _id: hex(++sequence), flags: 0, restricted: false };
            accounts.set(account._id, account);
            return account;
        }
        async createSession(userId) {
            const token = (++sequence).toString(16).padStart(64, "0");
            sessions.set(token, userId);
            return token;
        }
        async getSession(token) { return accounts.get(sessions.get(token)) || null; }
        async getUser(id) { return accounts.get(String(id)); }
        async addFlag(id) { accounts.get(String(id)).flags++; }
        async setRestricted(id, restricted) {
            const account = accounts.get(id);
            if (!account || account.isAdmin) return false;
            account.restricted = restricted;
            return true;
        }
        async listUsers({ search, level }) {
            return [...accounts.values()].filter(user =>
                (!search || user.username.includes(search)) &&
                (level !== "admin" || user.isAdmin));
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
        async getThread(id) {
            const parent = comments.find(comment => comment._id === comments.find(c => c._id === id).parentId);
            return parent ? [parent] : [];
        }
        async review(id, status) {
            const comment = comments.find(c => c._id === id && c.status === "pending");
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

    const adminId = [...accounts.values()].find(a => a.username === "moderator")._id;
    assert.equal((await send("PUT", `/api/admin/users/${adminId}/restriction`, admin, { restricted: true })).status, 404);
    const adminComment = await send("POST", "/api/comments", admin, { ...entry, text: "Official" });
    assert.equal((await adminComment.json()).status, "approved");
    const admins = await (await send("GET", "/api/admin/users?level=admin", admin)).json();
    assert.deepEqual(admins.map(entry => entry.username), ["moderator"]);
});
