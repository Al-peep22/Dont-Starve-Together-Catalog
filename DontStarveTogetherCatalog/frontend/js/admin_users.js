const userList = document.querySelector("[data-user-list]");
const userFilters = document.querySelector("[data-user-filters]");
const previousPage = document.querySelector("[data-users-previous]");
const nextPage = document.querySelector("[data-users-next]");
const pageLabel = document.querySelector("[data-users-page]");
let searchTimer;
let loadVersion = 0;
let page = 1;

function accessLevel(user) {
    return user.isAdmin ? "Admin" : user.restricted ? "User (under review)" : "User";
}

async function loadUsers() {
    const version = ++loadVersion;
    const params = new URLSearchParams(new FormData(userFilters));
    params.set("page", String(page));
    adminStatus.textContent = "Loading users...";
    previousPage.disabled = true;
    nextPage.disabled = true;
    try {
        const { users, hasMore } = await adminRequest(`/api/admin/users?${params}`);
        if (version !== loadVersion) {
            return;
        }
        adminStatus.textContent = users.length ? "" : "No users match.";
        userList.replaceChildren(...users.map(renderUser));
        pageLabel.textContent = `Page ${page}`;
        previousPage.disabled = page === 1;
        nextPage.disabled = !hasMore;
    } catch (error) {
        if (version !== loadVersion) {
            return;
        }
        console.error("Failed to load users:", error);
        adminStatus.textContent = error.message;
        previousPage.disabled = page === 1;
    }
}

function renderUser(user) {
    const card = document.createElement("li");
    card.className = "admin-card";
    const summary = document.createElement("p");
    summary.append(userLabel(user.username, user.flags, user.restricted), ` \u2014 ${user.email} \u2014 ${accessLevel(user)}${user.isCurrentUser ? " (you)" : ""}`);
    const comments = document.createElement("ul");
    comments.hidden = true;
    const profile = document.createElement("div");
    profile.hidden = true;
    const actions = document.createElement("div");
    actions.className = "admin-actions";

    actions.append(makeButton("View profile", async button => {
        if (profile.hidden && !profile.childElementCount) {
            const details = await adminRequest(`/api/admin/users/${user.id}`);
            const info = document.createElement("p");
            const joined = details.createdAt ? new Date(details.createdAt).toLocaleDateString() : "Unknown";
            info.textContent = `Username: ${details.username} | Email: ${details.email} | ${accessLevel(details)} | Flags: ${details.flags} | Joined: ${joined}`;
            const heading = document.createElement("p");
            heading.textContent = "Favorites";
            const favorites = document.createElement("ul");
            if (!details.favorites.length) {
                const empty = document.createElement("li");
                empty.textContent = "No favorites.";
                favorites.append(empty);
            }
            for (const favorite of details.favorites) {
                const item = document.createElement("li");
                const url = new URL(favorite.url, window.location.origin);
                if (url.origin === window.location.origin) {
                    const link = document.createElement("a");
                    link.href = url.href;
                    link.textContent = `${favorite.name} (${favorite.category})`;
                    item.append(link);
                } else {
                    item.textContent = `${favorite.name} (${favorite.category})`;
                }
                favorites.append(item);
            }
            profile.append(info, heading, favorites);
        }
        profile.hidden = !profile.hidden;
        button.textContent = profile.hidden ? "View profile" : "Hide profile";
    }));

    actions.append(makeButton("View comments", async button => {
        if (comments.hidden && !comments.childElementCount) {
            const items = await adminRequest(`/api/admin/users/${user.id}/comments`);
            if (!items.length) {
                const empty = document.createElement("li");
                empty.textContent = "This user has not left any comments.";
                comments.append(empty);
            }
            for (const comment of items) {
                const item = document.createElement("li");
                item.append(entryLink(comment), `: "${comment.text}" [${comment.status}]`);
                comments.append(item);
            }
        }
        comments.hidden = !comments.hidden;
        button.textContent = comments.hidden ? "View comments" : "Hide comments";
    }));

    if (user.flags > 0 && !user.isCurrentUser) {
        actions.append(makeButton("Clear all flags", async () => {
            if (!window.confirm(`Clear all flags for ${user.username}? This does not remove any restriction.`)) return;
            await adminRequest(`/api/admin/users/${user.id}/flags`, "PUT", {});
            await loadUsers();
        }));
    }
    if (!user.isAdmin) {
        actions.append(makeButton(user.restricted ? "Remove restriction" : "Restrict user", async () => {
            await adminRequest(`/api/admin/users/${user.id}/restriction`, "PUT", { restricted: !user.restricted });
            await loadUsers();
        }));
    }
    if (!user.isCurrentUser) {
        const label = user.isAdmin ? "Remove admin" : "Grant admin";
        actions.append(makeButton(label, async () => {
            if (!window.confirm(`${label} access for ${user.username}?`)) return;
            await adminRequest(`/api/admin/users/${user.id}/admin`, "PUT", { isAdmin: !user.isAdmin });
            await loadUsers();
        }));
    }
    card.append(summary, actions, profile, comments);
    return card;
}

userFilters.addEventListener("submit", event => event.preventDefault());
userFilters.elements.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    page = 1;
    ++loadVersion;
    previousPage.disabled = true;
    nextPage.disabled = true;
    searchTimer = setTimeout(loadUsers, 250);
});
userFilters.elements.level.addEventListener("change", () => {
    clearTimeout(searchTimer);
    page = 1;
    loadUsers();
});
previousPage.addEventListener("click", () => {
    if (page > 1) {
        page--;
        loadUsers();
    }
});
nextPage.addEventListener("click", () => {
    page++;
    loadUsers();
});
loadUsers();
