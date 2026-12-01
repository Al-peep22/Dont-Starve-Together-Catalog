function recipeIngredients(recipe) {
    if (!Array.isArray(recipe.ingredients)) {
        return [];
    }

    return recipe.ingredients.flatMap(ingredient => {
        if (!ingredient || typeof ingredient !== "object") {
            return [];
        }
        return [["food", ingredient.food_id], ["type", ingredient.value], ["type", ingredient.type]]
            .filter(([, value]) => typeof value === "string" && value.trim())
            .map(([kind, value]) => ({
                key: `${kind}:${value.trim().toLowerCase()}`,
                alternative: ingredient.xor === true
            }));
    });
}

function recipeStat(recipe, stat) {
    const value = recipe.stats?.[stat] ?? recipe[stat];
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function recipeScore(recipe, sort) {
    if (sort !== "overall") {
        return recipeStat(recipe, sort);
    }
    const stats = ["health", "sanity", "hunger"].map(stat => recipeStat(recipe, stat));
    return stats.some(value => value === null) ? null : stats.reduce((sum, value) => sum + value, 0);
}

function recipeStatSummary(recipe) {
    return ["health", "sanity", "hunger"].map(stat => {
        const value = recipeStat(recipe, stat);
        return `${stat[0].toUpperCase()}${stat.slice(1)}: ${value === null ? "N/A" : value}`;
    }).join(" | ");
}

function filterRecipes(recipes, search, selectedIngredients, sort) {
    const query = search.trim().toLowerCase();
    return recipes.filter(recipe => {
        if (!String(recipe.name || "").toLowerCase().includes(query)) {
            return false;
        }
        const ingredients = recipeIngredients(recipe);
        const keys = new Set(ingredients.map(ingredient => ingredient.key));
        if (!selectedIngredients.every(key => keys.has(key))) {
            return false;
        }
        const selectedAlternatives = new Set(ingredients
            .filter(ingredient => ingredient.alternative && selectedIngredients.includes(ingredient.key))
            .map(ingredient => ingredient.key));
        return selectedAlternatives.size <= 1;
    }).sort((left, right) => {
        if (sort !== "name") {
            const leftScore = recipeScore(left, sort);
            const rightScore = recipeScore(right, sort);
            if (leftScore === null && rightScore !== null) return 1;
            if (leftScore !== null && rightScore === null) return -1;
            if (leftScore !== null && rightScore !== null && leftScore !== rightScore) {
                return rightScore - leftScore;
            }
        }
        return String(left.name || "").localeCompare(String(right.name || ""));
    });
}

function groupRecipeIngredients(items, ingredientKeys) {
    const foodValues = new Map();
    for (const item of items) {
        if (typeof item._id !== "string" || !Array.isArray(item.foodValues)) continue;
        const values = item.foodValues
            .filter(entry => entry && typeof entry.value === "string" && entry.value.trim() &&
                typeof entry.quantity === "number" && entry.quantity > 0)
            .map(entry => entry.value.trim().toLowerCase());
        foodValues.set(item._id.trim().toLowerCase(), [...new Set(values)]);
    }

    const groups = new Map();
    for (const key of ingredientKeys) {
        const id = key.slice("food:".length);
        const values = foodValues.get(id);
        for (const value of values?.length ? values : ["other / unknown"]) {
            if (!groups.has(value)) groups.set(value, []);
            groups.get(value).push(key);
        }
    }
    return groups;
}

function setupRecipeFilters(page, items, render) {
    const recipes = items.filter(item => item._id !== undefined && item._id !== null);
    const controls = page.querySelector("[data-recipe-controls]");
    const search = page.querySelector("[data-recipe-search]");
    const sort = page.querySelector("[data-recipe-sort]");
    const options = page.querySelector("[data-recipe-options]");
    const typeOptions = page.querySelector("[data-type-options]");
    const ingredientOptions = page.querySelector("[data-ingredient-options]");
    const typeSummary = page.querySelector("[data-type-summary]");
    const ingredientSummary = page.querySelector("[data-ingredient-summary]");
    const count = page.querySelector("[data-recipe-count]");
    const ingredients = [...new Set(recipes.flatMap(recipe =>
        recipeIngredients(recipe).map(ingredient => ingredient.key)
    ))].sort((left, right) => left.slice(left.indexOf(":") + 1)
        .localeCompare(right.slice(right.indexOf(":") + 1)) || left.localeCompare(right));

    function addOption(container, key) {
        const separator = key.indexOf(":");
        const name = key.slice(separator + 1).replace(/_/g, " ");
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.value = key;
        label.append(checkbox, document.createTextNode(` ${name}`));
        container.appendChild(label);
    }

    for (const key of ingredients.filter(key => key.startsWith("type:"))) {
        addOption(typeOptions, key);
    }

    const groups = groupRecipeIngredients(items, ingredients.filter(key => key.startsWith("food:")));
    const groupNames = [...groups.keys()].sort((left, right) => {
        if (left === "other / unknown") return 1;
        if (right === "other / unknown") return -1;
        return left.localeCompare(right);
    });
    for (const name of groupNames) {
        const group = document.createElement("details");
        const heading = document.createElement("summary");
        const choices = document.createElement("div");
        heading.textContent = name.replace(/_/g, " ");
        choices.className = "ingredient-options";
        for (const key of groups.get(name)) {
            addOption(choices, key);
        }
        group.append(heading, choices);
        ingredientOptions.appendChild(group);
    }

    function update() {
        const selected = [...new Set([...options.querySelectorAll("input:checked")].map(input => input.value))];
        const results = filterRecipes(recipes, search.value, selected, sort.value);
        const types = selected.filter(key => key.startsWith("type:")).length;
        const foods = selected.length - types;
        typeSummary.textContent = `Food value types${types ? ` (${types} selected)` : ""}`;
        ingredientSummary.textContent = `Specific ingredients${foods ? ` (${foods} selected)` : ""}`;
        count.textContent = `${results.length} ${results.length === 1 ? "recipe" : "recipes"} found.`;
        render(results);
    }

    search.addEventListener("input", update);
    sort.addEventListener("change", update);
    options.addEventListener("change", event => {
        if (event.target.type === "checkbox") {
            for (const checkbox of options.querySelectorAll("input[type=checkbox]")) {
                if (checkbox.value === event.target.value) checkbox.checked = event.target.checked;
            }
        }
        update();
    });
    page.querySelector("[data-clear-ingredients]").addEventListener("click", () => {
        for (const checkbox of options.querySelectorAll("input:checked")) {
            checkbox.checked = false;
        }
        update();
    });
    controls.disabled = false;
    update();
}
