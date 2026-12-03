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
    const grid = section.querySelector("[data-fridge-grid]");
    const back = section.querySelector("[data-fridge-back]");
    const browseLabel = section.querySelector("[data-fridge-browse-label]");
    const list = section.querySelector("[data-fridge-list]");
    const enabled = section.querySelector("[data-fridge-enabled]");
    const status = section.querySelector("[data-fridge-status]");
    const feedback = section.querySelector("[data-fridge-feedback]");
    const door = section.querySelector("[data-fridge-door]");
    const inventory = foods.filter(food => isFoodIngredient(food) && food._id != null)
        .sort((left, right) => String(left.name || "").localeCompare(String(right.name || "")));
    const inventoryByKey = new Map(inventory.map(food => [`food:${String(food._id).trim().toLowerCase()}`, food]));
    let fridge = [];
    let feedbackTimer;
    let feedbackAnimation;
    let accountState = "loading";
    let saving = false;
    const recipes = foods.filter(food => food.catalogCategory === "Recipe" && food.type !== "ingredient");
    let result = { matches: new Set(), incomplete: false };

    function groups(keys) {
        return [...groupRecipeIngredients(inventory, keys, false)].sort(([left], [right]) => {
            if (left === "other / unknown") return 1;
            if (right === "other / unknown") return -1;
            return left.localeCompare(right);
        });
    }

    function showTypes() {
        grid.replaceChildren();
        back.hidden = true;
        browseLabel.textContent = "Choose a food type.";
        const available = new Map(groups([...inventoryByKey.keys()]));
        const types = [...new Set([
            ...Object.keys(foodTypeImages).filter(type => type !== "filler"),
            ...available.keys()
        ])].sort((left, right) => {
            if (left === "other / unknown") return 1;
            if (right === "other / unknown") return -1;
            return left.localeCompare(right);
        });
        for (const type of types) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "fridge-grid-item";
            button.setAttribute("aria-label", `Browse ${foodLabel(type)} ingredients`);
            const picture = document.createElement("span");
            picture.className = "fridge-grid-picture";
            addNamedImage(picture, foodLabel(type), foodTypeImages[type]);
            const label = document.createElement("span");
            label.textContent = foodLabel(type);
            button.append(picture, label);
            button.addEventListener("click", () => showIngredients(type, available.get(type) || []));
            grid.appendChild(button);
        }
    }

    function showIngredients(type, keys) {
        grid.replaceChildren();
        back.hidden = false;
        browseLabel.textContent = `${foodLabel(type)} ingredients: select one to add it.`;
        if (!keys.length) {
            grid.textContent = "No ingredients available for this food type.";
            return;
        }
        for (const key of keys) {
            const food = inventoryByKey.get(key);
            const name = food.name || String(food._id);
            const button = document.createElement("button");
            button.type = "button";
            button.className = "fridge-grid-item";
            button.setAttribute("aria-label", `Add ${name} to fridge`);
            const picture = document.createElement("span");
            picture.className = "fridge-grid-picture";
            addFoodImage(picture, food);
            const label = document.createElement("span");
            label.textContent = name;
            button.append(picture, label);
            button.addEventListener("click", () => {
                if (accountState !== "ready") {
                    const message = accountState === "signed-out"
                        ? "Sign in to add ingredients to your fridge."
                        : accountState === "loading" ? "Your fridge is still loading." : "Unable to load your fridge. Refresh and try again.";
                    status.textContent = message;
                    showFeedback(message);
                    return;
                }
                if (saving) {
                    status.textContent = "Saving fridge. Please wait.";
                    return;
                }
                const id = String(food._id);
                const existing = fridge.find(entry => entry.id === id);
                const amount = (existing?.quantity || 0) + 1;
                if (amount > 9999) {
                    status.textContent = `${name} is already at the maximum quantity of 9999.`;
                    return;
                }
                save([...fridge.filter(entry => entry.id !== id), { id, quantity: amount }], `${name} added to your fridge.`);
            });
            grid.appendChild(button);
        }
    }

    function update() {
        result = enabled.checked ? craftableFridgeRecipes(recipes, inventory, fridge) :
            { matches: new Set(), incomplete: false };
        onChange(enabled.checked, result);
    }

    function render() {
        list.replaceChildren();
        if (!fridge.length) {
            list.textContent = "Your fridge is empty.";
            return;
        }
        const primaryTypes = new Map();
        for (const [type, keys] of groups([...inventoryByKey.keys()])) {
            for (const key of keys) {
                if (!primaryTypes.has(key)) primaryTypes.set(key, type);
            }
        }
        const entries = fridge.map(entry => {
            const key = `food:${entry.id.trim().toLowerCase()}`;
            const food = inventoryByKey.get(key);
            return {
                entry,
                food: food || { _id: entry.id, name: `Unavailable ingredient: ${entry.id}`, catalogCategory: "Ingredient" },
                type: primaryTypes.get(key) || "other / unknown"
            };
        }).sort((left, right) => {
            if (left.type === "other / unknown" && right.type !== left.type) return 1;
            if (right.type === "other / unknown" && left.type !== right.type) return -1;
            return left.type.localeCompare(right.type) ||
                String(left.food.name || left.entry.id).localeCompare(String(right.food.name || right.entry.id)) ||
                left.entry.id.localeCompare(right.entry.id);
        });
        for (const { entry, food } of entries) {
            const name = food.name || entry.id;
            const card = createFoodCard(food, foods, () =>
                save(fridge.filter(item => item.id !== entry.id), `${name} removed from your fridge.`));
            card.setAttribute("aria-label", `Remove ${name} from fridge`);
            const quantityLabel = document.createElement("label");
            quantityLabel.className = "fridge-stored-quantity";
            quantityLabel.textContent = "Qty";
            const quantity = document.createElement("input");
            quantity.type = "number";
            quantity.min = "1";
            quantity.max = "9999";
            quantity.step = "1";
            quantity.value = String(entry.quantity);
            quantity.setAttribute("aria-label", `Quantity of ${name}`);
            quantity.addEventListener("change", () => {
                const amount = Number(quantity.value);
                if (!Number.isSafeInteger(amount) || amount < 1 || amount > 9999) {
                    quantity.value = String(entry.quantity);
                    status.textContent = "Choose a whole quantity from 1 to 9999.";
                    return;
                }
                save(fridge.map(item => item.id === entry.id ? { ...item, quantity: amount } : item));
            });
            quantityLabel.appendChild(quantity);
            const wrapper = document.createElement("div");
            wrapper.className = "fridge-stored-card";
            wrapper.append(card, quantityLabel);
            list.appendChild(wrapper);
        }
    }

    function clearFeedback() {
        clearTimeout(feedbackTimer);
        if (feedbackAnimation) feedbackAnimation.cancel();
        feedback.textContent = "";
    }

    function showFeedback(message) {
        clearFeedback();
        feedback.textContent = message;
        if (typeof feedback.animate === "function") {
            feedbackAnimation = feedback.animate([
                { opacity: 1, offset: 0 },
                { opacity: 1, offset: 0.7 },
                { opacity: 0, offset: 1 }
            ], { duration: 3000, fill: "forwards" });
        }
        feedbackTimer = setTimeout(() => { feedback.textContent = ""; }, 3000);
    }

    async function save(next, message = "") {
        saving = true;
        fields.disabled = true;
        clearFeedback();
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
            status.textContent = "Your fridge is ready.";
            if (message) showFeedback(message);
        } catch (error) {
            console.error("Failed to save fridge:", error);
            status.textContent = error.message;
            render();
        } finally {
            saving = false;
            fields.disabled = false;
        }
    }

    showTypes();
    back.addEventListener("click", showTypes);
    door.addEventListener("toggle", () => {
        section.querySelector("[data-fridge-door-label]").textContent = door.open ? "Close fridge door" : "Open fridge door";
    });
    enabled.addEventListener("change", update);
    fetch("/api/auth/me").then(response => {
        if (!response.ok) throw new Error(`Unable to check your account (status ${response.status}).`);
        return response.json();
    }).then(({ user }) => {
        if (!user) {
            accountState = "signed-out";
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
            accountState = "ready";
            fields.disabled = false;
            status.textContent = "Your fridge is ready.";
        });
    }).catch(error => {
        accountState = "error";
        console.error("Failed to load fridge:", error);
        status.textContent = error.message;
    });
}
