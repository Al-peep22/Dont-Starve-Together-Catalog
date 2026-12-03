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
    assert.deepEqual(names(context.filterRecipes(recipes, "", ["food:glow_berry", "food:lesser_glow_berry"], "name")), ["Glow Berry Mousse"]);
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

test("food list includes ingredients that match a specific ingredient filter", () => {
    const foods = [
        { _id: "carrot", name: "Carrot", catalogCategory: "Ingredient", type: "ingredient", ingredients: [{ food_id: "carrot" }] },
        { name: "Carrot Dish", catalogCategory: "Recipe", ingredients: [{ food_id: "carrot" }] }
    ];
    assert.deepEqual(names(context.filterRecipes(foods, "carrot", [], "name")), ["Carrot", "Carrot Dish"]);
    assert.deepEqual(names(context.filterRecipes(foods, "", ["food:carrot"], "name")), ["Carrot", "Carrot Dish"]);
});

test("food values match ingredients, recipe values, types, and required specific foods", () => {
    const foods = [
        { _id: "morsel", name: "Morsel", catalogCategory: "Ingredient", foodValues: [{ value: "meat", quantity: 0.5 }] },
        { _id: "carrot", name: "Carrot", catalogCategory: "Ingredient", foodValues: [{ value: "veggie", quantity: 1 }] },
        { name: "Fixed meat", catalogCategory: "Recipe", ingredients: [{ food_id: "morsel", quantity: 2 }] },
        { name: "Meat value", catalogCategory: "Recipe", ingredients: [{ value: "meat", quantity: 1.5 }] },
        { name: "Meat type", catalogCategory: "Recipe", ingredients: [{ type: "meat", quantity: 1 }] },
        { name: "Vegetables", catalogCategory: "Recipe", ingredients: [{ type: "veggie", quantity: 1 }] }
    ];
    assert.deepEqual(names(context.filterRecipes(foods, "", ["type:meat"], "name")), [
        "Fixed meat", "Meat type", "Meat value", "Morsel"
    ]);
    assert.deepEqual(names(context.filterRecipes(foods, "", ["food:morsel"], "name")), [
        "Fixed meat", "Meat type", "Meat value", "Morsel"
    ]);
    assert.deepEqual(names(context.filterRecipes(foods, "", ["type:meat", "type:veggie"], "name", false)), [
        "Carrot", "Fixed meat", "Meat type", "Meat value", "Morsel", "Vegetables"
    ]);
    assert.deepEqual(names(context.filterRecipes(foods, "", ["type:meat", "type:veggie"], "name", true)), []);
});

test("ingredients stored in the recipe collection participate in food filters", () => {
    const foods = [
        { _id: "morsel", name: "Morsel", catalogCategory: "Recipe", type: "ingredient",
            foodValues: [{ value: "meat", quantity: 0.5 }] },
        { _id: "dish", name: "Dish", catalogCategory: "Recipe", type: "dish",
            ingredients: [{ value: "meat", quantity: 1 }] }
    ];
    assert.deepEqual(names(context.filterRecipes(foods, "", ["food:morsel"], "name")), ["Dish", "Morsel"]);
    assert.deepEqual(names(context.filterRecipes(foods, "", ["type:meat"], "name")), ["Dish", "Morsel"]);
});

