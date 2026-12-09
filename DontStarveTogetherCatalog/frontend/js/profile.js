const profileStatus = document.querySelector("[data-profile-status]");
const accountForms = document.querySelector("[data-account-forms]");
const profile = document.querySelector("[data-profile]");
const profileAdmin = document.querySelector("[data-profile-admin]");
const profileAdminLinks = document.querySelector("[data-profile-admin-links]");
const favoritesList = document.querySelector("[data-favorites-list]");
let profileRequestVersion = 0;
const accountPanels = document.querySelectorAll("[data-account-panel]");
let recoveryToken = null;

function showAccountPanel(name) {
    for (const panel of accountPanels) {
        panel.hidden = panel.dataset.accountPanel !== name;
    }
    profileStatus.textContent = "";
}

function openRecoveryLink() {
    const token = new URLSearchParams((window.location.hash || "").replace(/^#/, "")).get("recover");
    if (!token) return;
    recoveryToken = token;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    profileRequestVersion++;
    accountForms.hidden = false;
    profile.hidden = true;
    showAccountPanel("reset");
}

window.addEventListener("hashchange", openRecoveryLink);

for (const details of document.querySelectorAll("[data-admin-code-toggle]")) {
    details.addEventListener("toggle", () => {
        const input = details.querySelector("input");
        input.disabled = !details.open;
        if (!details.open) input.value = "";
    });
}

for (const link of document.querySelectorAll("[data-show-account]")) {
    link.addEventListener("click", event => {
        event.preventDefault();
        if (recoveryToken) {
            recoveryToken = null;
            openRecoveryLink();
            if (!recoveryToken) showProfile();
        }
        showAccountPanel(link.dataset.showAccount);
    });
}

function showFavoriteImage(container, item) {
    container.replaceChildren();
    if (item.catalogCategory === "Recipe" || item.catalogCategory === "Ingredient") {
        addFoodImage(container, item);
        return;
    }

    const placeholder = document.createElement("span");
    placeholder.textContent = "Image unavailable";
    container.append(placeholder);
    addImage(container, item, true);
    const image = container.querySelector("img");
    if (image) {
        placeholder.hidden = true;
        image.addEventListener("error", () => { placeholder.hidden = false; }, { once: true });
    }
}

async function loadFavoriteImages(cards, requestVersion) {
    const categories = [...new Set(cards.map(({ favorite }) => favorite.category).filter(category => category !== "Lore"))];
    const requests = categories.map(async category => ({
        category,
        items: await getCategoryItems(category)
    }));
    const loreCards = cards.filter(({ favorite }) => favorite.category === "Lore" && favorite.id !== "0");
    const loreRequests = loreCards.map(async ({ favorite }) => {
        const response = await fetch(`/api/lore/${encodeURIComponent(favorite.id)}`);
        if (!response.ok) throw new Error(`Lore request failed with status ${response.status}`);
        return response.json();
    });
    const results = await Promise.allSettled([...requests, ...loreRequests]);
    if (requestVersion !== profileRequestVersion) return;

    let failed = false;
    results.forEach((result, index) => {
        if (result.status === "rejected") {
            console.error("Failed to load favorite images:", result.reason);
            failed = true;
            return;
        }
        if (index < categories.length) {
            const { category, items } = result.value;
            for (const { favorite, image } of cards) {
                if (favorite.category !== category) continue;
                const item = items.find(entry => String(entry._id) === favorite.id);
                if (item) showFavoriteImage(image, { ...item, catalogCategory: category });
            }
        } else {
            const { image } = loreCards[index - categories.length];
            for (const media of result.value.page?.media || []) {
                if (media?.type !== "image" || typeof media.url !== "string") continue;
                try {
                    const url = new URL(media.url, window.location.origin);
                    if (url.origin === window.location.origin || url.protocol === "https:") {
                        showFavoriteImage(image, { image: url.href });
                        break;
                    }
                    console.error("Lore media must use HTTPS or a same-origin URL.");
                } catch (error) {
                    console.error("Invalid lore media URL:", error);
                }
            }
        }
    });
    if (failed) {
        profileStatus.textContent = [profileStatus.textContent, "Some favorite images could not be loaded."]
            .filter(Boolean).join(" ");
    }
}

async function accountRequest(url, method, data) {
    const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
        body: JSON.stringify(data)
    });
    if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "Account request failed.");
    }
    return response.status === 204 ? null : response.json();
}

