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

function foodHasValue(food, type) {
    return Array.isArray(food?.foodValues) && food.foodValues.some(entry =>
        typeof entry?.value === "string" && entry.value.trim().toLowerCase() === type &&
        typeof entry.quantity === "number" && Number.isFinite(entry.quantity) && entry.quantity > 0);
}

function isFoodIngredient(item) {
    return item.catalogCategory === "Ingredient" || item.type === "ingredient";
}

function matchesFoodFilter(item, key, foods) {
    const separator = key.indexOf(":");
    const kind = key.slice(0, separator);
    const id = key.slice(separator + 1);
    if (isFoodIngredient(item)) {
        return kind === "food" ? String(item._id).toLowerCase() === id : foodHasValue(item, id);
    }
    const requirements = Array.isArray(item.ingredients) ? item.ingredients : [];
    if (kind === "type") {
        return requirements.some(entry => {
            if (!entry || typeof entry !== "object") return false;
            if ([entry.type, entry.value].some(value => typeof value === "string" && value.trim().toLowerCase() === id)) return true;
            const food = foods.find(food => isFoodIngredient(food) &&
                String(food._id).toLowerCase() === String(entry.food_id || "").toLowerCase());
            return foodHasValue(food, id);
        });
    }
    const selected = foods.find(food => isFoodIngredient(food) &&
        String(food._id).toLowerCase() === id);
    return requirements.some(entry => {
        if (!entry || typeof entry !== "object") return false;
        if (typeof entry.food_id === "string") {
            if (entry.food_id.trim().toLowerCase() === id) return true;
            return entry.cookedAllowed === true && Array.isArray(selected?.retrievalSources) &&
                selected.retrievalSources.some(source =>
                    String(source?.source_id || "").toLowerCase() === entry.food_id.toLowerCase() &&
                    typeof source.relevance === "string" && /\b(cook|cooked)\b/i.test(source.relevance));
        }
        return [entry.type, entry.value].some(value =>
            typeof value === "string" && foodHasValue(selected, value.trim().toLowerCase()));
    });
}