test("initializing food filters renders the list and enables controls", () => {
    const elements = {};
    for (const selector of [
        "[data-recipe-controls]", "[data-recipe-search]", "[data-recipe-sort]",
        "[data-recipe-options]", "[data-type-options]", "[data-ingredient-options]",
        "[data-type-summary]", "[data-ingredient-summary]", "[data-recipe-count]",
        "[data-clear-ingredients]", "[data-match-all]", "[data-fridge-warning]"
    ]) {
        elements[selector] = { addEventListener() {}, querySelectorAll: () => [], appendChild() {} };
    }
    context.document = {
        createElement: () => ({ append() {}, appendChild() {} }),
        createTextNode: text => ({ textContent: text })
    };
    elements["[data-recipe-search]"].value = "";
    elements["[data-recipe-sort]"].value = "name";
    elements["[data-match-all]"].checked = true;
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

test("a food type link initializes the matching recipe filter, including types without matches", () => {
    function run(type) {
        const typeOptions = { children: [], appendChild(node) { this.children.push(node); } };
        typeOptions.querySelectorAll = () => typeOptions.children.map(label => label.children[0]);
        const options = {
            addEventListener() {},
            querySelectorAll: selector => selector === "input:checked"
                ? typeOptions.querySelectorAll().filter(input => input.checked) : typeOptions.querySelectorAll()
        };
        const elements = {
            "[data-recipe-controls]": {},
            "[data-recipe-search]": { value: "", addEventListener() {} },
            "[data-recipe-sort]": { value: "name", addEventListener() {} },
            "[data-recipe-options]": options,
            "[data-type-options]": typeOptions,
            "[data-ingredient-options]": { appendChild() {} },
            "[data-type-summary]": {},
            "[data-ingredient-summary]": {},
            "[data-recipe-count]": {},
            "[data-fridge-warning]": {},
            "[data-match-all]": { checked: true, addEventListener() {} },
            "[data-clear-ingredients]": { addEventListener() {} }
        };
        context.document = {
            createElement: tag => ({
                tagName: tag, children: [],
                append(...nodes) { this.children.push(...nodes); },
                appendChild(node) { this.children.push(node); }
            }),
            createTextNode: text => ({ textContent: text })
        };
        let results;
        context.setupRecipeFilters({ querySelector: selector => elements[selector] }, [
            { _id: "dish", name: "Dish", catalogCategory: "Recipe", ingredients: [{ type: "meat" }] },
            { _id: "food", name: "Food", catalogCategory: "Recipe", type: "ingredient",
                foodValues: [{ value: "veggie", quantity: 1 }] }
        ], value => { results = value; }, type);
        return { results: names(results), selected: typeOptions.querySelectorAll().filter(input => input.checked).map(input => input.value) };
    }
    assert.deepEqual(run("MEAT"), { results: ["Dish"], selected: ["type:meat"] });
    assert.deepEqual(run("veggie"), { results: ["Food"], selected: ["type:veggie"] });
    assert.deepEqual(run("fruit"), { results: [], selected: ["type:fruit"] });
});

test("related boxes link only to uniquely available entries other than the current food", () => {
    const carrot = { _id: "carrot", catalogCategory: "Ingredient" };
    const creature = { _id: "bunny_man", catalogCategory: "Creature" };
    assert.equal(context.findFoodTarget("carrot", [carrot], [], carrot), null);
    assert.equal(context.findFoodTarget("missing", [carrot], [creature], carrot), null);
    assert.equal(context.findFoodTarget("bunnyman", [carrot], [creature], carrot), creature);
    assert.equal(context.findFoodTarget("bunnyman", [], [
        creature, { _id: "bunny_man", catalogCategory: "Item" }
    ], carrot), null);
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
    assert.equal(image.src, "/api/ingredient-image/Carrot");
    image.listeners.error();
    assert.equal(image.replacement.textContent, "Missing Carrot");
    assert.deepEqual(card.children[2].children.map(stat => stat.textContent), ["1", "12", "0"]);
    assert.deepEqual(card.children[2].children.map(stat => stat.attributes["aria-label"]), [
        "health: 1", "hunger: 12", "sanity: 0"
    ]);
});

test("ingredient images fall back to matching the ingredient ID", () => {
    const container = { children: [], appendChild(node) { this.children.push(node); } };
    context.document = {
        createElement: () => ({
            listeners: {},
            addEventListener(event, callback) { this.listeners[event] = callback; },
            replaceWith(node) { this.replacement = node; }
        })
    };
    context.addFoodImage(container, {
        _id: "cooked_ripe_stone_fruit", name: "Cooked Stone Fruit",
        image: "cooked_ripe_stone_fruit.png", catalogCategory: "Ingredient"
    });
    const image = container.children[0];
    image.listeners.error();
    assert.equal(image.src, "/images/food/ingredients/cooked_ripe_stone_fruit.webp");
    image.listeners.error();
    assert.equal(image.src, "/api/ingredient-image/cooked_ripe_stone_fruit");
    image.listeners.error();
    assert.equal(image.src, "/api/ingredient-image/Cooked_Stone_Fruit");
    image.listeners.error();
    assert.equal(image.replacement.textContent, "Missing Cooked Stone Fruit");
});

test("ingredient and recipe details display their own data and available preparation", async () => {
    function element(tagName) {
        return {
            tagName, children: [], attributes: {}, listeners: {}, textContent: "",
            append(...nodes) { for (const node of nodes) this.appendChild(node); },
            appendChild(node) { node.parent = this; this.children.push(node); },
            replaceChildren() { this.children = []; },
            remove() { this.parent.children = this.parent.children.filter(child => child !== this); },
            replaceWith(node) {
                node.parent = this.parent;
                this.parent.children[this.parent.children.indexOf(this)] = node;
            },
            addEventListener(name, callback) { this.listeners[name] = callback; },
            setAttribute(name, value) { this.attributes[name] = value; },
            getAttribute(name) { return this.attributes[name] || null; },
            get childElementCount() { return this.children.length; }
        };
    }
    function text(node) {
        return [node.textContent, ...node.children.map(text)].join(" ");
    }
    const detail = element("div");
    const dialog = {
        querySelector: selector => selector === "[data-food-close]" ? { focus() {} } : detail,
        showModal() { this.open = true; }
    };
    context.document = { querySelector: () => dialog, createElement: element };
    context.formatLabel = value => value;
    context.renderValue = value => element(String(value));
    context.setupFavorite = () => {};
    context.detailPages = { Creature: "/pages/Creatures/individual_creatures.html", Item: "/pages/Items/individual_item.html" };
    context.getCategoryItems = async category => category === "Item" ? [{ _id: "campfire", name: "Campfire" }] : [];
    context.fetch = async () => ({
        ok: true,
        json: async () => ({ carrotplant: { group: "Plants", url: "/images/world/plants/carrot_plant.webp" } })
    });

    const carrot = {
        _id: "carrot", name: "Carrot", catalogCategory: "Ingredient",
        image: "carrot.png", stats: { health: 1, hunger: 12, sanity: 0 }, spoilTime: 10,
        foodValues: [{ value: "filler", quantity: 1 }, { value: "veggie", quantity: 1 }],
        retrievalSources: [{ source_id: "carrot_plant", relevance: "harvest it" }]
    };
    const cooked = {
        _id: "cooked_carrot", name: "Cooked Carrot", catalogCategory: "Ingredient",
        image: "cooked_carrot.png", retrievalSources: [{ source_id: "carrot", relevance: "Cook a carrot on a campfire" }]
    };
    context.openFoodDialog(carrot, [carrot, cooked]);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(detail.className, "food-detail ingredient-detail");
    assert.match(text(detail), /Food value.*veggie.*1.*Sources.*Plants.*carrot plant.*Preparation.*Cook a carrot/s);
    assert.doesNotMatch(text(detail), /filler/);
    assert.equal(detail.children[1].children[2].children[3].attributes["aria-label"], "Spoil time (days): 10");
    const valuePicture = detail.children[2].children[1].children[0].children[0];
    assert.equal(valuePicture.href, "/pages/Recipes/recipes.html?type=veggie");
    const preparation = detail.children[4].children[1];
    assert.equal(preparation.children[0].tagName, "div");
    assert.equal(preparation.children[2].children[0].href, "/pages/Items/individual_item.html?id=campfire");
    assert.equal(preparation.children[4].tagName, "button");
    preparation.children[4].listeners.click();
    assert.equal(detail.children[1].children[1].children[0].textContent, "Cooked Carrot");

    context.openFoodDialog({
        _id: "dish", name: "Dish", catalogCategory: "Recipe",
        ingredients: [{ food_id: "carrot", quantity: 2, cookedAllowed: true, xor: true }],
        restrictions: [{ type: "inedible" }]
    }, [carrot, cooked]);
    assert.equal(detail.className, "food-detail recipe-detail");
    assert.match(text(detail), /Ingredients.*carrot.*1.*alternative, cooked allowed.*Restrictions.*inedible/s);
    const hero = detail.children[1];
    assert.deepEqual(hero.children[2].children.map(stat => stat.attributes["aria-label"]), [
        "health: not available", "hunger: not available",
        "sanity: not available", "Spoil time (days): not available"
    ]);
    const ingredientSlots = detail.children[2].children[1].children;
    assert.equal(ingredientSlots.length, 4);
    assert.equal(ingredientSlots[0].children[0].tagName, "button");
    assert.equal(ingredientSlots[1].children[0].tagName, "button");
    assert.equal(ingredientSlots[2].children[0].href, "/pages/Recipes/recipes.html?type=filler");
    ingredientSlots[1].children[0].listeners.click();
    assert.equal(detail.className, "food-detail ingredient-detail");
    assert.equal(dialog.open, true);
});

test("recipe slots distinguish whole ingredients, food values, and restriction maximums", () => {
    function element(tagName) {
        return {
            tagName, children: [], attributes: {}, listeners: {},
            append(...nodes) { this.children.push(...nodes); },
            appendChild(node) { this.children.push(node); },
            addEventListener(name, callback) { this.listeners[name] = callback; },
            setAttribute(name, value) { this.attributes[name] = value; },
            getAttribute(name) { return this.attributes[name] || null; },
            get childElementCount() { return this.children.length; }
        };
    }
    context.document = { createElement: element };
    const carrot = { _id: "carrot", name: "Carrot", catalogCategory: "Ingredient" };
    const slots = context.recipeIngredientSlots([
        { food_id: "carrot", quantity: 2 },
        { value: "meat", quantity: 1.5 }
    ], [carrot], {});
    assert.equal(slots.children.length, 4);
    assert.equal(slots.children[0].children[2].textContent, "1");
    assert.equal(slots.children[1].children[2].textContent, "1");
    assert.equal(slots.children[2].children[2].textContent, "1.5+");
    assert.equal(slots.children[2].children[0].href, "/pages/Recipes/recipes.html?type=meat");
    assert.equal(slots.children[3].children[1].textContent, "filler");
    const restriction = context.foodSlot({ value: "meat", quantity: 1 }, [carrot], true, {}, true);
    assert.equal(restriction.children[2].textContent, "\u22641");
    assert.match(restriction.children[0].attributes["aria-label"], /maximum 1/);
    const empty = context.recipeIngredientSlots([], [carrot], {});
    assert.equal(empty.children[0].textContent, "No ingredients listed.");
    const many = context.recipeIngredientSlots([{ food_id: "carrot", quantity: 5 }], [carrot], {});
    assert.equal(many.children.length, 5);
});

test("recipe character badges reflect recorded favorite and Warly data", () => {
    function element() {
        return {
            children: [], attributes: {},
            appendChild(node) { this.children.push(node); },
            setAttribute(name, value) { this.attributes[name] = value; },
            addEventListener() {},
            get childElementCount() { return this.children.length; }
        };
    }
    context.document = { createElement: element };
    const detail = element();
    context.addRecipeBadges(detail, {
        warlyRecipe: true,
        favoriteBy: { character_id: "willow", relevance: "Willow's favorite dish" }
    });
    const badges = detail.children[0].children;
    assert.equal(badges[0].children[0].src, "/images/reference/warly_recipe_icon.png");
    assert.equal(badges[1].children[0].src, "/images/character/npc_willow.png");
    assert.equal(badges[1].attributes["aria-label"], "Willow's favorite dish");
    const none = element();
    context.addRecipeBadges(none, { favoriteBy: {} });
    assert.equal(none.children.length, 0);
});

test("food image sizing removes transparent margins without stretching the image", () => {
    const pixels = new Uint8ClampedArray(10 * 10 * 4);
    for (let y = 4; y <= 5; y++) {
        for (let x = 4; x <= 5; x++) pixels[(y * 10 + x) * 4 + 3] = 255;
    }
    const canvases = [];
    context.window = { location: { href: "http://example.test/", origin: "http://example.test" } };
    context.URL = URL;
    context.document = {
        createElement(tag) {
            assert.equal(tag, "canvas");
            const canvas = {
                getContext: () => ({
                    drawImage(...args) { canvas.drawArgs = args; },
                    getImageData: () => ({ data: pixels })
                }),
                toDataURL: () => "data:image/png;base64,trimmed"
            };
            canvases.push(canvas);
            return canvas;
        }
    };
    const image = {
        src: "http://example.test/test-food.png", currentSrc: "http://example.test/test-food.png",
        naturalWidth: 10, naturalHeight: 10
    };
    context.trimFoodImage(image);
    assert.equal(image.src, "data:image/png;base64,trimmed");
    assert.equal(canvases[1].width, 4);
    assert.equal(canvases[1].height, 4);
    assert.deepEqual(canvases[1].drawArgs.slice(1, 5), [3, 3, 4, 4]);
});
