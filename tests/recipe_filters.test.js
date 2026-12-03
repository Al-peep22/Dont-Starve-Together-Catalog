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

test("food list includes ingredients until a recipe requirement is selected", () => {
    const foods = [
        { name: "Carrot", catalogCategory: "Ingredient", type: "ingredient", ingredients: [{ food_id: "carrot" }] },
        { name: "Carrot Dish", catalogCategory: "Recipe", ingredients: [{ food_id: "carrot" }] }
    ];
    assert.deepEqual(names(context.filterRecipes(foods, "carrot", [], "name")), ["Carrot", "Carrot Dish"]);
    assert.deepEqual(names(context.filterRecipes(foods, "", ["food:carrot"], "name")), ["Carrot Dish"]);
});

test("initializing food filters renders the list and enables controls", () => {
    const elements = {};
    for (const selector of [
        "[data-recipe-controls]", "[data-recipe-search]", "[data-recipe-sort]",
        "[data-recipe-options]", "[data-type-options]", "[data-ingredient-options]",
        "[data-type-summary]", "[data-ingredient-summary]", "[data-recipe-count]",
        "[data-clear-ingredients]"
    ]) {
        elements[selector] = { addEventListener() {}, querySelectorAll: () => [] };
    }
    elements["[data-recipe-search]"].value = "";
    elements["[data-recipe-sort]"].value = "name";
    let rendered;
    context.setupRecipeFilters(
        { querySelector: selector => elements[selector] },
        [{ _id: "carrot", name: "Carrot", catalogCategory: "Ingredient" }],
        results => { rendered = results; }
    );
    assert.deepEqual(names(rendered), ["Carrot"]);
    assert.equal(elements["[data-recipe-count]"].textContent, "1 entry found.");
    assert.equal(elements["[data-recipe-controls]"].disabled, false);
});

test("food dialog closes on its button, Escape, or a backdrop click", () => {
    const listeners = {};
    let closes = 0;
    const closeButton = { addEventListener: (name, handler) => { listeners.button = handler; } };
    const dialog = {
        querySelector: () => closeButton,
        addEventListener: (name, handler) => { listeners[name] = handler; },
        getBoundingClientRect: () => ({ left: 10, right: 100, top: 10, bottom: 100 }),
        close: () => { closes++; }
    };
    context.document = { querySelector: () => dialog };
    context.setupFoodDialog();
    listeners.click({ clientX: 50, clientY: 50 });
    assert.equal(closes, 0);
    listeners.click({ clientX: 5, clientY: 50 });
    let prevented = false;
    listeners.keydown({ key: "Escape", preventDefault: () => { prevented = true; } });
    listeners.button();
    assert.equal(closes, 3);
    assert.equal(prevented, true);
});

test("food cards center the image and display health, hunger and sanity in order", () => {
    function element(tagName) {
        return {
            tagName, children: [], attributes: {}, listeners: {},
            append(...nodes) { this.children.push(...nodes); },
            appendChild(node) { this.children.push(node); },
            addEventListener(name, callback) { this.listeners[name] = callback; },
            setAttribute(name, value) { this.attributes[name] = value; },
            replaceWith(node) { this.replacement = node; }
        };
    }
    context.document = { createElement: element };
    const card = context.createFoodCard({
        name: "Carrot", image: "carrot.png", catalogCategory: "Ingredient",
        stats: { health: 1, hunger: 12, sanity: 0 }
    });
    assert.equal(card.tagName, "button");
    assert.equal(card.children[0].textContent, "Carrot");
    const image = card.children[1].children[0];
    assert.equal(image.src, "/images/food/ingredients/carrot.png");
    image.listeners.error();
    assert.equal(image.src, "/images/food/ingredients/carrot.webp");
    image.listeners.error();
    assert.equal(image.replacement.textContent, "Image unavailable");
    assert.deepEqual(card.children[2].children.map(stat => stat.textContent), ["1", "12", "0"]);
    assert.deepEqual(card.children[2].children.map(stat => stat.attributes["aria-label"]), [
        "health: 1", "hunger: 12", "sanity: 0"
    ]);
});
