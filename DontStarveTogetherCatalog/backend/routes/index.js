// routes/index.js (Backend - runs in Node.js)
const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const multer = require("multer");
const { rateLimit } = require("express-rate-limit");
const router = express.Router();
const AppService = require("../app_service");
const UserService = require("../user_service");
const { createAuthMiddleware } = require("../middleware/auth");
const CommentService = require("../comment_service");
const { recoveryMailConfig, sendRecoveryEmail } = require("../recovery_mail");

const service = new AppService();
const userService = new UserService();
const commentService = new CommentService();
const { loadOptionalUser, requireCatalogAdmin } = createAuthMiddleware(userService);
const validCategories = new Set(["Boss", "Character", "Creature", "Item", "Recipe", "Ingredient", "World", "Event"]);
const formCategories = new Set(["Boss", "Character", "Creature", "Item", "Recipe"]);
// Match the detail URL mapping in frontend/js/catalog.js when changing routes.
const detailPages = {
    Boss: "/pages/Bosses/individual_boss.html",
    Character: "/pages/Characters/individual_character.html",
    Creature: "/pages/Creatures/individual_creatures.html",
    Item: "/pages/Items/individual_item.html",
    Recipe: "/pages/Recipes/individual_recipe.html",
    Ingredient: "/pages/Recipes/recipes.html",
    World: "/pages/World/individual_world.html",
    Event: "/pages/World/individual_event.html"
};
let indexesPromise;
const imageRoot = path.join(__dirname, "..", "..", "frontend", "images");
// Uploaded form images are stored in the image folder matching their catalog category.
const categoryImageFolders = {
    Boss: "bosses",
    Character: "character",
    Creature: "creatures",
    Item: "items",
    Recipe: path.join("food", "recipes")
};
const imageExtensions = { "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp" };

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (!Object.hasOwn(imageExtensions, file.mimetype)) {
            return cb(new Error("Only image files are allowed."));
        }
        cb(null, true);
    }
});

function ensureUserIndexes() {
    if (!indexesPromise) {
        indexesPromise = userService.ensureIndexes().catch(error => {
            indexesPromise = null;
            throw error;
        });
    }
    return indexesPromise;
}

function setSessionCookie(req, res, token) {
    res.cookie("catalog_session", token, {
        httpOnly: true,
        secure: Boolean(process.env.RENDER) || req.secure,
        sameSite: "lax",
        path: "/",
        maxAge: 30 * 24 * 60 * 60 * 1000
    });
}

const accountRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many account requests. Try again later." }
});

const recoveryRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many recovery requests. Try again later." }
});

function requireSameOriginJson(req, res, next) {
    res.set("Cache-Control", "no-store");
    if (req.method === "GET") {
        return next();
    }
    const origin = req.get("origin");
    const expectedOrigin = `${req.protocol}://${req.get("host")}`;
    if (
        req.get("X-Requested-With") !== "XMLHttpRequest" ||
        !req.is("application/json") ||
        (origin && origin !== expectedOrigin)
    ) {
        return res.status(403).json({ error: "Invalid request origin or content type." });
    }
    next();
}

router.use("/api/auth", requireSameOriginJson);
router.use("/api/favorites", requireSameOriginJson);
router.use("/api/fridge", requireSameOriginJson);
router.use("/api/comments", requireSameOriginJson);
router.use("/api/admin", requireSameOriginJson);

function requireUser(req, res, next) {
    if (!req.catalogUser) {
        return res.status(401).json({ error: "Sign in to manage your account." });
    }
    next();
}

function isValidAdminCode(code) {
    const expectedCode = (process.env.ADMIN_TOKEN || "").trim();
    if (typeof code !== "string" || !expectedCode) {
        return false;
    }
    const submitted = Buffer.from(code.trim());
    const expected = Buffer.from(expectedCode);
    return submitted.length === expected.length && crypto.timingSafeEqual(submitted, expected);
}

function adminCodeError(code) {
    if (code === undefined || code === "") {
        return null;
    }
    if (typeof code !== "string") {
        return { status: 400, error: "The catalog editor code must be a string." };
    }
    if (!(process.env.ADMIN_TOKEN || "").trim()) {
        return { status: 503, error: "Catalog editor access is not configured on this server." };
    }
    if (!isValidAdminCode(code)) {
        return { status: 403, error: "The catalog editor code is incorrect." };
    }
    return null;
}

