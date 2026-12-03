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
