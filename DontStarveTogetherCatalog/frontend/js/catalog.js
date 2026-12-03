// Keep these detail URLs in sync with the server's favorite links.
const detailPages = {
    Boss: "/pages/Bosses/individual_boss.html",
    Character: "/pages/Characters/individual_character.html",
    Creature: "/pages/Creatures/individual_creatures.html",
    Item: "/pages/Items/individual_item.html",
    Recipe: "/pages/Recipes/individual_recipe.html",
    Ingredient: "/pages/Recipes/recipes.html",
    World: "/pages/World/individual_world.html",
    Event: "/pages/World/individual_event.html"
};

const groupPages = {
    Boss: "/pages/Bosses/bosses.html",
    Character: "/pages/Characters/characters.html",
    Creature: "/pages/Creatures/creatures.html",
    Item: "/pages/Items/items.html",
    Recipe: "/pages/Recipes/recipes.html"
};

const characterFrames = new Set([
    "maxwell", "walter", "wanda", "warly", "webber", "wendy", "wes",
    "wickerbottom", "wigfrid", "willow", "wilson", "winona", "wolfgang",
    "woodie", "wormwood", "wortox", "wurt", "wx-78"
]);

function showMessage(container, message) {
    container.replaceChildren();
    const text = document.createElement("p");
    text.textContent = message;
    container.appendChild(text);
}

function addImage(container, item, decorative = false) {
    if (typeof item.image !== "string" || !item.image) {
        return;
    }

    const imagePath = item.image.replace(/\\/g, "/");
    const isRemoteImage = imagePath.startsWith("http://") || imagePath.startsWith("https://");
    const isServedImage = imagePath.startsWith("/") ||
        imagePath.startsWith("images/") ||
        imagePath.startsWith("uploads/");
    if (!isRemoteImage && !isServedImage) {
        return;
    }

    const encodedPath = imagePath.split("/").map(encodeURIComponent).join("/");
    const image = document.createElement("img");
    image.alt = decorative ? "" : item.name || "Catalog entry";
    image.src = isRemoteImage || imagePath.startsWith("/") ? imagePath : `/${encodedPath}`;
    image.addEventListener("error", () => image.remove(), { once: true });
    container.appendChild(image);
}

async function getCategoryItems(category) {
    const response = await fetch(`/api/forms?category=${encodeURIComponent(category)}`);
    if (!response.ok) {
        throw new Error(`Catalog request failed with status ${response.status}`);
    }
    return response.json();
}

function renderList(page, items, emptyMessage = "No entries in this group yet.") {
    const list = page.querySelector("[data-record-list]");
    const showCharacterFrames = "characterFrames" in page.dataset;
    list.replaceChildren();

    for (const item of items) {
        if ("recipeFilters" in page.dataset) {
            if (item._id !== undefined && item._id !== null) {
                list.appendChild(createFoodCard(item, page.foodItems));
            }
            continue;
        }
        const detailPage = detailPages[item.catalogCategory];
        if (!detailPage || item._id === undefined || item._id === null) {
            continue;
        }

        const card = document.createElement("a");
        card.className = "record-card";
        card.href = `${detailPage}?id=${encodeURIComponent(String(item._id))}`;
        const characterName = typeof item.name === "string" ? item.name.trim().toLowerCase() : "";
        const image = showCharacterFrames && characterFrames.has(characterName)
            ? `/images/character/frame_${characterName}.png`
            : item.image;
        addImage(card, { ...item, image }, showCharacterFrames);

        const title = document.createElement("h2");
        title.textContent = typeof item.name === "string" ? item.name : "Untitled";
        card.appendChild(title);

        if (!showCharacterFrames && typeof item.description === "string" && item.description) {
            const description = document.createElement("p");
            description.textContent = item.description;
            card.appendChild(description);
        }

        list.appendChild(card);
    }

    if (!list.childElementCount) {
        showMessage(list, emptyMessage);
    }
}

async function loadListPage(page) {
    const list = page.querySelector("[data-record-list]");
    const categories = page.dataset.categories.split(",").map(category => category.trim());

    try {
        const groups = await Promise.all(categories.map(async category => ({
            category,
            items: await getCategoryItems(category)
        })));
        const items = groups.flatMap(group => group.items.map(item => ({
            ...item,
            catalogCategory: group.category
        })));

        if (items.length === 0) {
            showMessage(list, "No entries in this group yet.");
            return;
        }

        if ("recipeFilters" in page.dataset) {
            page.foodItems = items;
            setupFoodDialog();
            const params = new URLSearchParams(window.location.search);
            const updateFridge = setupRecipeFilters(page, items, results => renderList(page, results, "No recipes or ingredients match your filters."), params.get("type"));
            setupFridge(page, items, updateFridge);
            if (params.get("food") === "Ingredient" && params.has("id")) {
                const item = items.find(food => food.catalogCategory === "Ingredient" && String(food._id) === params.get("id"));
                if (item) {
                    openFoodDialog(item, items);
                } else {
                    page.querySelector("[data-recipe-count]").textContent = "The selected ingredient could not be found.";
                }
            }
        } else {
            items.sort((left, right) => String(left.name || "").localeCompare(String(right.name || "")));
            renderList(page, items);
        }
    } catch (error) {
        console.error("Failed to load group:", error);
        showMessage(list, "Unable to load this group right now.");
    }
}

