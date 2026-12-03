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
        if (selectedIngredients.length && (recipe.catalogCategory === "Ingredient" || recipe.type === "ingredient")) {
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
    const foods = items.filter(item => item._id !== undefined && item._id !== null);
    const controls = page.querySelector("[data-recipe-controls]");
    const search = page.querySelector("[data-recipe-search]");
    const sort = page.querySelector("[data-recipe-sort]");
    const options = page.querySelector("[data-recipe-options]");
    const typeOptions = page.querySelector("[data-type-options]");
    const ingredientOptions = page.querySelector("[data-ingredient-options]");
    const typeSummary = page.querySelector("[data-type-summary]");
    const ingredientSummary = page.querySelector("[data-ingredient-summary]");
    const count = page.querySelector("[data-recipe-count]");
    const ingredients = [...new Set(foods.filter(item =>
        item.catalogCategory === "Recipe" && item.type !== "ingredient"
    ).flatMap(recipe =>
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
        const results = filterRecipes(foods, search.value, selected, sort.value);
        const types = selected.filter(key => key.startsWith("type:")).length;
        const foodCount = selected.length - types;
        typeSummary.textContent = `Food value types${types ? ` (${types} selected)` : ""}`;
        ingredientSummary.textContent = `Specific ingredients${foodCount ? ` (${foodCount} selected)` : ""}`;
        count.textContent = `${results.length} ${results.length === 1 ? "entry" : "entries"} found.`;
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

function addFoodImage(container, item) {
    const imageName = typeof item.image === "string" ? item.image.trim() : "";
    if (!imageName) {
        const message = document.createElement("span");
        message.className = "food-image-missing";
        message.textContent = "Image unavailable";
        container.appendChild(message);
        return;
    }

    const folder = item.catalogCategory === "Ingredient" || item.type === "ingredient" ? "ingredients" : "recipes";
    const isFilename = !imageName.includes("/") && !imageName.includes("\\") && !/^https?:/i.test(imageName);
    const alternate = isFilename ? imageName.replace(/\.(png|webp)$/i, (_, extension) =>
        extension.toLowerCase() === "png" ? ".webp" : ".png") : imageName;
    const normalizedPath = imageName.replace(/\\/g, "/");
    const imagePath = isFilename ? `/images/food/${folder}/${encodeURIComponent(imageName)}` :
        /^(images|uploads)\//.test(normalizedPath) ? `/${normalizedPath}` : normalizedPath;
    const alternatePath = `/images/food/${folder}/${encodeURIComponent(alternate)}`;
    const image = document.createElement("img");
    image.alt = "";
    image.src = imagePath;
    let triedAlternate = false;
    image.addEventListener("error", () => {
        if (!triedAlternate && alternate !== imageName) {
            triedAlternate = true;
            image.src = alternatePath;
            return;
        }
        image.replaceWith(Object.assign(document.createElement("span"), {
            className: "food-image-missing",
            textContent: "Image unavailable"
        }));
    });
    container.appendChild(image);
}

function createFoodCard(item) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "food-card";
    const title = document.createElement("span");
    title.className = "food-card-title";
    title.textContent = typeof item.name === "string" ? item.name : "Untitled";
    const image = document.createElement("span");
    image.className = "food-card-image";
    addFoodImage(image, item);
    const stats = document.createElement("span");
    stats.className = "food-card-stats";
    for (const stat of ["health", "hunger", "sanity"]) {
        const value = recipeStat(item, stat);
        const label = document.createElement("span");
        label.textContent = value === null ? "?" : String(value);
        label.setAttribute("aria-label", `${stat}: ${value === null ? "not available" : value}`);
        stats.appendChild(label);
    }
    card.append(title, image, stats);
    card.addEventListener("click", () => openFoodDialog(item));
    return card;
}

function setupFoodDialog() {
    const dialog = document.querySelector("[data-food-dialog]");
    dialog.querySelector("[data-food-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            event.preventDefault();
            dialog.close();
        }
    });
    dialog.addEventListener("click", event => {
        const bounds = dialog.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) {
            dialog.close();
        }
    });
}

function openFoodDialog(item) {
    const dialog = document.querySelector("[data-food-dialog]");
    const detail = dialog.querySelector("[data-food-detail]");
    detail.replaceChildren();

    const heading = document.createElement("div");
    heading.className = "title-with-favorite";
    const title = document.createElement("h2");
    title.id = "food-dialog-title";
    title.textContent = typeof item.name === "string" ? item.name : "Untitled";
    heading.appendChild(title);
    if (item.catalogCategory === "Recipe") {
        const favorite = document.createElement("div");
        favorite.className = "favorite-control";
        heading.appendChild(favorite);
        setupFavorite(favorite, "Recipe", String(item._id), title.textContent);
    }
    const image = document.createElement("div");
    image.className = "food-dialog-image";
    addFoodImage(image, item);
    const fields = document.createElement("dl");
    fields.className = "record-details";
    for (const [key, value] of Object.entries(item)) {
        if (["_id", "name", "image", "catalogCategory"].includes(key)) continue;
        const term = document.createElement("dt");
        term.textContent = formatLabel(key);
        const description = document.createElement("dd");
        description.append(renderValue(value));
        fields.append(term, description);
    }
    detail.append(heading, image, fields);
    dialog.showModal();
}
