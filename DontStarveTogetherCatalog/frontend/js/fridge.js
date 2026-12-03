function foodValuesForCrafting(food) {
    if (!Array.isArray(food.foodValues)) return null;
    const values = new Map();
    for (const entry of food.foodValues) {
        if (!entry || typeof entry.value !== "string" || !entry.value.trim() ||
            typeof entry.quantity !== "number" || !Number.isFinite(entry.quantity) || entry.quantity < 0) return null;
        const key = entry.value.trim().toLowerCase();
        values.set(key, (values.get(key) || 0) + entry.quantity);
    }
    return values;
}

function fridgeRequirement(entry, restriction = false) {
    if (!entry || typeof entry !== "object") return null;
    const fields = ["food_id", "type", "value"].filter(key => typeof entry[key] === "string" && entry[key].trim());
    if (fields.length !== 1) return null;
    const kind = fields[0];
    const quantity = entry.quantity === undefined && restriction && kind !== "value" ? 0 : entry.quantity;
    if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0) return null;
    return {
        kind, id: entry[kind].trim().toLowerCase(), quantity,
        alternative: entry.xor === true, cookedAllowed: entry.cookedAllowed === true
    };
}

function prepareFridgeRecipe(recipe, stocks) {
    if (!Array.isArray(recipe.ingredients) || !recipe.ingredients.length ||
        !Array.isArray(recipe.restrictions) || typeof recipe.priority !== "number" ||
        !Number.isFinite(recipe.priority)) return null;
    const requirements = recipe.ingredients.map(entry => fridgeRequirement(entry));
    const restrictions = recipe.restrictions.map(entry => fridgeRequirement(entry, true));
    if (requirements.some(entry => !entry) || restrictions.some(entry => !entry)) return null;
    function contribution(requirement, stock) {
        if (requirement.kind === "food_id") {
            const exact = String(stock.food._id).toLowerCase() === requirement.id;
            const cooked = requirement.cookedAllowed && Array.isArray(stock.food.retrievalSources) &&
                stock.food.retrievalSources.some(source =>
                    String(source?.source_id || "").toLowerCase() === requirement.id &&
                    typeof source.relevance === "string" && /\b(cook|cooked)\b/i.test(source.relevance));
            return exact || cooked ? 1 : 0;
        }
        const value = stock.values.get(requirement.id) || 0;
        return requirement.kind === "type" ? Number(value > 0) : value;
    }
    for (const entry of [...requirements, ...restrictions]) {
        entry.contributions = stocks.map(stock => contribution(entry, stock));
    }
    return { recipe, requirements, restrictions };
}

function fridgeRecipeMatches(prepared, counts) {
    const total = entry => entry.contributions.reduce((sum, value, index) => sum + value * counts[index], 0);
    const regular = prepared.requirements.filter(entry => !entry.alternative);
    const alternatives = prepared.requirements.filter(entry => entry.alternative);
    return regular.every(entry => total(entry) + 1e-9 >= entry.quantity) &&
        (!alternatives.length || alternatives.filter(entry => total(entry) + 1e-9 >= entry.quantity).length === 1) &&
        prepared.restrictions.every(entry => total(entry) <= entry.quantity + 1e-9);
}

function craftableFridgeRecipes(recipes, ingredients, fridge) {
    const foods = new Map(ingredients.map(food => [String(food._id), food]));
    let incomplete = false;
    const stocks = [];
    for (const entry of fridge) {
        const food = foods.get(entry.id);
        const values = food && foodValuesForCrafting(food);
        if (!food || !values) {
            incomplete = true;
            continue;
        }
        if (Number.isSafeInteger(entry.quantity) && entry.quantity > 0) {
            stocks.push({ food, values, quantity: Math.min(entry.quantity, 4) });
        }
    }
    const prepared = recipes.map(recipe => prepareFridgeRecipe(recipe, stocks));
    if (prepared.some(entry => !entry)) incomplete = true;
    const valid = prepared.filter(Boolean);
    const counts = stocks.map(() => 0);
    const matches = new Set();

    for (const candidate of valid) {
        const stronger = valid.filter(other => other.recipe.priority > candidate.recipe.priority);
        let remainingChecks = 20000;
        const total = entry => entry.contributions.reduce((sum, value, index) => sum + value * counts[index], 0);
        function possible(entry, start, remaining) {
            let max = 0;
            for (let index = start; index < stocks.length; index++) {
                if (counts[index] < stocks[index].quantity) max = Math.max(max, entry.contributions[index]);
            }
            return total(entry) + remaining * max + 1e-9 >= entry.quantity;
        }
        function search(start, remaining) {
            if (--remainingChecks < 0) {
                incomplete = true;
                return false;
            }
            if (candidate.restrictions.some(entry => total(entry) > entry.quantity + 1e-9)) return false;
            const regular = candidate.requirements.filter(entry => !entry.alternative);
            const alternatives = candidate.requirements.filter(entry => entry.alternative);
            if (!regular.every(entry => possible(entry, start, remaining)) ||
                (alternatives.length && !alternatives.some(entry => possible(entry, start, remaining))) ||
                alternatives.filter(entry => total(entry) + 1e-9 >= entry.quantity).length > 1) return false;
            if (!remaining) {
                return fridgeRecipeMatches(candidate, counts) &&
                    !stronger.some(other => fridgeRecipeMatches(other, counts));
            }
            for (let index = start; index < stocks.length; index++) {
                if (remainingChecks < 0) return false;
                if (counts[index] >= stocks[index].quantity) continue;
                counts[index]++;
                const found = search(index, remaining - 1);
                counts[index]--;
                if (found) return true;
            }
            return false;
        }
        if (search(0, 4)) matches.add(candidate.recipe);
    }
    return { matches, incomplete };
}

