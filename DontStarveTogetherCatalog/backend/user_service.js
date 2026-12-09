const crypto = require("crypto");
const { promisify } = require("util");
const { MongoClient, ObjectId } = require("mongodb");

const scrypt = promisify(crypto.scrypt);
const uri = process.env.MONGO_URI;
const databaseName = process.env.MONGO_DATABASE || "dst_catalog";
const sessionLifetimeMs = 30 * 24 * 60 * 60 * 1000;
const dummySalt = Buffer.alloc(16);
const dummyHash = Buffer.alloc(64);

if (!uri) {
    throw new Error("MONGO_URI must be configured before using account services.");
}

class UserService {
    async #withDatabase(callback) {
        const client = new MongoClient(uri);
        try {
            await client.connect();
            return await callback(client.db(databaseName));
        } finally {
            await client.close();
        }
    }

    async ensureIndexes() {
        return this.#withDatabase(async database => {
            await Promise.all([
                database.collection("catalog_accounts").createIndex({ username: 1 }, { unique: true }),
                database.collection("catalog_accounts").createIndex({ email: 1 }, { unique: true }),
                database.collection("catalog_accounts").createIndex({ recoveryTokenHash: 1 }, { sparse: true }),
                database.collection("sessions").createIndex({ tokenHash: 1 }, { unique: true }),
                database.collection("sessions").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
            ]);
        });
    }

    async register({ username, email, password, isAdmin = false }) {
        const salt = crypto.randomBytes(16);
        const passwordHash = await scrypt(password, salt, 64);
        const user = {
            username,
            email,
            passwordSalt: salt.toString("hex"),
            passwordHash: passwordHash.toString("hex"),
            isAdmin: Boolean(isAdmin),
            flags: 0,
            restricted: false,
            createdAt: new Date(),
            favorites: []
        };

        return this.#withDatabase(async database => {
            const result = await database.collection("catalog_accounts").insertOne(user);
            return {
                _id: result.insertedId,
                username: user.username,
                email: user.email,
                isAdmin: user.isAdmin
            };
        });
    }

    async authenticate(identifier, password) {
        return this.#withDatabase(async database => {
            const user = await database.collection("catalog_accounts").findOne({
                $or: [{ username: identifier }, { email: identifier }]
            });
            const salt = user ? Buffer.from(user.passwordSalt, "hex") : dummySalt;
            const storedHash = user ? Buffer.from(user.passwordHash, "hex") : dummyHash;
            const submittedHash = await scrypt(password, salt, 64);
            if (
                !user ||
                submittedHash.length !== storedHash.length ||
                !crypto.timingSafeEqual(submittedHash, storedHash)
            ) {
                return null;
            }
            return {
                _id: user._id,
                username: user.username,
                email: user.email,
                isAdmin: Boolean(user.isAdmin),
                sessionVersion: user.sessionVersion || 0
            };
        });
    }

    async grantAdmin(userId) {
        return this.#withDatabase(async database => {
            const accounts = database.collection("catalog_accounts");
            const result = await accounts.updateOne(
                { _id: userId, adminRevoked: { $ne: true } },
                { $set: { isAdmin: true } }
            );
            if (result.matchedCount) return true;
            if (!await accounts.findOne({ _id: userId }, { projection: { _id: 1 } })) {
                throw new Error("Account no longer exists.");
            }
            return false;
        });
    }

    async createSession(userId, sessionVersion = 0) {
        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const createdAt = new Date();
        await this.#withDatabase(database => database.collection("sessions").insertOne({
            userId,
            tokenHash,
            sessionVersion,
            createdAt,
            expiresAt: new Date(createdAt.getTime() + sessionLifetimeMs)
        }));
        return token;
    }

    async getSession(token) {
        if (!token) {
            return null;
        }
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        return this.#withDatabase(async database => {
            const session = await database.collection("sessions").findOne({
                tokenHash,
                expiresAt: { $gt: new Date() }
            });
            if (!session) {
                return null;
            }
            const user = await database.collection("catalog_accounts").findOne(
                { _id: session.userId },
                { projection: { username: 1, email: 1, favorites: 1, isAdmin: 1, flags: 1, restricted: 1, sessionVersion: 1 } }
            );
            if (!user || (session.sessionVersion || 0) !== (user.sessionVersion || 0)) return null;
            return user;
        });
    }

    async createRecovery(email) {
        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const user = await this.#withDatabase(database => database.collection("catalog_accounts").findOneAndUpdate(
            { email },
            { $set: { recoveryTokenHash: tokenHash, recoveryExpiresAt: new Date(Date.now() + 30 * 60 * 1000) } },
            { projection: { username: 1, email: 1 }, returnDocument: "after" }
        ));
        return user ? { token, username: user.username, email: user.email } : null;
    }

    async resetCredentials(token, password, username) {
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        const salt = crypto.randomBytes(16);
        const passwordHash = await scrypt(password, salt, 64);
        const fields = { passwordSalt: salt.toString("hex"), passwordHash: passwordHash.toString("hex") };
        if (username) fields.username = username;
        const result = await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            { recoveryTokenHash: tokenHash, recoveryExpiresAt: { $gt: new Date() } },
            { $set: fields, $unset: { recoveryTokenHash: "", recoveryExpiresAt: "" }, $inc: { sessionVersion: 1 } }
        ));
        return result.matchedCount > 0;
    }

    async listUsers({ search = "", level = "all", offset = 0 } = {}) {
        const filter = {};
        if (search) {
            const pattern = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
            filter.$or = [{ username: pattern }, { email: pattern }];
        }
        if (level === "admin") {
            filter.isAdmin = true;
        } else if (level === "user") {
            filter.isAdmin = { $ne: true };
            filter.restricted = { $ne: true };
        } else if (level === "restricted") {
            filter.restricted = true;
        } else if (level === "flagged") {
            filter.flags = { $gt: 0 };
        }
        return this.#withDatabase(database => database.collection("catalog_accounts")
            .find(filter, { projection: { username: 1, email: 1, isAdmin: 1, flags: 1, restricted: 1, createdAt: 1 } })
            .sort({ username: 1 })
            .skip(offset)
            .limit(51)
            .toArray());
    }

    async getUserProfile(userId) {
        return this.#withDatabase(database => database.collection("catalog_accounts").findOne(
            { _id: new ObjectId(userId) },
            { projection: { username: 1, email: 1, isAdmin: 1, flags: 1, restricted: 1, createdAt: 1, favorites: 1 } }
        ));
    }

    async getUser(userId) {
        return this.#withDatabase(database => database.collection("catalog_accounts").findOne(
            { _id: new ObjectId(userId) },
            { projection: { username: 1, email: 1, isAdmin: 1, flags: 1, restricted: 1 } }
        ));
    }

    async addFlag(userId) {
        await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            { _id: new ObjectId(userId) },
            { $inc: { flags: 1 } }
        ));
    }

    async clearFlags(userId) {
        const result = await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            { _id: new ObjectId(userId) },
            { $set: { flags: 0 } }
        ));
        return result.matchedCount > 0;
    }

    async setRestricted(userId, restricted) {
        const result = await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            { _id: new ObjectId(userId), isAdmin: { $ne: true } },
            { $set: { restricted: Boolean(restricted) } }
        ));
        return result.matchedCount > 0;
    }

    async setAdmin(userId, isAdmin) {
        const result = await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            { _id: new ObjectId(userId) },
            { $set: { isAdmin, adminRevoked: !isAdmin } }
        ));
        return result.matchedCount > 0;
    }

    async deleteSession(token) {
        if (!token) {
            return;
        }
        const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
        await this.#withDatabase(database => database.collection("sessions").deleteOne({ tokenHash }));
    }

    async addFavorite(userId, favorite) {
        await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            {
                _id: userId,
                favorites: { $not: { $elemMatch: { category: favorite.category, id: favorite.id } } }
            },
            { $push: { favorites: favorite } }
        ));
    }

    async removeFavorite(userId, category, id) {
        await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            { _id: userId },
            { $pull: { favorites: { category, id } } }
        ));
    }

    async getFavorites(userId) {
        return this.#withDatabase(async database => {
            const user = await database.collection("catalog_accounts").findOne(
                { _id: userId },
                { projection: { favorites: 1 } }
            );
            if (!user) {
                throw new Error("Account no longer exists.");
            }
            return user.favorites || [];
        });
    }

    async getFridge(userId) {
        return this.#withDatabase(async database => {
            const user = await database.collection("catalog_accounts").findOne(
                { _id: userId }, { projection: { fridge: 1 } }
            );
            if (!user) throw new Error("Account no longer exists.");
            return user.fridge || [];
        });
    }

    async saveFridge(userId, fridge) {
        const result = await this.#withDatabase(database => database.collection("catalog_accounts").updateOne(
            { _id: userId }, { $set: { fridge } }
        ));
        if (!result.matchedCount) throw new Error("Account no longer exists.");
    }
}

module.exports = UserService;