async function showProfile() {
    const requestVersion = ++profileRequestVersion;
    profileStatus.textContent = "Loading profile...";
    try {
        const response = await fetch("/api/auth/me");
        if (!response.ok) {
            throw new Error("Unable to load your profile.");
        }
        const { user } = await response.json();
        if (requestVersion !== profileRequestVersion) return;
        accountForms.hidden = Boolean(user) && !recoveryToken;
        profile.hidden = !user || Boolean(recoveryToken);
        if (recoveryToken) {
            showAccountPanel("reset");
            return;
        }
        if (!user) {
            profileStatus.textContent = "";
            return;
        }
        document.querySelector("[data-profile-name]").textContent = `Welcome, ${user.username}`;
        profileAdmin.textContent = user.isAdmin
            ? "Account type: Catalog administrator"
            : "Account type: Standard user";
        profileAdminLinks.hidden = !user.isAdmin;
        const favoritesResponse = await fetch("/api/favorites");
        if (!favoritesResponse.ok) {
            throw new Error("Unable to load your favorites.");
        }
        const favorites = await favoritesResponse.json();
        if (requestVersion !== profileRequestVersion) return;
        favoritesList.replaceChildren();
        const cards = [];
        for (const favorite of favorites) {
            const item = document.createElement("li");
            const link = document.createElement("a");
            let url;
            try {
                url = new URL(favorite.url, window.location.origin);
            } catch (error) {
                console.error("Invalid favorite URL:", favorite.url, error);
                continue;
            }
            if (url.origin !== window.location.origin) {
                console.error("Invalid favorite URL:", favorite.url);
                continue;
            }
            link.className = "favorite-card";
            link.href = url.href;
            const image = document.createElement("span");
            image.className = "favorite-card-image";
            showFavoriteImage(image, favorite.category === "Lore" && favorite.id === "0"
                ? { image: "/images/backgrounds/background_desk.png" }
                : {});
            const name = document.createElement("span");
            name.textContent = favorite.name;
            link.append(image, name);
            item.append(link);
            favoritesList.append(item);
            cards.push({ favorite, image });
        }
        profileStatus.textContent = favorites.length && cards.length !== favorites.length
            ? "Some favorites have invalid links."
            : favorites.length ? "" : "You have no favorites yet.";
        await loadFavoriteImages(cards, requestVersion);
    } catch (error) {
        console.error("Failed to load profile:", error);
        if (requestVersion === profileRequestVersion) profileStatus.textContent = error.message;
    }
}

document.querySelector("[data-recovery-form]").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    profileStatus.textContent = "";
    try {
        const result = await accountRequest("/api/auth/recovery", "POST", Object.fromEntries(new FormData(form)));
        form.reset();
        profileStatus.textContent = result.message;
    } catch (error) {
        console.error("Account recovery request failed:", error);
        profileStatus.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});

document.querySelector("[data-reset-form]").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector("button");
    button.disabled = true;
    profileStatus.textContent = "";
    try {
        const result = await accountRequest("/api/auth/reset", "POST", {
            ...Object.fromEntries(new FormData(form)), token: recoveryToken
        });
        recoveryToken = null;
        form.reset();
        showAccountPanel("login");
        profileStatus.textContent = result.message;
        document.dispatchEvent(new Event("account-changed"));
    } catch (error) {
        console.error("Credential reset failed:", error);
        profileStatus.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});

for (const [selector, endpoint] of [
    ["[data-login-form]", "/api/auth/login"],
    ["[data-register-form]", "/api/auth/register"]
]) {
    const form = document.querySelector(selector);
    form.addEventListener("submit", async event => {
        event.preventDefault();
        const button = form.querySelector("button");
        button.disabled = true;
        profileStatus.textContent = "";
        try {
            await accountRequest(endpoint, "POST", Object.fromEntries(new FormData(form)));
            document.dispatchEvent(new Event("account-changed"));
            form.reset();
            for (const details of form.querySelectorAll("[data-admin-code-toggle]")) details.open = false;
            await showProfile();
        } catch (error) {
            console.error("Account request failed:", error);
            profileStatus.textContent = error.message;
        } finally {
            button.disabled = false;
        }
    });
}

document.querySelector("[data-logout]").addEventListener("click", async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
        await accountRequest("/api/auth/logout", "POST", {});
        document.dispatchEvent(new Event("account-changed"));
        await showProfile();
    } catch (error) {
        console.error("Failed to sign out:", error);
        profileStatus.textContent = error.message;
    } finally {
        button.disabled = false;
    }
});

showProfile();
