const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "recipes.js"
), "utf8");
const context = vm.createContext({});
vm.runInContext(script, context);

const recipes = [
    { name: "Glow Berry Mousse", ingredients: [
        { food_id: "glow_berry", xor: true },
        { food_id: "lesser_glow_berry", xor: true },
        { value: "dairy" }
    ], stats: { health: 3, sanity: 10, hunger: 20 } },
    { name: "Berry Dish", ingredients: [
        { food_id: "glow_berry" }, { type: "fruit" }
    ], stats: { health: 20, sanity: -5, hunger: 5 } },
    { name: "Incomplete", health: 30, sanity: 0, ingredients: [] }
];

function names(results) {
    return Array.from(results, recipe => recipe.name);
}

test("search and ingredient filters combine, including listed alternatives", () => {
    assert.deepEqual(names(context.filterRecipes(recipes, " BERRY ", ["food:glow_berry"], "name")), [
        "Berry Dish", "Glow Berry Mousse"
    ]);
    assert.deepEqual(names(context.filterRecipes(recipes, "", ["food:lesser_glow_berry", "type:dairy"], "name")), [
        "Glow Berry Mousse"
    ]);
    assert.deepEqual(names(context.filterRecipes(recipes, "", ["food:glow_berry", "type:fruit"], "name")), [
        "Berry Dish"
    ]);
    assert.deepEqual(names(context.filterRecipes(recipes, "", ["food:glow_berry", "food:lesser_glow_berry"], "name")), []);
    assert.deepEqual(names(context.filterRecipes(recipes, "not a recipe", [], "name")), []);
});

test("stat rankings use numeric values, include penalties, and put missing scores last", () => {
    assert.deepEqual(names(context.filterRecipes(recipes, "", [], "health")), [
        "Incomplete", "Berry Dish", "Glow Berry Mousse"
    ]);
    assert.deepEqual(names(context.filterRecipes(recipes, "", [], "sanity")), [
        "Glow Berry Mousse", "Incomplete", "Berry Dish"
    ]);
    assert.deepEqual(names(context.filterRecipes(recipes, "", [], "hunger")), [
        "Glow Berry Mousse", "Berry Dish", "Incomplete"
    ]);
    assert.deepEqual(names(context.filterRecipes(recipes, "", [], "overall")), [
        "Glow Berry Mousse", "Berry Dish", "Incomplete"
    ]);
    assert.equal(context.recipeStatSummary(recipes[2]), "Health: 30 | Sanity: 0 | Hunger: N/A");
});

test("specific foods are grouped by their recorded values, with unknowns kept available", () => {
    const groups = context.groupRecipeIngredients([
        { _id: "barnacles", foodValues: [
            { value: "meat", quantity: 0.25 },
            { value: "fish", quantity: 0.25 },
            { value: "filler", quantity: 1 },
            { value: "fruit", quantity: 0 }
        ] },
        { _id: "fig", foodValues: [{ value: "fruit", quantity: 1 }] },
        { _id: "no_values", foodValues: [] }
    ], ["food:barnacles", "food:fig", "food:no_values", "food:missing"]);
    assert.deepEqual(Array.from(groups.get("meat")), ["food:barnacles"]);
    assert.deepEqual(Array.from(groups.get("fish")), ["food:barnacles"]);
    assert.deepEqual(Array.from(groups.get("filler")), ["food:barnacles"]);
    assert.deepEqual(Array.from(groups.get("fruit")), ["food:fig"]);
    assert.deepEqual(Array.from(groups.get("other / unknown")), ["food:no_values", "food:missing"]);
});
