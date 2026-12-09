const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const nodemailer = require("nodemailer");

test("recovery sends a private link without revealing account existence and resets credentials", async t => {
    const config = {
        MONGO_URI: "mongodb://127.0.0.1:27017",
        APP_ORIGIN: "https://catalog.example.test",
        SMTP_HOST: "smtp.example.test",
        SMTP_PORT: "587",
        SMTP_USER: "sender",
        SMTP_PASSWORD: "test-password",
        SMTP_FROM: "sender@example.test"
    };
    const oldEnv = {};
    for (const [key, value] of Object.entries(config)) {
        oldEnv[key] = process.env[key];
        process.env[key] = value;
    }
    t.after(() => {
        for (const [key, value] of Object.entries(oldEnv)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    const token = "a".repeat(64);
    let updated;
    const servicePath = require.resolve("../DontStarveTogetherCatalog/backend/user_service");
    const routerPath = require.resolve("../DontStarveTogetherCatalog/backend/routes");
    require.cache[servicePath] = {
        id: servicePath, filename: servicePath, loaded: true,
        exports: class {
            async ensureIndexes() {}
            async createRecovery(email) {
                return email === "player@example.test" ? { token, email, username: "player" } : null;
            }
            async resetCredentials(...args) { updated = args; return true; }
        }
    };
    t.after(() => {
        delete require.cache[servicePath];
        delete require.cache[routerPath];
    });
    let message;
    let transportOptions;
    t.mock.method(nodemailer, "createTransport", options => {
        transportOptions = options;
        return { async sendMail(mail) { message = mail; } };
    });

    const app = express();
    app.use(express.json());
    app.use(require(routerPath));
    const server = await new Promise(resolve => {
        const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
    });
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (url, body) => fetch(base + url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify(body)
    });

    const missing = await post("/api/auth/recovery", { email: "missing@example.test" });
    const found = await post("/api/auth/recovery", { email: " PLAYER@example.test " });
    assert.equal(missing.status, 200);
    assert.deepEqual(await found.json(), await missing.json());
    assert.equal(message.to, "player@example.test");
    assert.match(message.text, /Your username is player/);
    assert.ok(message.text.includes(`https://catalog.example.test/pages/profile.html#recover=${token}`));
    assert.equal(transportOptions.requireTLS, true);
    assert.equal(transportOptions.secure, false);

    const unsafe = await post("/api/auth/recovery", { email: "one,two@example.test" });
    assert.equal(unsafe.status, 400);
    const invalid = await post("/api/auth/reset", { token: "bad", password: "new secure password" });
    assert.equal(invalid.status, 400);
    const reset = await post("/api/auth/reset", { token, username: "New_Name", password: "new secure password" });
    assert.equal(reset.status, 200);
    assert.deepEqual(updated, [token, "new secure password", "new_name"]);

});

test("recovery mail requires a safe configured origin", () => {
    const { recoveryMailConfig } = require("../DontStarveTogetherCatalog/backend/recovery_mail");
    const config = {
        APP_ORIGIN: "http://example.test",
        SMTP_HOST: "smtp.example.test",
        SMTP_PORT: "587",
        SMTP_USER: "sender",
        SMTP_PASSWORD: "test-password",
        SMTP_FROM: "sender@example.test"
    };
    const oldEnv = {};
    for (const [key, value] of Object.entries(config)) {
        oldEnv[key] = process.env[key];
        process.env[key] = value;
    }
    try {
        assert.throws(() => recoveryMailConfig(), /HTTPS origin/);
        process.env.APP_ORIGIN = "http://localhost:3000";
        assert.equal(recoveryMailConfig().origin, "http://localhost:3000");
        delete process.env.SMTP_HOST;
        assert.throws(() => recoveryMailConfig(), /not configured/);
    } finally {
        for (const [key, value] of Object.entries(oldEnv)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
});
