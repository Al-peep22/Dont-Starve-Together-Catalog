const { MongoClient, ObjectId } = require("mongodb");

const uri = process.env.MONGO_URI;
const databaseName = process.env.MONGO_DATABASE || "dst_catalog";

if (!uri) {
    throw new Error("MONGO_URI must be configured before using the comment service.");
}

class CommentService {
    async #withCollection(callback) {
        const client = new MongoClient(uri);
        try {
            await client.connect();
            return await callback(client.db(databaseName).collection("comments"));
        } finally {
            await client.close();
        }
    }

    async create({ category, entryId, entryName, userId, username, text, parentId, status }) {
        const comment = {
            category,
            entryId,
            entryName,
            userId: new ObjectId(userId),
            username,
            text,
            parentId: parentId ? new ObjectId(parentId) : null,
            status,
            createdAt: new Date(),
            reviewedAt: status === "approved" ? new Date() : null
        };
        const result = await this.#withCollection(collection => collection.insertOne(comment));
        return { ...comment, _id: result.insertedId };
    }

    async findById(id) {
        return this.#withCollection(collection => collection.findOne({ _id: new ObjectId(id) }));
    }

    async listApproved(category, entryId) {
        return this.#withCollection(collection => collection
            .find({ category, entryId, status: "approved" })
            .sort({ createdAt: 1 })
            .limit(500)
            .toArray());
    }

    async listPending() {
        return this.#withCollection(collection => collection
            .find({ status: "pending" })
            .sort({ createdAt: 1 })
            .limit(500)
            .toArray());
    }

    async listByUser(userId) {
        return this.#withCollection(collection => collection
            .find({ userId: new ObjectId(userId) })
            .sort({ createdAt: -1 })
            .limit(500)
            .toArray());
    }

    async getThread(id) {
        return this.#withCollection(async collection => {
            const thread = [];
            let current = await collection.findOne({ _id: new ObjectId(id) });
            while (current && current.parentId && thread.length < 20) {
                current = await collection.findOne({ _id: current.parentId });
                if (current) {
                    thread.push(current);
                }
            }
            return thread;
        });
    }

    // Review only pending comments written by someone other than the reviewer.
    async review(id, status, reviewerId) {
        return this.#withCollection(collection => collection.findOneAndUpdate(
            { _id: new ObjectId(id), status: "pending", userId: { $ne: new ObjectId(reviewerId) } },
            { $set: { status, reviewedAt: new Date(), reviewedBy: reviewerId } },
            { returnDocument: "after" }
        ));
    }
}

module.exports = CommentService;