function setupFridge(page, foods, onChange) {
    const section = page.querySelector("[data-fridge]");
    const fields = section.querySelector("[data-fridge-fields]");
    const select = section.querySelector("[data-fridge-ingredient]");
    const quantity = section.querySelector("[data-fridge-quantity]");
    const list = section.querySelector("[data-fridge-list]");
    const enabled = section.querySelector("[data-fridge-enabled]");
    const status = section.querySelector("[data-fridge-status]");
    const inventory = foods.filter(food => food.catalogCategory === "Ingredient" && food._id != null)
        .sort((left, right) => String(left.name || "").localeCompare(String(right.name || "")));
    let fridge = [];
    const recipes = foods.filter(food => food.catalogCategory === "Recipe" && food.type !== "ingredient");
    let result = { matches: new Set(), incomplete: false };

    for (const food of inventory) {
        const option = document.createElement("option");
        option.value = String(food._id);
        option.textContent = food.name || String(food._id);
        select.appendChild(option);
    }

    function update() {
        result = enabled.checked ? craftableFridgeRecipes(recipes, inventory, fridge) :
            { matches: new Set(), incomplete: false };
        onChange(enabled.checked, result);
    }

    function render() {
        list.replaceChildren();
        for (const entry of fridge) {
            const food = inventory.find(item => String(item._id) === entry.id);
            const row = document.createElement("li");
            const text = document.createElement("span");
            text.textContent = `${food?.name || `Unavailable ingredient: ${entry.id}`} (${entry.quantity})`;
            const remove = document.createElement("button");
            remove.type = "button";
            remove.textContent = "Remove";
            remove.setAttribute("aria-label", `Remove ${food?.name || entry.id} from fridge`);
            remove.addEventListener("click", () => save(fridge.filter(item => item.id !== entry.id)));
            row.append(text, remove);
            list.appendChild(row);
        }
    }

    async function save(next) {
        fields.disabled = true;
        status.textContent = "Saving fridge...";
        try {
            const response = await fetch("/api/fridge", {
                method: "PUT",
                headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
                body: JSON.stringify({ fridge: next })
            });
            if (!response.ok) throw new Error(`Unable to save fridge (status ${response.status}).`);
            fridge = await response.json();
            render();
            update();
            status.textContent = "Fridge saved.";
        } catch (error) {
            console.error("Failed to save fridge:", error);
            status.textContent = error.message;
        } finally {
            fields.disabled = false;
        }
    }

    section.querySelector("[data-fridge-add]").addEventListener("click", () => {
        const amount = Number(quantity.value);
        if (!select.value || !Number.isSafeInteger(amount) || amount < 1 || amount > 9999) {
            status.textContent = "Choose an ingredient and a whole quantity from 1 to 9999.";
            return;
        }
        save([...fridge.filter(item => item.id !== select.value), { id: select.value, quantity: amount }]);
    });
    enabled.addEventListener("change", update);
    fetch("/api/auth/me").then(response => {
        if (!response.ok) throw new Error(`Unable to check your account (status ${response.status}).`);
        return response.json();
    }).then(({ user }) => {
        if (!user) {
            status.textContent = "Sign in to save and search your fridge.";
            section.querySelector("[data-fridge-signin]").hidden = false;
            return null;
        }
        return fetch("/api/fridge").then(response => {
            if (!response.ok) throw new Error(`Unable to load fridge (status ${response.status}).`);
            return response.json();
        }).then(entries => {
            fridge = entries;
            render();
            fields.disabled = false;
            status.textContent = "Your fridge is ready.";
        });
    }).catch(error => {
        console.error("Failed to load fridge:", error);
        status.textContent = error.message;
    });
}
