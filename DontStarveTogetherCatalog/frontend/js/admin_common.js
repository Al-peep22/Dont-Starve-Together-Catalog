const adminStatus = document.querySelector("[data-admin-status]");
const detailPages = {
    Boss: "/pages/Bosses/individual_boss.html",
    Character: "/pages/Characters/individual_character.html",
    Creature: "/pages/Creatures/individual_creatures.html",
    Item: "/pages/Items/individual_item.html",
    Recipe: "/pages/Recipes/individual_recipe.html",
    World: "/pages/World/individual_world.html",
    Event: "/pages/World/individual_event.html"
};

async function adminRequest(url, method = "GET", data) {
    const options = { method, headers: { "X-Requested-With": "XMLHttpRequest" } };
    if (data !== undefined) {
        options.headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(data);
    }
    const response = await fetch(url, options);
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(result.error || "Request failed.");
    }
    return result;
}

function makeButton(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", async () => {
        button.disabled = true;
        try {
            await onClick(button);
        } catch (error) {
            console.error("Admin action failed:", error);
            adminStatus.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });
    return button;
}

function entryLink(comment) {
    const page = detailPages[comment.category];
    if (!page) {
        return document.createTextNode(`${comment.entryName} (${comment.category})`);
    }
    const link = document.createElement("a");
    link.href = `${page}?id=${encodeURIComponent(comment.entryId)}`;
    link.textContent = `${comment.entryName} (${comment.category})`;
    return link;
}

function userLabel(username, flags, restricted) {
    const label = document.createElement("span");
    label.className = "admin-user";
    const name = document.createElement("strong");
    name.textContent = username;
    const counter = document.createElement("span");
    counter.className = "flag-counter";
    counter.textContent = `\u2691 ${flags}`;
    counter.title = `${flags} flag${flags === 1 ? "" : "s"}`;
    label.append(name, " ", counter);
    if (restricted) {
        const badge = document.createElement("span");
        badge.className = "review-badge";
        badge.textContent = "Under review";
        label.append(" ", badge);
    }
    return label;
}