function validateAccountInput(username, email, password) {
    return typeof username === "string" &&
        /^[a-zA-Z0-9_]{3,32}$/.test(username) &&
        typeof email === "string" &&
        email.length <= 254 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) &&
        typeof password === "string" &&
        password.length >= 12 &&
        password.length <= 256;
}

router.get("/api/lore/:pageNumber", async (req, res) => {
    const pageNumber = Number(req.params.pageNumber);
    if (!/^(0|[1-9]\d*)$/.test(req.params.pageNumber) || !Number.isSafeInteger(pageNumber)) {
        return res.status(400).json({ error: "Page number must be a non-negative integer." });
    }

    try {
        const result = await service.getLorePage(pageNumber);
        if (pageNumber !== 0 && !result.page) {
            return res.status(404).json({
                error: "That lore page was not found.",
                previousPage: result.previousPage,
                nextPage: result.nextPage
            });
        }
        res.json(result);
    } catch (error) {
        console.error("Error loading lore page:", error);
        res.status(500).json({ error: "Failed to load lore page." });
    }
});

router.post("/api/auth/register", accountRateLimit, async (req, res) => {
    const body = req.body || {};
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const password = body.password;
    if (!validateAccountInput(username, email, password)) {
        return res.status(400).json({
            error: "Use a 3-32 character username, a valid email address, and a password of at least 12 characters."
        });
    }
    const codeError = adminCodeError(body.admin_code);
    if (codeError) {
        return res.status(codeError.status).json({ error: codeError.error });
    }

    try {
        await ensureUserIndexes();
        const user = await userService.register({
            username,
            email,
            password,
            isAdmin: isValidAdminCode(body.admin_code)
        });
        const token = await userService.createSession(user._id, user.sessionVersion || 0);
        setSessionCookie(req, res, token);
        res.status(201).json({
            user: { username: user.username, email: user.email, isAdmin: user.isAdmin }
        });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ error: "That username or email address is already registered." });
        }
        console.error("Error registering account:", error);
        res.status(500).json({ error: "Failed to create account." });
    }
});

router.post("/api/auth/login", accountRateLimit, async (req, res) => {
    const body = req.body || {};
    const identifier = typeof body.identifier === "string" ? body.identifier.trim().toLowerCase() : "";
    const password = body.password;
    if (!identifier || identifier.length > 254 || typeof password !== "string" || password.length > 256) {
        return res.status(400).json({ error: "Enter a valid username or email and password." });
    }

    try {
        await ensureUserIndexes();
        const user = await userService.authenticate(identifier, password);
        if (!user) {
            return res.status(401).json({ error: "The username/email or password is incorrect." });
        }
        const codeError = adminCodeError(body.admin_code);
        if (codeError) {
            return res.status(codeError.status).json({ error: codeError.error });
        }
        if (isValidAdminCode(body.admin_code) && !user.isAdmin) {
            if (!await userService.grantAdmin(user._id)) {
                return res.status(403).json({ error: "Admin access must be restored by another administrator." });
            }
            user.isAdmin = true;
        }
        const token = await userService.createSession(user._id, user.sessionVersion || 0);
        setSessionCookie(req, res, token);
        res.json({ user: { username: user.username, email: user.email, isAdmin: user.isAdmin } });
    } catch (error) {
        console.error("Error signing in:", error);
        res.status(500).json({ error: "Failed to sign in." });
    }
});