function filterRecipes(recipes, search, selectedIngredients, sort, matchAll = true, foods = recipes) {
    const query = search.trim().toLowerCase();
    return recipes.filter(recipe => {
        if (!String(recipe.name || "").toLowerCase().includes(query)) {
            return false;
        }
        const matches = selectedIngredients.map(key => matchesFoodFilter(recipe, key, foods));
        if (matches.length && !(matchAll ? matches.every(Boolean) : matches.some(Boolean))) {
            return false;
        }
        return true;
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

function groupRecipeIngredients(items, ingredientKeys, includeFiller = true) {
    const foodValues = new Map();
    for (const item of items) {
        if (typeof item._id !== "string" || !Array.isArray(item.foodValues)) continue;
        const values = item.foodValues
            .filter(entry => entry && typeof entry.value === "string" && entry.value.trim() &&
                (includeFiller || entry.value.trim().toLowerCase() !== "filler") &&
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

function setupRecipeFilters(page, items, render, initialType = null) {
    const foods = items.filter(item => item._id !== undefined && item._id !== null);
    const controls = page.querySelector("[data-recipe-controls]");
    const search = page.querySelector("[data-recipe-search]");
    const sort = page.querySelector("[data-recipe-sort]");
    const matchAll = page.querySelector("[data-match-all]");
    const options = page.querySelector("[data-recipe-options]");
    const typeOptions = page.querySelector("[data-type-options]");
    const ingredientOptions = page.querySelector("[data-ingredient-options]");
    const typeSummary = page.querySelector("[data-type-summary]");
    const ingredientSummary = page.querySelector("[data-ingredient-summary]");
    const count = page.querySelector("[data-recipe-count]");
    const ingredientKeys = foods.filter(isFoodIngredient)
        .map(item => `food:${String(item._id).trim().toLowerCase()}`);
    const valueKeys = foods.filter(isFoodIngredient)
        .flatMap(item => Array.isArray(item.foodValues) ? item.foodValues : [])
        .filter(entry => typeof entry?.value === "string" && entry.value.trim() &&
            typeof entry.quantity === "number" && entry.quantity > 0)
        .map(entry => `type:${entry.value.trim().toLowerCase()}`);
    const ingredients = [...new Set([...ingredientKeys, ...valueKeys, ...foods.filter(item =>
        item.catalogCategory === "Recipe" && item.type !== "ingredient"
    ).flatMap(recipe =>
        recipeIngredients(recipe).map(ingredient => ingredient.key)
    )])].sort((left, right) => left.slice(left.indexOf(":") + 1)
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

    const typeKey = typeof initialType === "string" && /^[a-z0-9_]+$/i.test(initialType)
        ? `type:${initialType.toLowerCase()}` : null;
    const typeKeys = ingredients.filter(key => key.startsWith("type:"));
    if (typeKey && !typeKeys.includes(typeKey)) typeKeys.push(typeKey);
    for (const key of typeKeys) {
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

    let fridgeEnabled = false;
    let fridgeResult = { matches: new Set(), incomplete: false };
    function update() {
        const selected = [...new Set([...options.querySelectorAll("input:checked")].map(input => input.value))];
        const results = filterRecipes(foods, search.value, selected, sort.value, matchAll.checked, foods)
            .filter(item => !fridgeEnabled || fridgeResult.matches.has(item));
        const types = selected.filter(key => key.startsWith("type:")).length;
        const foodCount = selected.length - types;
        typeSummary.textContent = `Food value types${types ? ` (${types} selected)` : ""}`;
        ingredientSummary.textContent = `Specific ingredients${foodCount ? ` (${foodCount} selected)` : ""}`;
        count.textContent = `${results.length} ${results.length === 1 ? "entry" : "entries"} found.`;
        page.querySelector("[data-fridge-warning]").textContent = fridgeEnabled && fridgeResult.incomplete
            ? "Some recipes could not be fully checked because data is incomplete or the search limit was reached. Results may be missing or affected by unknown recipe priority." : "";
        render(results);
    }

    search.addEventListener("input", update);
    sort.addEventListener("change", update);
    matchAll.addEventListener("change", update);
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
    if (typeKey) {
        for (const checkbox of typeOptions.querySelectorAll("input[type=checkbox]")) {
            checkbox.checked = checkbox.value === typeKey;
        }
    }
    controls.disabled = false;
    update();
    return (enabled, result) => {
        fridgeEnabled = enabled;
        fridgeResult = result;
        update();
    };
}

const trimmedFoodImages = new Map();

function trimFoodImage(image) {
    const source = image.currentSrc || image.src;
    if (new URL(source, window.location.href).origin !== window.location.origin) return;
    if (trimmedFoodImages.has(source)) {
        image.src = trimmedFoodImages.get(source);
        return;
    }

    const sample = document.createElement("canvas");
    const scale = Math.min(1, 128 / Math.max(image.naturalWidth, image.naturalHeight));
    sample.width = Math.max(1, Math.round(image.naturalWidth * scale));
    sample.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = sample.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Unable to inspect food image transparency.");
    context.drawImage(image, 0, 0, sample.width, sample.height);
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data;
    let left = sample.width, top = sample.height, right = -1, bottom = -1;
    for (let y = 0; y < sample.height; y++) {
        for (let x = 0; x < sample.width; x++) {
            if (pixels[(y * sample.width + x) * 4 + 3] > 8) {
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
        }
    }
    if (right < 0) return;
    left = Math.max(0, left - 1);
    top = Math.max(0, top - 1);
    right = Math.min(sample.width, right + 2);
    bottom = Math.min(sample.height, bottom + 2);
    if (left === 0 && top === 0 && right === sample.width && bottom === sample.height) return;

    const x = left * image.naturalWidth / sample.width;
    const y = top * image.naturalHeight / sample.height;
    const width = (right - left) * image.naturalWidth / sample.width;
    const height = (bottom - top) * image.naturalHeight / sample.height;
    const output = document.createElement("canvas");
    const outputScale = Math.min(1, 512 / Math.max(width, height));
    output.width = Math.max(1, Math.ceil(width * outputScale));
    output.height = Math.max(1, Math.ceil(height * outputScale));
    const outputContext = output.getContext("2d");
    if (!outputContext) throw new Error("Unable to size food image.");
    outputContext.drawImage(image, x, y, width, height, 0, 0, output.width, output.height);
    const trimmed = output.toDataURL("image/png");
    trimmedFoodImages.set(source, trimmed);
    image.src = trimmed;
}

function addFoodImage(container, item) {
    const imageName = typeof item.image === "string" ? item.image.trim() : "";
    const missingName = typeof item.name === "string" && item.name.trim() ? item.name : "image";
    const fallbackNames = isFoodIngredient(item)
        ? [item._id, typeof item.name === "string" ? item.name.trim().replace(/\s+/g, "_") : ""]
            .filter(value => typeof value === "string" && /^[a-z0-9_-]{1,200}$/i.test(value))
        : [];
    if (!imageName && !fallbackNames.length) {
        const message = document.createElement("span");
        message.className = "food-image-missing";
        message.textContent = `Missing ${missingName}`;
        container.appendChild(message);
        return;
    }

    const folder = isFoodIngredient(item) ? "ingredients" : "recipes";
    const isFilename = !imageName.includes("/") && !imageName.includes("\\") && !/^https?:/i.test(imageName);
    const alternate = isFilename ? imageName.replace(/\.(png|webp)$/i, (_, extension) =>
        extension.toLowerCase() === "png" ? ".webp" : ".png") : imageName;
    const normalizedPath = imageName.replace(/\\/g, "/");
    const imagePath = isFilename ? `/images/food/${folder}/${encodeURIComponent(imageName)}` :
        /^(images|uploads)\//.test(normalizedPath) ? `/${normalizedPath}` : normalizedPath;
    const alternatePath = `/images/food/${folder}/${encodeURIComponent(alternate)}`;
    const sources = [];
    if (imageName) sources.push(imagePath);
    if (imageName && isFilename && alternate !== imageName) sources.push(alternatePath);
    for (const name of new Set(fallbackNames)) {
        sources.push(`/api/ingredient-image/${encodeURIComponent(name)}`);
    }
    const image = document.createElement("img");
    image.alt = "";
    let sourceIndex = 0;
    let inspected = false;
    image.addEventListener("load", () => {
        if (inspected) return;
        inspected = true;
        try {
            trimFoodImage(image);
        } catch (error) {
            console.error(`Unable to size image for ${missingName}:`, error);
        }
    });
    image.addEventListener("error", () => {
        if (++sourceIndex < sources.length) {
            image.src = sources[sourceIndex];
            return;
        }
        image.replaceWith(Object.assign(document.createElement("span"), {
            className: "food-image-missing",
            textContent: `Missing ${missingName}`
        }));
    });
    container.appendChild(image);
    image.src = sources[0];
}

function createFoodCard(item, foods = [], onSelect = () => openFoodDialog(item, foods)) {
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
    card.addEventListener("click", onSelect);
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

const foodTypeImages = {
    filler: "/images/reference/AnyFillerIcon.png",
    meat: "/images/reference/meat_type.webp",
    dairy: "/images/food/types/dairy_type.webp",
    egg: "/images/food/types/egg_type.png",
    fish: "/images/food/types/fish_type.webp",
    fruit: "/images/food/types/fruit_type.webp",
    inedible: "/images/food/types/inedible_type.webp",
    monster: "/images/food/types/monster_type.webp",
    sweetener: "/images/food/types/sweetener_type.webp",
    veggie: "/images/food/types/veggie_type.webp"
};

function foodLabel(value) {
    return typeof value === "string" && value.trim() ? value.replace(/_/g, " ") : "unknown";
}

function foodElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
}

function foodStats(item, recipe = false) {
    const container = foodElement("div", `food-detail-stats${recipe ? " recipe-detail-stats" : ""}`);
    for (const [stat, icon] of [
        ["health", "health_icon.webp"], ["hunger", "hunger_icon.webp"],
        ["sanity", "sanity_icon.webp"], ["spoilTime", "spoil_icon.webp"]
    ]) {
        const value = stat === "spoilTime"
            ? (typeof item.spoilTime === "number" && Number.isFinite(item.spoilTime) ? item.spoilTime : null)
            : recipeStat(item, stat);
        const label = stat === "spoilTime" ? "Spoil time (days)" : formatLabel(stat);
        const statElement = foodElement("span", "food-detail-stat");
        statElement.setAttribute("aria-label", `${label}: ${value === null ? "not available" : value}`);
        if (!recipe) {
            const image = document.createElement("img");
            image.src = `/images/reference/${icon}`;
            image.alt = "";
            statElement.appendChild(image);
        }
        statElement.appendChild(foodElement("span", "", value === null ? "?" : String(value)));
        container.appendChild(statElement);
    }
    return container;
}

function foodSection(title) {
    const section = foodElement("section", "food-detail-section");
    section.appendChild(foodElement("h3", "", title));
    return section;
}

function addNamedImage(container, name, url) {
    if (!url) {
        container.appendChild(foodElement("span", "food-image-missing", `Missing ${name}`));
        return;
    }
    const image = document.createElement("img");
    image.alt = "";
    image.src = url;
    image.addEventListener("error", () => {
        image.replaceWith(foodElement("span", "food-image-missing", `Missing ${name}`));
    }, { once: true });
    container.appendChild(image);
}

function findFoodTarget(id, foods, catalog, currentItem) {
    if (typeof id !== "string" || !id.trim()) return null;
    const candidates = [...foods, ...catalog].filter(item => item._id !== undefined && item._id !== null);
    const exact = candidates.filter(item => String(item._id).toLowerCase() === id.toLowerCase());
    const key = value => String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
    const matches = exact.length ? exact : candidates.filter(item => key(item._id) === key(id));
    if (matches.length !== 1) return null;
    const target = matches[0];
    if (String(target._id) === String(currentItem?._id) && target.catalogCategory === currentItem?.catalogCategory) return null;
    return target;
}

function foodTargetElement(className, name, target, foods) {
    let element;
    if (target && (target.catalogCategory === "Ingredient" || target.catalogCategory === "Recipe")) {
        element = foodElement("button", className);
        element.type = "button";
        element.addEventListener("click", () => openFoodDialog(target, foods));
    } else if (target && detailPages[target.catalogCategory]) {
        element = foodElement("a", className);
        element.href = `${detailPages[target.catalogCategory]}?id=${encodeURIComponent(String(target._id))}`;
    } else {
        element = foodElement("div", className);
    }
    if (target) element.setAttribute("aria-label", `View ${name} details`);
    return element;
}

function foodSlot(entry, foods, restriction = false, currentItem = null, recipe = false) {
    const id = entry?.food_id || entry?.value || entry?.type;
    const name = foodLabel(id);
    const slot = foodElement("div", `food-detail-slot${restriction ? " is-restriction" : ""}`);
    const food = entry?.food_id && foods.find(item => String(item._id) === entry.food_id);
    const target = entry?.food_id && findFoodTarget(entry.food_id, foods, [], currentItem);
    let picture;
    if (entry?.food_id) {
        picture = foodTargetElement("food-slot-picture", name, target, foods);
        addFoodImage(picture, food || { name, image: `${entry.food_id}.webp`, type: "ingredient" });
        if (!food) {
            getRelatedCatalog().then(catalog => {
                const related = findFoodTarget(entry.food_id, foods, catalog, currentItem);
                if (!related) return;
                const link = foodTargetElement("food-slot-picture", name, related, foods);
                link.title = picture.title;
                if (recipe) link.setAttribute("aria-label", `View ${name} details, ${picture.title}`);
                link.append(...picture.childNodes);
                picture.replaceWith(link);
            }).catch(error => {
                console.error("Failed to load related catalog entries:", error);
                const message = foodElement("span", "food-slot-notes", "Unable to load related link.");
                message.setAttribute("role", "status");
                slot.appendChild(message);
            });
        }
    } else if (typeof id === "string" && id.trim()) {
        picture = foodElement("a", "food-slot-picture");
        picture.href = `/pages/Recipes/recipes.html?type=${encodeURIComponent(id || "")}`;
        picture.setAttribute("aria-label", `Find recipes using ${name}`);
        addNamedImage(picture, name, foodTypeImages[id]);
    } else {
        picture = foodElement("div", "food-slot-picture");
        addNamedImage(picture, name, null);
    }
    const label = foodElement("span", "food-slot-label", name);
    slot.append(picture, label);
    if (typeof entry?.quantity === "number") {
        const quantity = recipe
            ? `${restriction ? "\u2264" : ""}${entry.quantity}${!restriction && !entry.food_id ? "+" : ""}`
            : String(entry.quantity);
        slot.appendChild(foodElement("span", "food-slot-quantity", quantity));
    }
    const notes = [];
    if (entry?.xor === true) notes.push("alternative");
    if (entry?.cookedAllowed === true) notes.push("cooked allowed");
    if (notes.length) slot.appendChild(foodElement("span", "food-slot-notes", notes.join(", ")));
    if (recipe) {
        const quantity = typeof entry?.quantity === "number"
            ? `, ${restriction ? "maximum " : "minimum "}${entry.quantity}`
            : restriction ? ", not allowed" : "";
        picture.title = `${name}${quantity}${notes.length ? `, ${notes.join(", ")}` : ""}`;
        if (picture.getAttribute("aria-label")) {
            picture.setAttribute("aria-label", `${picture.getAttribute("aria-label")}${quantity}${notes.length ? `, ${notes.join(", ")}` : ""}`);
        }
    }
    return slot;
}

function recipeIngredientSlots(entries, foods, item) {
    const slots = foodElement("div", "food-detail-slots recipe-ingredient-slots");
    for (const entry of entries) {
        const repeat = (entry?.food_id || entry?.type) && Number.isSafeInteger(entry.quantity) &&
            entry.quantity > 1 && entry.quantity <= 100 ? entry.quantity : 1;
        for (let index = 0; index < repeat; index++) {
            const displayed = repeat > 1 ? { ...entry, quantity: 1 } : entry;
            const slot = foodSlot(displayed, foods, false, item, true);
            if ((entry?.food_id || entry?.type) && Number.isSafeInteger(entry.quantity) && entry.quantity > 100) {
                slot.appendChild(foodElement("span", "food-slot-notes", "Too many to show individually."));
            }
            slots.appendChild(slot);
        }
    }
    if (entries.length) {
        while (slots.childElementCount < 4) {
            slots.appendChild(foodSlot({ type: "filler" }, foods, false, item, true));
        }
    } else {
        slots.appendChild(foodElement("p", "food-detail-empty", "No ingredients listed."));
    }
    return slots;
}

function addRecipeBadges(detail, item) {
    const badges = foodElement("div", "recipe-detail-badges");
    if (item.warlyRecipe === true) {
        const badge = foodElement("div", "recipe-character-badge");
        badge.setAttribute("aria-label", "Warly exclusive recipe");
        badge.title = "Warly exclusive recipe";
        addNamedImage(badge, "Warly exclusive recipe", "/images/reference/warly_recipe_icon.png");
        badges.appendChild(badge);
    }
    const character = item.favoriteBy?.character_id;
    if (typeof character === "string" && /^[a-z0-9-]+$/i.test(character)) {
        const badge = foodElement("div", "recipe-character-badge recipe-character-favorite");
        const label = typeof item.favoriteBy.relevance === "string" && item.favoriteBy.relevance.trim()
            ? item.favoriteBy.relevance : `${foodLabel(character)}'s favorite dish`;
        badge.setAttribute("aria-label", label);
        badge.title = label;
        addNamedImage(badge, character, `/images/character/npc_${character.toLowerCase()}.png`);
        badge.appendChild(foodElement("span", "", "\u2665"));
        badges.appendChild(badge);
    }
    if (badges.childElementCount) detail.appendChild(badges);
}

let foodSourceImagesRequest;
let relatedCatalogRequest;

function getRelatedCatalog() {
    if (!relatedCatalogRequest) {
        relatedCatalogRequest = Promise.all(["Creature", "Item", "World", "Event"].map(async category =>
            (await getCategoryItems(category)).map(item => ({ ...item, catalogCategory: category }))
        )).then(groups => groups.flat()).catch(error => {
            relatedCatalogRequest = undefined;
            throw error;
        });
    }
    return relatedCatalogRequest;
}

function getFoodSourceImages() {
    if (!foodSourceImagesRequest) {
        foodSourceImagesRequest = fetch("/api/food-source-images").then(response => {
            if (!response.ok) throw new Error(`Source image request failed with status ${response.status}`);
            return response.json();
        }).catch(error => {
            foodSourceImagesRequest = undefined;
            throw error;
        });
    }
    return foodSourceImagesRequest;
}

function addFoodSources(section, item, foods) {
    const sources = Array.isArray(item.retrievalSources) ? item.retrievalSources : [];
    if (!sources.length) {
        section.appendChild(foodElement("p", "food-detail-empty", "No sources listed."));
        return;
    }
    const status = foodElement("p", "food-detail-empty", "Loading sources...");
    status.setAttribute("role", "status");
    section.appendChild(status);
    Promise.allSettled([getFoodSourceImages(), getRelatedCatalog()]).then(([imageResult, catalogResult]) => {
        const images = imageResult.status === "fulfilled" ? imageResult.value : {};
        const catalog = catalogResult.status === "fulfilled" ? catalogResult.value : [];
        const errors = [];
        if (imageResult.status === "rejected") {
            console.error("Failed to load source images:", imageResult.reason);
            errors.push("source images");
        }
        if (catalogResult.status === "rejected") {
            console.error("Failed to load related catalog entries:", catalogResult.reason);
            errors.push("related links");
        }
        if (errors.length) {
            status.textContent = `Unable to load ${errors.join(" and ")}.`;
        } else {
            status.remove();
        }
        const groups = new Map();
        for (const source of sources) {
            const name = foodLabel(source?.source_id);
            const key = String(source?.source_id || "").toLowerCase().replace(/[^a-z0-9]/g, "");
            const image = images[key];
            const group = image?.group || "Other sources";
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push({ name, image, id: source?.source_id, relevance: source?.relevance });
        }
        for (const group of ["Creatures", "Plants", "Biomes / Events", "Other sources"]) {
            if (!groups.has(group)) continue;
            section.appendChild(foodElement("h4", "", group));
            const slots = foodElement("div", "food-detail-slots");
            for (const source of groups.get(group)) {
                const slot = foodElement("div", "food-detail-slot");
                const target = findFoodTarget(source.id, foods, catalog, item);
                const picture = foodTargetElement("food-slot-picture", source.name, target, foods);
                addNamedImage(picture, source.name, source.image?.url);
                slot.append(picture, foodElement("span", "food-slot-label", source.name));
                if (typeof source.relevance === "string" && source.relevance.trim()) {
                    slot.appendChild(foodElement("span", "food-slot-notes", source.relevance));
                }
                slots.appendChild(slot);
            }
            section.appendChild(slots);
        }
    });
}

function preparationTool(id, url, relevance, target, foods) {
    const wrapper = foodElement("span", "food-preparation-tool-wrap");
    const tool = foodTargetElement("food-preparation-tool", foodLabel(id), target, foods);
    if (!target) tool.tabIndex = 0;
    tool.setAttribute("aria-label", `${foodLabel(id)}: ${relevance}`);
    addNamedImage(tool, "preparation tool", url);
    wrapper.append(tool, foodElement("span", "food-preparation-description", relevance));
    return wrapper;
}

function addFoodPreparation(section, item, foods) {
    const preparations = foods.flatMap(food => (Array.isArray(food.retrievalSources) ? food.retrievalSources : [])
        .filter(source => source?.source_id === item._id &&
            typeof source.relevance === "string" && /\b(cook|cooked|dry|dried)\b/i.test(source.relevance))
        .map(source => ({ food, relevance: source.relevance })));
    if (!preparations.length) {
        section.appendChild(foodElement("p", "food-detail-empty", "No preparation listed."));
        return;
    }
    for (const preparation of preparations) {
        const row = foodElement("div", "food-preparation");
        const before = foodElement("div", "food-slot-picture");
        const target = findFoodTarget(String(preparation.food._id), foods, [], item);
        const after = foodTargetElement("food-slot-picture", preparation.food.name || "prepared food", target, foods);
        addFoodImage(before, item);
        addFoodImage(after, preparation.food);
        const toolId = /\bcampfire\b/i.test(preparation.relevance) ? "campfire" :
            /\bdrying rack\b/i.test(preparation.relevance) ? "drying_rack" : null;
        const toolUrl = toolId ? `/images/items/structures/${toolId}.${toolId === "campfire" ? "png" : "webp"}` : null;
        const tool = preparationTool(toolId, toolUrl, preparation.relevance, null, foods);
        row.append(before, foodElement("span", "food-preparation-arrow"), tool,
            foodElement("span", "food-preparation-arrow"), after);
        section.appendChild(row);
        if (toolId) {
            getRelatedCatalog().then(catalog => {
                const toolTarget = findFoodTarget(toolId, foods, catalog, item);
                if (toolTarget) tool.replaceWith(preparationTool(toolId, toolUrl, preparation.relevance, toolTarget, foods));
            }).catch(error => {
                console.error("Failed to load preparation links:", error);
                const message = foodElement("p", "food-detail-empty", "Unable to load preparation links.");
                message.setAttribute("role", "status");
                section.appendChild(message);
            });
        }
    }
}

function openFoodDialog(item, foods = []) {
    const dialog = document.querySelector("[data-food-dialog]");
    const detail = dialog.querySelector("[data-food-detail]");
    detail.replaceChildren();

    const isIngredient = item.catalogCategory === "Ingredient" || item.type === "ingredient";
    detail.className = isIngredient ? "food-detail ingredient-detail" : "food-detail recipe-detail";
    const hero = foodElement("div", "food-detail-hero");
    const image = foodElement("div", "food-dialog-image");
    addFoodImage(image, item);
    const title = foodElement("h2", "food-detail-title", typeof item.name === "string" ? item.name : "Untitled");
    title.id = "food-dialog-title";
    const heading = foodElement("div", "food-detail-heading");
    heading.appendChild(title);
    if (item.catalogCategory === "Recipe" || item.catalogCategory === "Ingredient") {
        const favorite = document.createElement("div");
        favorite.className = "favorite-control food-detail-favorite";
        detail.appendChild(favorite);
        setupFavorite(favorite, item.catalogCategory, String(item._id), title.textContent);
    }
    if (typeof item.description === "string" && item.description.trim()) {
        heading.appendChild(foodElement("p", "food-detail-description", item.description));
    }
    hero.append(image, heading, foodStats(item, !isIngredient));
    detail.appendChild(hero);

    if (isIngredient) {
        const values = foodSection("Food value");
        const slots = foodElement("div", "food-detail-slots");
        for (const value of Array.isArray(item.foodValues) ? item.foodValues : []) {
            if (typeof value?.value === "string" && value.value.trim().toLowerCase() === "filler") continue;
            slots.appendChild(foodSlot(value, foods, false, item));
        }
        if (!slots.childElementCount) slots.appendChild(foodElement("p", "food-detail-empty", "No food values listed."));
        values.appendChild(slots);
        detail.appendChild(values);
        const sources = foodSection("Sources");
        detail.appendChild(sources);
        addFoodSources(sources, item, foods);
        const preparation = foodSection("Preparation");
        addFoodPreparation(preparation, item, foods);
        detail.appendChild(preparation);
    } else {
        const ingredients = foodSection("Ingredients");
        ingredients.appendChild(recipeIngredientSlots(Array.isArray(item.ingredients) ? item.ingredients : [], foods, item));
        detail.appendChild(ingredients);
        const restrictions = foodSection("Restrictions");
        const slots = foodElement("div", "food-detail-slots recipe-restriction-slots");
        for (const entry of Array.isArray(item.restrictions) ? item.restrictions : []) {
            slots.appendChild(foodSlot(entry, foods, true, item, true));
        }
        if (!slots.childElementCount) slots.appendChild(foodElement("p", "food-detail-empty", "No restrictions listed."));
        restrictions.appendChild(slots);
        detail.appendChild(restrictions);
        addRecipeBadges(detail, item);
    }

    const more = foodElement("details", "food-detail-more");
    more.appendChild(foodElement("summary", "", "More details"));
    const fields = document.createElement("dl");
    fields.className = "record-details";
    for (const [key, value] of Object.entries(item)) {
        if (["_id", "name", "image", "catalogCategory", "stats", "health", "hunger", "sanity",
            "spoilTime", "description"].includes(key)) continue;
        if (isIngredient && ["foodValues", "retrievalSources"].includes(key)) continue;
        if (!isIngredient && ["ingredients", "restrictions"].includes(key)) continue;
        const term = document.createElement("dt");
        term.textContent = formatLabel(key);
        const description = document.createElement("dd");
        description.append(renderValue(value));
        fields.append(term, description);
    }
    more.appendChild(fields);
    detail.appendChild(more);
    if (!dialog.open) dialog.showModal();
    else dialog.querySelector("[data-food-close]").focus();
    dialog.scrollTop = 0;
}