function formatLabel(key) {
    return key.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/_/g, " ")
        .replace(/^./, character => character.toUpperCase());
}

function renderValue(value) {
    if (value == null || (typeof value === "string" && !value.trim())) {
        return document.createTextNode("N/A");
    }

    if (Array.isArray(value)) {
        if (value.length === 0) {
            return document.createTextNode("N/A");
        }
        const list = document.createElement("ul");
        list.className = "record-value-list";
        for (const entry of value) {
            const listItem = document.createElement("li");
            if (entry && typeof entry === "object" && !Array.isArray(entry) && "relevance" in entry) {
                // Relationship arrays use an identifier plus a human-readable relevance.
                const identifiers = Object.entries(entry).filter(([key]) => /(^_id$|_id$|Id$)/.test(key));
                const names = identifiers.map(([, id]) =>
                    id == null || String(id).trim() === "" ? "N/A" : String(id)
                );
                if (names.length) {
                    listItem.append(document.createTextNode(`${names.join(", ")}: `));
                }
                listItem.append(renderValue(entry.relevance));
                const otherFields = Object.fromEntries(Object.entries(entry).filter(([key]) =>
                    key !== "relevance" && !identifiers.some(([idKey]) => idKey === key)
                ));
                if (Object.keys(otherFields).length) {
                    listItem.append(renderValue(otherFields));
                }
            } else {
                listItem.append(renderValue(entry));
            }
            list.append(listItem);
        }
        return list;
    }

    if (typeof value === "object") {
        const entries = Object.entries(value);
        if (!entries.length) {
            return document.createTextNode("N/A");
        }
        const fields = document.createElement("dl");
        fields.className = "nested-record-details";
        for (const [key, nestedValue] of entries) {
            const term = document.createElement("dt");
            term.textContent = formatLabel(key);
            const description = document.createElement("dd");
            description.append(renderValue(nestedValue));
            fields.append(term, description);
        }
        return fields;
    }

    return document.createTextNode(String(value));
}

function updatePageTitle(title) {
    const headerMount = document.querySelector("[data-site-header]");
    if (headerMount) {
        headerMount.dataset.pageTitle = title;
        const headerTitle = headerMount.querySelector("[data-page-title]");
        if (headerTitle) {
            headerTitle.textContent = title;
        }
    }
    document.title = `${title} | Don't Starve Together Catalog`;
}