router.post("/api/auth/recovery", recoveryRateLimit, async (req, res) => {
    const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
    if (email.length > 254 || !/^[^\s@,;:<>"()[\]\\]+@[^\s@,;:<>"()[\]\\]+\.[^\s@,;:<>"()[\]\\]+$/.test(email)) {
        return res.status(400).json({ error: "Enter a valid email address." });
    }
    let config;
    try {
        config = recoveryMailConfig();
    } catch (error) {
        console.error("Account recovery configuration error:", error.message);
        return res.status(503).json({ error: "Account recovery is not available right now." });
    }
    try {
        await ensureUserIndexes();
        const recovery = await userService.createRecovery(email);
        res.json({ message: "If an account exists for that email, a recovery message will be sent." });
        if (recovery) {
            sendRecoveryEmail(config, recovery).catch(error => {
                console.error("Failed to send account recovery email:", error.message);
            });
        }
    } catch (error) {
        console.error("Error requesting account recovery:", error);
        res.status(500).json({ error: "Unable to request account recovery." });
    }
});

router.post("/api/auth/reset", recoveryRateLimit, async (req, res) => {
    const body = req.body || {};
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    if (
        typeof body.token !== "string" || !/^[a-f0-9]{64}$/.test(body.token) ||
        (username && !/^[a-zA-Z0-9_]{3,32}$/.test(username)) ||
        typeof body.password !== "string" || body.password.length < 12 || body.password.length > 256
    ) {
        return res.status(400).json({ error: "Enter a valid recovery link, username, and password of at least 12 characters." });
    }
    try {
        await ensureUserIndexes();
        if (!await userService.resetCredentials(body.token, body.password, username)) {
            return res.status(400).json({ error: "This recovery link is invalid or has expired." });
        }
        res.json({ message: "Credentials updated. You can now sign in." });
    } catch (error) {
        if (error.code === 11000) {
            return res.status(409).json({ error: "That username is already registered." });
        }
        console.error("Error resetting credentials:", error);
        res.status(500).json({ error: "Unable to update your credentials." });
    }
});

router.post("/api/auth/logout", loadOptionalUser, async (req, res, next) => {
    try {
        await userService.deleteSession(req.catalogSessionToken);
        res.clearCookie("catalog_session", {
            httpOnly: true,
            secure: Boolean(process.env.RENDER) || req.secure,
            sameSite: "lax",
            path: "/"
        });
        res.status(204).end();
    } catch (error) {
        next(error);
    }
});

router.get("/api/auth/me", loadOptionalUser, (req, res) => {
    if (!req.catalogUser) {
        return res.json({ user: null });
    }
    res.json({
        user: {
            username: req.catalogUser.username,
            email: req.catalogUser.email,
            isAdmin: Boolean(req.catalogUser.isAdmin),
            restricted: Boolean(req.catalogUser.restricted)
        }
    });
});

router.get("/api/favorites", loadOptionalUser, requireUser, async (req, res, next) => {
    try {
        res.json(await userService.getFavorites(req.catalogUser._id));
    } catch (error) {
        next(error);
    }
});

router.get("/api/fridge", loadOptionalUser, requireUser, async (req, res, next) => {
    try {
        res.json(await userService.getFridge(req.catalogUser._id));
    } catch (error) {
        next(error);
    }
});

router.put("/api/fridge", loadOptionalUser, requireUser, async (req, res, next) => {
    const fridge = req.body?.fridge;
    if (!Array.isArray(fridge) || fridge.length > 500 || fridge.some(entry =>
        !entry || typeof entry.id !== "string" || !entry.id.trim() || entry.id.length > 200 ||
        !Number.isSafeInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 9999
    ) || new Set(fridge.map(entry => entry.id)).size !== fridge.length) {
        return res.status(400).json({ error: "Provide unique ingredient IDs and quantities from 1 to 9999." });
    }
    try {
        const entries = fridge.map(({ id, quantity }) => ({ id, quantity }));
        await userService.saveFridge(req.catalogUser._id, entries);
        res.json(entries);
    } catch (error) {
        next(error);
    }
});

router.post("/api/favorites", loadOptionalUser, requireUser, async (req, res, next) => {
    const { category, id, name } = req.body || {};
    if (
        (category !== "Lore" && !Object.hasOwn(detailPages, category)) ||
        typeof id !== "string" ||
        !id ||
        id.length > 200 ||
        typeof name !== "string" ||
        !name.trim() ||
        name.length > 200
    ) {
        return res.status(400).json({ error: "A valid content category, id, and name are required." });
    }

    let url;
    if (category === "Lore") {
        const pageNumber = Number(id);
        if (!/^(0|[1-9]\d*)$/.test(id) || !Number.isSafeInteger(pageNumber)) {
            return res.status(400).json({ error: "Lore favorite id must be a page number." });
        }
        url = `/pages/lore.html?page=${pageNumber}`;
    } else if (category === "Ingredient") {
        url = `${detailPages.Ingredient}?food=Ingredient&id=${encodeURIComponent(id)}`;
    } else {
        url = `${detailPages[category]}?id=${encodeURIComponent(id)}`;
    }

    try {
        await userService.addFavorite(req.catalogUser._id, {
            category,
            id,
            name: name.trim(),
            url,
            createdAt: new Date()
        });
        res.json(await userService.getFavorites(req.catalogUser._id));
    } catch (error) {
        next(error);
    }
});

router.delete("/api/favorites", loadOptionalUser, requireUser, async (req, res, next) => {
    const { category, id } = req.body || {};
    if (
        (category !== "Lore" && !Object.hasOwn(detailPages, category)) ||
        typeof id !== "string" ||
        !id ||
        id.length > 200
    ) {
        return res.status(400).json({ error: "A valid content category and id are required." });
    }

    try {
        await userService.removeFavorite(req.catalogUser._id, category, id);
        res.json(await userService.getFavorites(req.catalogUser._id));
    } catch (error) {
        next(error);
    }
});

router.use("/api/forms", requireSameOriginJson);

router.put("/api/forms/:category/:id", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    const { category, id } = req.params;
    const body = req.body || {};
    if (
        !formCategories.has(category) ||
        !/^[a-f\d]{24}$/i.test(id) ||
        typeof body.name !== "string" ||
        !body.name.trim() ||
        body.name.trim().length > 120 ||
        !body.fields ||
        typeof body.fields !== "object" ||
        Array.isArray(body.fields)
    ) {
        return res.status(400).json({ error: "A valid category, item id, name, and fields are required." });
    }

    const fields = {};
    for (const [key, value] of Object.entries(body.fields)) {
        if (
            !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) ||
            ["_id", "category", "catalogCategory", "name"].includes(key)
        ) {
            return res.status(400).json({ error: "The item contains an invalid field name." });
        }
        fields[key] = value;
    }

    try {
        const updated = await service.updateForm(category, id, {
            ...fields,
            name: body.name.trim(),
            category
        });
        if (!updated) {
            return res.status(404).json({ error: "That catalog entry was not found." });
        }
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.delete("/api/forms/:category/:id", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    const { category, id } = req.params;
    if (!formCategories.has(category) || !/^[a-f\d]{24}$/i.test(id)) {
        return res.status(400).json({ error: "A valid category and item id are required." });
    }

    try {
        const deleted = await service.deleteForm(category, id);
        if (!deleted) {
            return res.status(404).json({ error: "That catalog entry was not found." });
        }
        res.status(204).end();
    } catch (error) {
        next(error);
    }
});

function slugify(value) {
    return value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);
}

