const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const script = fs.readFileSync(path.join(
    __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "fridge.js"
), "utf8");
const context = vm.createContext({});
vm.runInContext(script, context);

const foods = [
    { _id: "morsel", foodValues: [{ value: "meat", quantity: 0.5 }] },
    { _id: "carrot", foodValues: [{ value: "veggie", quantity: 1 }] },
    { _id: "cooked_carrot", foodValues: [{ value: "veggie", quantity: 1 }],
        retrievalSources: [{ source_id: "carrot", relevance: "Cook a carrot on a campfire" }] },
    { _id: "apple", foodValues: [{ value: "fruit", quantity: 1 }] }
];
const recipe = (ingredients, restrictions = [], priority = 1) => ({ ingredients, restrictions, priority });
const stock = (...pairs) => pairs.map(([id, quantity]) => ({ id, quantity }));
function matches(recipes, fridge, inventory = foods) {
    return context.craftableFridgeRecipes(recipes, inventory, fridge);
}

test("four slots respect specific counts, type counts, value sums, and quantities", () => {
    const dish = recipe([{ food_id: "carrot", quantity: 1 }, { type: "meat", quantity: 2 },
        { value: "meat", quantity: 1.5 }]);
    assert.equal(matches([dish], stock(["carrot", 1], ["morsel", 3])).matches.has(dish), true);
    assert.equal(matches([dish], stock(["carrot", 1], ["morsel", 2], ["apple", 1])).matches.has(dish), false);
    assert.equal(matches([dish], stock(["carrot", 1], ["morsel", 2])).matches.has(dish), false);
    const twoCarrots = recipe([{ food_id: "carrot", quantity: 2 }]);
    assert.equal(matches([twoCarrots], stock(["carrot", 1], ["apple", 3])).matches.has(twoCarrots), false);
    const twoMeats = recipe([{ type: "meat", quantity: 2 }]);
    assert.equal(matches([twoMeats], stock(["morsel", 2], ["apple", 2])).matches.has(twoMeats), true);
});

test("restrictions, alternative requirements and recorded cooked variants are checked", () => {
    const dish = recipe([{ food_id: "carrot", quantity: 1, cookedAllowed: true },
        { food_id: "morsel", quantity: 1, xor: true }, { food_id: "apple", quantity: 1, xor: true }],
        [{ type: "fruit" }]);
    assert.equal(matches([dish], stock(["cooked_carrot", 1], ["morsel", 3])).matches.has(dish), true);
    assert.equal(matches([dish], stock(["cooked_carrot", 1], ["morsel", 2], ["apple", 1])).matches.has(dish), false);
    const strict = recipe([{ food_id: "carrot", quantity: 1 }]);
    assert.equal(matches([strict], stock(["cooked_carrot", 1], ["apple", 3])).matches.has(strict), false);
    const maximum = recipe([{ value: "meat", quantity: 0.5 }], [{ value: "meat", quantity: 1 }]);
    assert.equal(matches([maximum], stock(["morsel", 2], ["apple", 2])).matches.has(maximum), true);
    assert.equal(matches([maximum], stock(["morsel", 3], ["apple", 1])).matches.has(maximum), false);
});

test("a higher priority dish wins; incomplete data is reported", () => {
    const low = recipe([{ type: "meat", quantity: 1 }], [], 1);
    const high = recipe([{ food_id: "morsel", quantity: 2 }], [], 2);
    const result = matches([low, high], stock(["morsel", 4]));
    assert.equal(result.matches.has(low), false);
    assert.equal(result.matches.has(high), true);
    assert.equal(result.incomplete, false);
    assert.equal(matches([low, { ingredients: [], restrictions: [], priority: 2 }], stock(["morsel", 4])).incomplete, true);
    assert.equal(matches([low], stock(["unknown", 4])).incomplete, true);
});

test("large searches report when the work limit prevents a complete answer", () => {
    const inventory = Array.from({ length: 50 }, (_, index) => ({
        _id: `food_${index}`, foodValues: [{ value: "meat", quantity: 1 }]
    }));
    const fridge = inventory.map(food => ({ id: food._id, quantity: 1 }));
    const low = recipe([{ type: "meat", quantity: 1 }], [], 1);
    const high = recipe([{ type: "meat", quantity: 1 }], [], 2);
    const result = matches([low, high], fridge, inventory);
    assert.equal(result.matches.has(low), false);
    assert.equal(result.matches.has(high), true);
    assert.equal(result.incomplete, true);
});