function addAdminEditor(detail, category, item) {
    const section = document.createElement("section");
    section.className = "catalog-admin";
    const heading = document.createElement("h2");
    heading.textContent = "Edit catalog entry";
    section.appendChild(heading);

    const status = document.createElement("p");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    section.appendChild(status);

    const form = document.createElement("form");
    form.className = "catalog-admin-form";
    const nameLabel = document.createElement("label");
    nameLabel.textContent = "Name";
    const nameInput = document.createElement("input");
    nameInput.name = "name";
    nameInput.required = true;
    nameInput.maxLength = 120;
    nameInput.value = typeof item.name === "string" ? item.name : "";
    nameLabel.appendChild(nameInput);
    form.appendChild(nameLabel);

    for (const [key, value] of Object.entries(item)) {
        if (["_id", "name", "category", "catalogCategory", "createdAt"].includes(key)) {
            continue;
        }

        const label = document.createElement("label");
        label.textContent = formatLabel(key);
        const type = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
        const control = type === "array" || type === "object" || type === "null" ||
            (type === "string" && (value.length > 120 || value.includes("\n")))
            ? document.createElement("textarea")
            : document.createElement("input");
        if (type === "boolean") {
            control.type = "checkbox";
            control.checked = value;
        } else if (type === "number") {
            control.type = "number";
            control.step = "any";
            control.value = String(value);
        } else if (control.tagName === "TEXTAREA") {
            control.value = type === "string" ? value : JSON.stringify(value, null, 2);
        } else {
            control.type = "text";
            control.value = String(value);
        }
        control.dataset.fieldName = key;
        control.dataset.valueType = type;
        label.appendChild(control);
        form.appendChild(label);
    }

    const saveButton = document.createElement("button");
    saveButton.type = "submit";
    saveButton.textContent = "Save changes";
    form.appendChild(saveButton);
    section.appendChild(form);

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.textContent = "Delete entry";
    section.appendChild(deleteButton);
    detail.appendChild(section);

    form.addEventListener("submit", async event => {
        event.preventDefault();
        saveButton.disabled = true;
        status.textContent = "";
        try {
            const fields = {};
            for (const control of form.querySelectorAll("[data-field-name]")) {
                const type = control.dataset.valueType;
                let value;
                if (type === "boolean") {
                    value = control.checked;
                } else if (type === "number") {
                    value = Number(control.value);
                    if (!Number.isFinite(value)) {
                        throw new Error(`${formatLabel(control.dataset.fieldName)} must be a number.`);
                    }
                } else if (type === "object" || type === "array" || type === "null") {
                    try {
                        value = JSON.parse(control.value);
                    } catch {
                        throw new Error(`${formatLabel(control.dataset.fieldName)} must contain valid JSON.`);
                    }
                } else {
                    value = control.value;
                }
                fields[control.dataset.fieldName] = value;
            }

            const response = await fetch(`/api/forms/${encodeURIComponent(category)}/${encodeURIComponent(String(item._id))}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
                body: JSON.stringify({ name: nameInput.value, fields })
            });
            if (!response.ok) {
                const result = await response.json();
                throw new Error(result.error || "Failed to update catalog entry.");
            }
            status.textContent = "Changes saved.";
            window.location.reload();
        } catch (error) {
            console.error("Failed to update catalog entry:", error);
            status.textContent = error.message;
        } finally {
            saveButton.disabled = false;
        }
    });

    deleteButton.addEventListener("click", async () => {
        if (!window.confirm(`Delete "${item.name || "this entry"}" from the catalog?`)) {
            return;
        }
        deleteButton.disabled = true;
        status.textContent = "";
        try {
            const response = await fetch(`/api/forms/${encodeURIComponent(category)}/${encodeURIComponent(String(item._id))}`, {
                method: "DELETE",
                headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
                body: "{}"
            });
            if (!response.ok) {
                const result = await response.json();
                throw new Error(result.error || "Failed to delete catalog entry.");
            }
            detail.replaceChildren();
            const message = document.createElement("p");
            message.textContent = "Catalog entry deleted.";
            const backLink = document.createElement("a");
            backLink.href = groupPages[category] || "/";
            backLink.textContent = "Return to the catalog";
            detail.append(message, backLink);
        } catch (error) {
            console.error("Failed to delete catalog entry:", error);
            status.textContent = error.message;
            deleteButton.disabled = false;
        }
    });
}

async function loadDetailPage(page) {
    const detail = page.querySelector("[data-record-detail]");
    const category = page.dataset.category;
    const id = new URLSearchParams(window.location.search).get("id");

    if (!id) {
        showMessage(detail, "Choose an entry from its group page to view its details.");
        return;
    }

    try {
        const items = await getCategoryItems(category);
        const item = items.find(entry => String(entry._id) === id);
        if (!item) {
            showMessage(detail, "This entry could not be found.");
            return;
        }

        detail.replaceChildren();
        addImage(detail, item);

        const fields = document.createElement("dl");
        fields.className = "record-details";
        for (const [key, value] of Object.entries(item)) {
            if (
                key === "_id" ||
                key === "name" ||
                key === "catalogCategory"
            ) {
                continue;
            }

            const term = document.createElement("dt");
            term.textContent = formatLabel(key);
            const description = document.createElement("dd");
            description.append(renderValue(value));
            fields.append(term, description);
        }

        const title = page.querySelector("[data-record-title]");
        title.textContent = typeof item.name === "string" ? item.name : "Untitled";
        updatePageTitle(title.textContent);
        detail.appendChild(fields);
        const titleRow = document.createElement("div");
        titleRow.className = "title-with-favorite";
        const favorite = document.createElement("div");
        favorite.className = "favorite-control";
        title.before(titleRow);
        titleRow.append(title, favorite);
        setupFavorite(favorite, category, String(item._id), title.textContent);

        try {
            const authResponse = await fetch("/api/auth/me");
            if (!authResponse.ok) {
                throw new Error("Unable to check catalog permissions.");
            }
            const { user } = await authResponse.json();
            if (user && user.isAdmin && groupPages[category]) {
                addAdminEditor(detail, category, item);
            }
        } catch (error) {
            console.error("Failed to check catalog permissions:", error);
        }
    } catch (error) {
        console.error("Failed to load entry:", error);
        showMessage(detail, "Unable to load this entry right now.");
    }
}

const catalogPage = document.querySelector("[data-catalog-page]");
if (catalogPage?.dataset.catalogPage === "list") {
    loadListPage(catalogPage);
} else if (catalogPage?.dataset.catalogPage === "detail") {
    loadDetailPage(catalogPage);
}