async function saveCategoryImage(category, file, fallbackName) {
    const folder = categoryImageFolders[category];
    const directory = path.join(imageRoot, folder);
    await fs.promises.mkdir(directory, { recursive: true });
    const baseName = slugify(path.parse(file.originalname).name) || slugify(fallbackName) || "image";
    const extension = imageExtensions[file.mimetype];
    let fileName = `${baseName}${extension}`;
    for (let attempt = 0; ; attempt++) {
        try {
            await fs.promises.writeFile(path.join(directory, fileName), file.buffer, { flag: "wx" });
            break;
        } catch (error) {
            if (error.code !== "EEXIST" || attempt > 5) {
                throw error;
            }
            fileName = `${baseName}_${Date.now()}${extension}`;
        }
    }
    return {
        filePath: path.join(directory, fileName),
        url: `images/${folder.split(path.sep).join("/")}/${fileName}`
    };
}

router.post("/create-form", loadOptionalUser, requireCatalogAdmin, upload.single("image"), async (req, res) => {
    let savedImage;
    try {
        const name = typeof req.body.name === "string" ? req.body.name.trim() : "";
        const category = req.body.category;
        if (!name || name.length > 120 || !formCategories.has(category)) {
            return res.status(400).send("A name and valid category are required.");
        }

        const newForm = { name, category };
        const numericFields = {
            Recipe: ["hunger", "sanity", "health"],
            Boss: ["health"],
            Character: ["health"],
            Creature: ["health"],
            Item: ["durability"]
        }[category];
        for (const field of numericFields) {
            const value = req.body[field];
            if (typeof value !== "string" || !value.trim() || !Number.isFinite(Number(value))) {
                return res.status(400).send(`${field} must be a number.`);
            }
            newForm[field] = Number(value);
        }

        if (typeof req.body.description === "string" && req.body.description.trim()) {
            newForm.description = req.body.description.trim();
        }
        if (typeof req.body.details === "string" && req.body.details.trim()) {
            let details;
            try {
                details = JSON.parse(req.body.details);
            } catch {
                return res.status(400).send("Additional details must be valid JSON.");
            }
            if (!details || typeof details !== "object" || Array.isArray(details)) {
                return res.status(400).send("Additional details must be a JSON object.");
            }
            for (const [key, value] of Object.entries(details)) {
                if (
                    !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key) ||
                    ["_id", "category", "catalogCategory", "name", "image"].includes(key) ||
                    Object.hasOwn(newForm, key)
                ) {
                    return res.status(400).send("Additional details contain an invalid or duplicate field name.");
                }
                newForm[key] = value;
            }
        }

        if (req.file) {
            savedImage = await saveCategoryImage(category, req.file, name);
            newForm.image = savedImage.url;
        }

        await service.addForm(newForm);
        if (req.get("X-Requested-With") === "XMLHttpRequest") {
            return res.status(201).json({ success: true, name, image: newForm.image || null });
        }
        res.redirect("/");
    } catch (err) {
        if (savedImage) {
            await fs.promises.unlink(savedImage.filePath).catch(() => {});
        }
        console.error("Error saving form:", err);
        res.status(500).send("Failed to create catalog entry.");
    }
});

const commentRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "Too many comments. Try again later." }
});
const objectIdPattern = /^[a-f\d]{24}$/i;

function publicComment(comment) {
    return {
        id: String(comment._id),
        username: comment.username,
        text: comment.text,
        parentId: comment.parentId ? String(comment.parentId) : null,
        createdAt: comment.createdAt
    };
}

function adminComment(comment) {
    return {
        ...publicComment(comment),
        userId: String(comment.userId),
        category: comment.category,
        entryId: comment.entryId,
        entryName: comment.entryName,
        status: comment.status
    };
}

router.get("/api/comments", async (req, res, next) => {
    const { category, id } = req.query;
    if (
        typeof category !== "string" || !Object.hasOwn(detailPages, category) || category === "Ingredient" ||
        typeof id !== "string" || !id || id.length > 200
    ) {
        return res.status(400).json({ error: "A valid category and entry id are required." });
    }
    try {
        res.json((await commentService.listApproved(category, id)).map(publicComment));
    } catch (error) {
        next(error);
    }
});

router.post("/api/comments", loadOptionalUser, requireUser, commentRateLimit, async (req, res, next) => {
    const { category, id, name, text, parentId } = req.body || {};
    if (
        typeof category !== "string" || !Object.hasOwn(detailPages, category) || category === "Ingredient" ||
        typeof id !== "string" || !id || id.length > 200 ||
        typeof name !== "string" || !name.trim() || name.length > 200 ||
        typeof text !== "string" || !text.trim() || text.trim().length > 1000 ||
        (parentId !== undefined && parentId !== null && (typeof parentId !== "string" || !objectIdPattern.test(parentId)))
    ) {
        return res.status(400).json({ error: "Enter a comment of up to 1000 characters for a valid entry." });
    }
    if (req.catalogUser.restricted && !req.catalogUser.isAdmin) {
        return res.status(403).json({ error: "Your account is under review and cannot comment right now." });
    }

    try {
        if (parentId) {
            const parent = await commentService.findById(parentId);
            if (!parent || parent.status !== "approved" || parent.category !== category || parent.entryId !== id) {
                return res.status(400).json({ error: "You can only reply to an approved comment on this entry." });
            }
        }
        const comment = await commentService.create({
            category,
            entryId: id,
            entryName: name.trim(),
            userId: req.catalogUser._id,
            username: req.catalogUser.username,
            text: text.trim(),
            parentId: parentId || null,
            status: "pending"
        });
        res.status(201).json({ comment: publicComment(comment), status: comment.status });
    } catch (error) {
        next(error);
    }
});