test("fridge browsing adds items, orders unique food cards, and recovers from save errors", async () => {
    function element() {
        return {
            children: [], listeners: {}, attributes: {}, textContent: "", hidden: false,
            append(...nodes) { this.children.push(...nodes); },
            appendChild(node) { this.children.push(node); },
            replaceChildren() { this.children = []; this.textContent = ""; },
            addEventListener(event, listener) { this.listeners[event] = listener; },
            setAttribute(name, value) { this.attributes[name] = value; },
            animate(frames, options) {
                this.animation = { frames, options, cancelled: false };
                return { cancel: () => { this.animation.cancelled = true; } };
            }
        };
    }
    const selectors = [
        "fields", "grid", "back", "browse-label", "list", "enabled", "status",
        "feedback", "door", "door-label", "signin"
    ];
    const elements = Object.fromEntries(selectors.map(name => [`[data-fridge-${name}]`, element()]));
    const section = { querySelector: selector => elements[selector] };
    const items = [
        { _id: "carrot", name: "Carrot", catalogCategory: "Ingredient",
            foodValues: [{ value: "filler", quantity: 1 }, { value: "veggie", quantity: 1 }] },
        { _id: "fish", name: "Fish", catalogCategory: "Recipe", type: "ingredient",
            foodValues: [{ value: "meat", quantity: 0.5 }, { value: "fish", quantity: 0.5 }],
            stats: { health: 1, hunger: 2, sanity: -1 } },
        { _id: "morsel", name: "Morsel", catalogCategory: "Ingredient",
            foodValues: [{ value: "meat", quantity: 0.5 }] },
        { _id: "seed", name: "Seed", catalogCategory: "Ingredient",
            foodValues: [{ value: "filler", quantity: 1 }] }
    ];
    let saved = [{ id: "seed", quantity: 1 }, { id: "carrot", quantity: 2 }, { id: "morsel", quantity: 3 }];
    let failSave = false;
    let signedIn = true;
    let pauseSave = false;
    let releaseSave;
    let timer;
    const ui = vm.createContext({
        document: { createElement: element },
        setTimeout: callback => { timer = callback; return 1; },
        clearTimeout() {},
        console: { error() {} },
        fetch: async (url, options) => {
            if (url === "/api/auth/me") return { ok: true, json: async () => ({ user: signedIn ? {} : null }) };
            if (options?.method === "PUT") {
                if (failSave) return { ok: false, status: 500 };
                if (pauseSave) await new Promise(resolve => { releaseSave = resolve; });
                saved = JSON.parse(options.body).fridge;
            }
            return { ok: true, json: async () => saved };
        }
    });
    vm.runInContext(fs.readFileSync(path.join(
        __dirname, "..", "DontStarveTogetherCatalog", "frontend", "js", "recipes.js"
    ), "utf8"), ui);
    vm.runInContext(script, ui);
    ui.addNamedImage = (container, name, url) => { container.textContent = name; container.imageUrl = url; };
    ui.addFoodImage = (container, food) => { container.textContent = food.name; };
    ui.setupFridge({ querySelector: () => section }, items, () => {});
    await new Promise(resolve => setImmediate(resolve));

    const grid = elements["[data-fridge-grid]"];
    assert.deepEqual(grid.children.map(button => button.attributes["aria-label"]), [
        "Browse dairy ingredients", "Browse egg ingredients", "Browse fish ingredients",
        "Browse fruit ingredients", "Browse inedible ingredients", "Browse meat ingredients",
        "Browse monster ingredients", "Browse sweetener ingredients", "Browse veggie ingredients",
        "Browse other / unknown ingredients"
    ]);
    assert.equal(grid.children[2].children[0].imageUrl, "/images/food/types/fish_type.webp");
    assert.equal(elements["[data-fridge-back]"].hidden, true);
    grid.children[0].listeners.click();
    assert.equal(elements["[data-fridge-back]"].hidden, false);
    assert.equal(grid.textContent, "No ingredients available for this food type.");
    elements["[data-fridge-back]"].listeners.click();
    grid.children.find(button => button.attributes["aria-label"] === "Browse fish ingredients").listeners.click();
    assert.equal(grid.children[0].attributes["aria-label"], "Add Fish to fridge");
    grid.children[0].listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(elements["[data-fridge-feedback]"].textContent, "Fish added to your fridge.");
    assert.equal(elements["[data-fridge-feedback]"].animation.options.duration, 3000);
    assert.equal(elements["[data-fridge-feedback]"].animation.frames[2].opacity, 0);
    timer();
    assert.equal(elements["[data-fridge-feedback]"].textContent, "");
    grid.children[0].listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(saved, [{ id: "seed", quantity: 1 }, { id: "carrot", quantity: 2 },
        { id: "morsel", quantity: 3 }, { id: "fish", quantity: 2 }]);
    const list = elements["[data-fridge-list]"];
    assert.deepEqual(list.children.map(wrapper => wrapper.children[0].children[0].textContent), ["Fish", "Morsel", "Carrot", "Seed"]);
    assert.equal(list.children[0].children[0].className, "food-card");
    assert.deepEqual(list.children[0].children[0].children[2].children.map(stat => stat.textContent), ["1", "2", "-1"]);
    const quantity = list.children[0].children[1].children[0];
    assert.equal(quantity.value, "2");
    quantity.value = "5";
    quantity.listeners.change();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saved.find(entry => entry.id === "fish").quantity, 5);
    assert.equal(list.children[0].children[1].children[0].value, "5");

    failSave = true;
    grid.children[0].listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(elements["[data-fridge-status]"].textContent, "Unable to save fridge (status 500).");
    assert.equal(saved.find(entry => entry.id === "fish").quantity, 5);
    failSave = false;
    pauseSave = true;
    grid.children[0].listeners.click();
    grid.children[0].listeners.click();
    assert.equal(elements["[data-fridge-status]"].textContent, "Saving fridge. Please wait.");
    releaseSave();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(saved.find(entry => entry.id === "fish").quantity, 6);
    pauseSave = false;
    const storedFish = list.children[0].children[0];
    assert.equal(storedFish.attributes["aria-label"], "Remove Fish from fridge");
    assert.equal(storedFish.children[1].textContent, "Fish");
    storedFish.listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(saved, [{ id: "seed", quantity: 1 }, { id: "carrot", quantity: 2 }, { id: "morsel", quantity: 3 }]);
    assert.deepEqual(list.children.map(wrapper => wrapper.children[0].children[0].textContent), ["Morsel", "Carrot", "Seed"]);
    assert.equal(elements["[data-fridge-feedback]"].textContent, "Fish removed from your fridge.");
    timer();
    assert.equal(elements["[data-fridge-feedback]"].textContent, "");
    elements["[data-fridge-back]"].listeners.click();
    assert.equal(elements["[data-fridge-back]"].hidden, true);
    elements["[data-fridge-door]"].open = true;
    elements["[data-fridge-door]"].listeners.toggle();
    assert.equal(elements["[data-fridge-door-label]"].textContent, "Close fridge door");
    elements["[data-fridge-door]"].open = false;
    elements["[data-fridge-door]"].listeners.toggle();
    assert.equal(elements["[data-fridge-door-label]"].textContent, "Open fridge door");

    signedIn = false;
    elements["[data-fridge-fields]"].disabled = true;
    ui.setupFridge({ querySelector: () => section }, items, () => {});
    await new Promise(resolve => setImmediate(resolve));
    grid.children.find(button => button.attributes["aria-label"] === "Browse veggie ingredients").listeners.click();
    assert.equal(grid.children[0].attributes["aria-label"], "Add Carrot to fridge");
    grid.children[0].listeners.click();
    assert.equal(elements["[data-fridge-feedback]"].textContent, "Sign in to add ingredients to your fridge.");
    assert.deepEqual(saved, [{ id: "seed", quantity: 1 }, { id: "carrot", quantity: 2 }, { id: "morsel", quantity: 3 }]);
    assert.equal(elements["[data-fridge-signin]"].hidden, false);
});
