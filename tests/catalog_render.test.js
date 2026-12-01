const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createElement(tagName) {
    return {
        tagName,
        children: [],
        textContent: "",
        append(...nodes) {
            this.children.push(...nodes);
        },
        appendChild(node) {
            this.children.push(node);
        },
        replaceChildren(...nodes) {
            this.children = nodes;
        },
        get childElementCount() {
            return this.children.length;
        },
        addEventListener() {
        }
    };
}

function content(node) {
    return node.textContent + (node.children || []).map(content).join("");
}

const script = fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "catalog.js"
), "utf8");
const context = vm.createContext({
    document: {
        querySelector: () => null,
        createElement,
        createTextNode: text => ({ textContent: text })
    }
});
vm.runInContext(script, context);

test("empty values render as N/A while zero and false remain visible", () => {
    for (const value of [null, undefined, "", "   ", [], {}]) {
        assert.equal(content(context.renderValue(value)), "N/A");
    }
    assert.equal(content(context.renderValue(0)), "0");
    assert.equal(content(context.renderValue(false)), "false");
});

test("relationship arrays render relevance as bullet points", () => {
    const list = context.renderValue([
        { character_id: "wilson", relevance: "A scientist." },
        { character_id: "wendy", relevance: "A survivor." }
    ]);
    assert.equal(list.tagName, "ul");
    assert.deepEqual(list.children.map(child => child.tagName), ["li", "li"]);
    assert.deepEqual(list.children.map(content), [
        "wilson: A scientist.",
        "wendy: A survivor."
    ]);
});

test("nested objects render their fields instead of raw JSON", () => {
    const fields = context.renderValue({ health: null, hunger: 150 });
    assert.equal(fields.tagName, "dl");
    assert.deepEqual(fields.children.map(content), ["Health", "N/A", "Hunger", "150"]);
});

test("character list uses matching frames, with names and detail links", async () => {
    context.fetch = async () => ({
        ok: true,
        json: async () => [
            { _id: "2", name: "WX-78", image: "/uploads/robot.png", description: "A robot" },
            { _id: "1", name: "Wilson", image: "/uploads/wilson.png" },
            { _id: "3", name: "New Character", image: "/uploads/new.png" }
        ]
    });
    const list = createElement("div");
    await context.loadListPage({
        dataset: { categories: "Character", characterFrames: "" },
        querySelector: () => list
    });

    const [newCharacter, wilson, wx] = list.children;
    assert.equal(newCharacter.children[0].src, "/uploads/new.png");
    assert.equal(wilson.children[0].src, "/images/character/frame_wilson.png");
    assert.equal(wx.children[0].src, "/images/character/frame_wx-78.png");
    assert.equal(wx.children[0].alt, "");
    assert.equal(wx.children[1].textContent, "WX-78");
    assert.equal(wx.children.length, 2);
    assert.equal(wx.href, "/pages/Characters/individual_character.html?id=2");
});

test("other lists retain their catalog images and descriptions", async () => {
    context.fetch = async () => ({
        ok: true,
        json: async () => [{ _id: "1", name: "Wilson", image: "/uploads/other.png", description: "Description" }]
    });
    const list = createElement("div");
    await context.loadListPage({
        dataset: { categories: "Creature" },
        querySelector: () => list
    });
    assert.equal(list.children[0].children[0].src, "/uploads/other.png");
    assert.equal(list.children[0].children[0].alt, "Wilson");
    assert.equal(list.children[0].children[2].textContent, "Description");
});