router.get("/api/admin/comments/pending", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    try {
        const comments = await commentService.listPending();
        const users = new Map();
        for (const comment of comments) {
            const key = String(comment.userId);
            if (!users.has(key)) {
                users.set(key, await userService.getUser(key));
            }
        }
        res.json(await Promise.all(comments.map(async comment => {
            const author = users.get(String(comment.userId));
            return {
                ...adminComment(comment),
                isReply: Boolean(comment.parentId),
                flags: author?.flags || 0,
                restricted: Boolean(author?.restricted),
                isAdmin: Boolean(author?.isAdmin),
                isCurrentUser: String(comment.userId).toLowerCase() === String(req.catalogUser._id).toLowerCase()
            };
        })));
    } catch (error) {
        next(error);
    }
});

router.get("/api/admin/comments/:id/thread", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    if (!objectIdPattern.test(req.params.id)) {
        return res.status(400).json({ error: "A valid comment id is required." });
    }
    try {
        res.json((await commentService.getThread(req.params.id)).map(adminComment));
    } catch (error) {
        next(error);
    }
});

for (const [action, status] of [["approve", "approved"], ["decline", "declined"]]) {
    router.post(`/api/admin/comments/:id/${action}`, loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
        if (!objectIdPattern.test(req.params.id)) {
            return res.status(400).json({ error: "A valid comment id is required." });
        }
        try {
            const existing = await commentService.findById(req.params.id);
            if (!existing || existing.status !== "pending") {
                return res.status(404).json({ error: "That comment is not pending." });
            }
            if (String(existing.userId).toLowerCase() === String(req.catalogUser._id).toLowerCase()) {
                return res.status(403).json({ error: "You cannot review your own comments." });
            }
            const comment = await commentService.review(req.params.id, status, req.catalogUser._id);
            if (!comment) {
                return res.status(404).json({ error: "That comment is not pending." });
            }
            if (status === "declined") {
                await userService.addFlag(comment.userId);
            }
            res.json({ success: true });
        } catch (error) {
            next(error);
        }
    });
}

router.get("/api/admin/users", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100) : "";
    const level = ["all", "admin", "user", "restricted", "flagged"].includes(req.query.level)
        ? req.query.level : "all";
    const pageValue = req.query.page === undefined ? "1" : req.query.page;
    const page = Number(pageValue);
    if (typeof pageValue !== "string" || !/^[1-9]\d*$/.test(pageValue) ||
        !Number.isSafeInteger(page) || !Number.isSafeInteger((page - 1) * 50)) {
        return res.status(400).json({ error: "A valid page number is required." });
    }
    try {
        const users = await userService.listUsers({ search, level, offset: (page - 1) * 50 });
        res.json({ hasMore: users.length > 50, users: users.slice(0, 50).map(user => ({
            id: String(user._id),
            username: user.username,
            email: user.email,
            isAdmin: Boolean(user.isAdmin),
            isCurrentUser: String(user._id) === String(req.catalogUser._id),
            restricted: Boolean(user.restricted),
            flags: user.flags || 0,
            createdAt: user.createdAt
        })) });
    } catch (error) {
        next(error);
    }
});

router.get("/api/admin/users/:id", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    if (!objectIdPattern.test(req.params.id)) {
        return res.status(400).json({ error: "A valid user id is required." });
    }
    try {
        const user = await userService.getUserProfile(req.params.id);
        if (!user) {
            return res.status(404).json({ error: "That user was not found." });
        }
        res.json({
            username: user.username,
            email: user.email,
            isAdmin: Boolean(user.isAdmin),
            restricted: Boolean(user.restricted),
            flags: user.flags || 0,
            createdAt: user.createdAt,
            favorites: (user.favorites || []).map(({ name, category, url }) => ({ name, category, url }))
        });
    } catch (error) {
        next(error);
    }
});

router.get("/api/admin/users/:id/comments", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    if (!objectIdPattern.test(req.params.id)) {
        return res.status(400).json({ error: "A valid user id is required." });
    }
    try {
        res.json((await commentService.listByUser(req.params.id)).map(adminComment));
    } catch (error) {
        next(error);
    }
});

