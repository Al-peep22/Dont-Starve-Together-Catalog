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
    let server;

    express.static = (directory, ...options) => directory === lowercaseImages
        ? (req, res, next) => next()
        : originalStatic(directory, ...options);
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
    if (!server.listening) {
        await new Promise(resolve => server.once("listening", resolve));
    }
    const base = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${base}/add`)).status, 401);
    assert.equal((await fetch(`${base}/pages/add_form.html`)).status, 401);
    for (const url of ["/admin/comments", "/admin/users", "/pages/admin/users.html"]) {
        assert.equal((await fetch(base + url)).status, 401);
    }
    const frame = await fetch(`${base}/images/character/frame_wilson.png`);
    assert.equal(frame.status, 200);
    assert.match(frame.headers.get("content-type"), /^image\/png/);
    const missing = await fetch(`${base}/images/character/not-a-frame.png`);
    assert.equal(missing.status, 404);
});
