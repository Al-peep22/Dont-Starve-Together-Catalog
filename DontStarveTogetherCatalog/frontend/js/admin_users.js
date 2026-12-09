const userList = document.querySelector("[data-user-list]");
const userFilters = document.querySelector("[data-user-filters]");
let searchTimer;
let loadVersion = 0;

function accessLevel(user) {
    return user.isAdmin ? "Admin" : user.restricted ? "User (under review)" : "User";
}

async function loadUsers() {
    const version = ++loadVersion;
    const params = new URLSearchParams(new FormData(userFilters));
    adminStatus.textContent = "Loading users...";
    try {
        const users = await adminRequest(`/api/admin/users?${params}`);
        if (version !== loadVersion) {
            return;
        }
        adminStatus.textContent = users.length ? "" : "No users match.";
        userList.replaceChildren(...users.map(renderUser));
    } catch (error) {
        console.error("Failed to load users:", error);
        adminStatus.textContent = error.message;
    }
}

function renderUser(user) {
    const card = document.createElement("li");
    card.className = "admin-card";
    const summary = document.createElement("p");
    summary.append(userLabel(user.username, user.flags, user.restricted), ` \u2014 ${user.email} \u2014 ${accessLevel(user)}`);
    const comments = document.createElement("ul");
    comments.hidden = true;
    const actions = document.createElement("div");
    actions.className = "admin-actions";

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

    if (!user.isAdmin) {
        actions.append(makeButton(user.restricted ? "Remove restriction" : "Restrict user", async () => {
            await adminRequest(`/api/admin/users/${user.id}/restriction`, "PUT", { restricted: !user.restricted });
            await loadUsers();
        }));
    }
    card.append(summary, actions, comments);
    return card;
}

userFilters.addEventListener("submit", event => event.preventDefault());
userFilters.elements.search.addEventListener("input", () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadUsers, 250);
});
userFilters.elements.level.addEventListener("change", loadUsers);
loadUsers();