router.put("/api/admin/users/:id/flags", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    if (!objectIdPattern.test(req.params.id)) {
        return res.status(400).json({ error: "A valid user id is required." });
    }
    if (req.params.id.toLowerCase() === String(req.catalogUser._id).toLowerCase()) {
        return res.status(403).json({ error: "You cannot clear your own flags." });
    }
    try {
        if (!await userService.clearFlags(req.params.id)) {
            return res.status(404).json({ error: "That user was not found." });
        }
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.put("/api/admin/users/:id/restriction", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    if (!objectIdPattern.test(req.params.id) || typeof req.body?.restricted !== "boolean") {
        return res.status(400).json({ error: "A valid user id and restriction value are required." });
    }
    try {
        if (!await userService.setRestricted(req.params.id, req.body.restricted)) {
            return res.status(404).json({ error: "That user was not found or cannot be restricted." });
        }
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.put("/api/admin/users/:id/admin", loadOptionalUser, requireCatalogAdmin, async (req, res, next) => {
    if (!objectIdPattern.test(req.params.id) || typeof req.body?.isAdmin !== "boolean") {
        return res.status(400).json({ error: "A valid user id and admin value are required." });
    }
    if (!req.body.isAdmin && req.params.id.toLowerCase() === String(req.catalogUser._id).toLowerCase()) {
        return res.status(403).json({ error: "You cannot remove your own admin access." });
    }
    try {
        if (!await userService.setAdmin(req.params.id, req.body.isAdmin)) {
            return res.status(404).json({ error: "That user was not found." });
        }
        res.json({ success: true });
    } catch (error) {
        next(error);
    }
});

router.get("/api/forms", async (req, res) => {
    try {
        const category = req.query.category;
        if (category !== undefined && (typeof category !== "string" || !validCategories.has(category))) {
            return res.status(400).json({ error: "Invalid category." });
        }

        const items = await service.getForms(category);
        res.json(items);
    } catch (err) {
        console.error("Error loading forms:", err);
        res.status(500).json({ error: "Failed to load catalog." });
    }
});

router.get("/api/ingredient-image/:id", (req, res, next) => {
    if (!/^[a-z0-9_-]{1,200}$/i.test(req.params.id)) {
        return res.status(400).json({ error: "Invalid ingredient image ID." });
    }
    try {
        const directory = path.join(__dirname, "..", "..", "frontend", "images", "food", "ingredients");
        const key = req.params.id.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (!key) return res.status(400).json({ error: "Invalid ingredient image ID." });
        const image = fs.readdirSync(directory, { withFileTypes: true })
            .filter(entry => entry.isFile() && /\.(png|webp)$/i.test(entry.name) &&
                path.parse(entry.name).name.toLowerCase().replace(/[^a-z0-9]/g, "") === key)
            .map(entry => entry.name).sort()[0];
        if (!image) return res.sendStatus(404);
        res.sendFile(path.join(directory, image));
    } catch (error) {
        next(error);
    }
});

router.get("/api/food-source-images", (req, res, next) => {
    try {
        const imageRoot = path.join(__dirname, "..", "..", "frontend", "images");
        const groups = [
            ["creatures", "Creatures"],
            [path.join("world", "plants"), "Plants"],
            [path.join("world", "biomes"), "Biomes / Events"],
            [path.join("items", "structures"), "Other sources"],
            [path.join("food", "ingredients"), "Other sources"]
        ];
        const images = {};
        function visit(directory, relative, group) {
            let entries;
            try {
                entries = fs.readdirSync(directory, { withFileTypes: true });
            } catch (error) {
                if (error.code === "ENOENT") return;
                throw error;
            }
            for (const entry of entries) {
                const child = path.join(directory, entry.name);
                const childRelative = path.join(relative, entry.name);
                if (entry.isDirectory()) {
                    visit(child, childRelative, group);
                } else if (entry.isFile() && /\.(png|webp|jpe?g|gif)$/i.test(entry.name)) {
                    const key = path.parse(entry.name).name.toLowerCase().replace(/[^a-z0-9]/g, "");
                    if (!Object.hasOwn(images, key)) {
                        images[key] = {
                            group,
                            url: `/images/${childRelative.split(path.sep).map(encodeURIComponent).join("/")}`
                        };
                    }
                }
            }
        }
        for (const [directory, group] of groups) {
            visit(path.join(imageRoot, directory), directory, group);
        }
        res.json(images);
    } catch (error) {
        next(error);
    }
});

module.exports = router;