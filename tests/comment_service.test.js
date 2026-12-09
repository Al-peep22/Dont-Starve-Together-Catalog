const test = require("node:test");
const assert = require("node:assert/strict");
const { MongoClient } = require("mongodb");

process.env.MONGO_URI = "mongodb://127.0.0.1:27017";
const CommentService = require("../DontStarveTogetherCatalog/backend/comment_service");

test("comment queries expose only approved comments and review only pending comments", async t => {
    const queries = [];
    let reviewFilter;
    let reviewUpdate;
    const cursor = {
        sort() { return this; },
        limit() { return this; },
        async toArray() { return []; }
    };
    const collection = {
        find(query) { queries.push(query); return cursor; },
        async findOneAndUpdate(filter, update) { reviewFilter = filter; reviewUpdate = update; return null; }
    };
    t.mock.method(MongoClient.prototype, "connect", async function () { return this; });
    t.mock.method(MongoClient.prototype, "db", () => ({ collection: () => collection }));
    t.mock.method(MongoClient.prototype, "close", async () => {});

    const service = new CommentService();
    await service.listApproved("Item", "abc");
    await service.listPending();
    const reviewer = "000000000000000000000002";
    await service.review("000000000000000000000001", "approved", reviewer);
    assert.deepEqual(queries, [
        { category: "Item", entryId: "abc", status: "approved" },
        { status: "pending" }
    ]);
    assert.equal(reviewFilter.status, "pending");
    assert.equal(String(reviewFilter.userId.$ne), reviewer);
    assert.equal(reviewUpdate.$set.status, "approved");
});
