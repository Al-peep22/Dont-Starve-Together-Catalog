const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const express = require("express");

test("frame images are served when only the capitalized image directory contains them", async t => {
    const originalStatic = express.static;
    const originalListen = express.application.listen;
    const originalMongoUri = process.env.MONGO_URI;
    const projectDirectory = path.join(__dirname, "..", "DontStarveTogetherCatalog");
    const lowercaseImages = path.join(projectDirectory, "frontend", "images");
    const userServicePath = require.resolve("../DontStarveTogetherCatalog/backend/user_service");
    const previousUserService = require.cache[userServicePath];
    let server;

    require.cache[userServicePath] = {
        id: userServicePath, filename: userServicePath, loaded: true,
        exports: class {
            async getSession(token) {
                if (token === "a".repeat(64)) return { isAdmin: true };
                if (token === "b".repeat(64)) return { isAdmin: false };
                return null;
            }
        }
    };
    express.static = (directory, ...options) => {
        const serve = originalStatic(directory, ...options);
        return directory === lowercaseImages
            ? (req, res, next) => req.path === "/character/frame_wilson.png"
                ? next()
                : serve(req, res, next)
            : serve;
    };
    express.application.listen = function () {
        server = originalListen.call(this, 0, "127.0.0.1");
        return server;
    };
    process.env.MONGO_URI = "mongodb://127.0.0.1:27017";
    try {
        require("../DontStarveTogetherCatalog/backend/backend");
    } finally {
        express.static = originalStatic;
        express.application.listen = originalListen;
        if (originalMongoUri === undefined) {
            delete process.env.MONGO_URI;
        } else {
            process.env.MONGO_URI = originalMongoUri;
        }
    }

    t.after(() => new Promise(resolve => server.close(resolve)));
    t.after(() => {
        if (previousUserService) require.cache[userServicePath] = previousUserService;
        else delete require.cache[userServicePath];
        delete require.cache[require.resolve("../DontStarveTogetherCatalog/backend/backend")];
    });
    if (!server.listening) {
        await new Promise(resolve => server.once("listening", resolve));
    }
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const url of [
        "/add", "/pages/add_form.html", "/pages/%61dd_form.html",
        "/admin/comments", "/admin/users", "/pages/admin/comments.html",
        "/pages/admin/users.html", "/pages/%61dmin/users.html"
    ]) {
        assert.equal((await fetch(base + url)).status, 401);
        assert.equal((await fetch(base + url, {
            headers: { Cookie: `catalog_session=${"b".repeat(64)}` }
        })).status, 403);
        assert.equal((await fetch(base + url, {
            headers: { Cookie: `catalog_session=${"a".repeat(64)}` }
        })).status, 200);
    }
    assert.equal((await fetch(`${base}/pages/profile.html`)).status, 200);
    const home = await (await fetch(base + "/")).text();
    const titleUrl = home.match(/<img class="home-image" src="([^"]+)"/)[1];
    assert.equal(titleUrl, "/images/text/title_dst.png");
    const title = await fetch(base + titleUrl);
    assert.equal(title.status, 200);
    assert.match(title.headers.get("content-type"), /^image\/png/);
    const frame = await fetch(`${base}/images/character/frame_wilson.png`);
    assert.equal(frame.status, 200);
    assert.match(frame.headers.get("content-type"), /^image\/png/);
    const missing = await fetch(`${base}/images/character/not-a-frame.png`);
    assert.equal(missing.status, 404);
});
