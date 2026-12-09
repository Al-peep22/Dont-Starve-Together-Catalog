const headerMount = document.querySelector("[data-site-header]");
let accountRequestVersion = 0;

async function updateHeaderAccount() {
    const accountLink = headerMount && headerMount.querySelector("[data-account-link]");
    if (!headerMount) {
        return;
    }
    const adminLinks = headerMount.querySelectorAll ? headerMount.querySelectorAll("[data-admin-only]") : [];

    const requestVersion = ++accountRequestVersion;
    try {
        const response = await fetch("/api/auth/me");
        if (!response.ok) {
            throw new Error(`Account request failed with status ${response.status}`);
        }
        const { user } = await response.json();
        if (requestVersion === accountRequestVersion) {
            if (accountLink) {
                accountLink.textContent = user ? `Signed in as ${user.username}` : "Sign up / Log in";
            }
            for (const link of adminLinks) {
                link.hidden = !user || !user.isAdmin;
            }
        }
    } catch (error) {
        if (requestVersion === accountRequestVersion) {
            console.error("Failed to load account status:", error);
            if (accountLink) {
                accountLink.textContent = "Account unavailable";
            }
            for (const link of adminLinks) {
                link.hidden = true;
            }
        }
    }
}

document.addEventListener("account-changed", updateHeaderAccount);

async function loadSiteHeader() {
    if (!headerMount) {
        return;
    }

    try {
        const response = await fetch("/pages/partials/header.html");
        if (!response.ok) {
            throw new Error(`Header request failed with status ${response.status}`);
        }

        headerMount.innerHTML = await response.text();

        const menuShell = headerMount.querySelector("#menu-shell");
        const menuToggle = headerMount.querySelector("#menu-toggle");
        const navigationPanel = headerMount.querySelector("#site-navigation");
        const title = headerMount.querySelector("[data-page-title]");

        function setMenuOpen(isOpen) {
            menuShell.classList.toggle("is-open", isOpen);
            menuToggle.setAttribute("aria-expanded", String(isOpen));
            menuToggle.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
        }

        function updateTitle() {
            const pageTitle = headerMount.dataset.pageTitle || "Catalog";
            title.textContent = pageTitle;
            document.title = `${pageTitle} | Don't Starve Together Catalog`;
        }

        updateTitle();
        updateHeaderAccount();

        menuShell.addEventListener("pointerenter", event => {
            if (event.pointerType === "mouse") {
                setMenuOpen(true);
            }
        });

        menuShell.addEventListener("pointerleave", event => {
            if (event.pointerType === "mouse" && !navigationPanel.contains(document.activeElement)) {
                setMenuOpen(false);
            }
        });

        menuToggle.addEventListener("click", () => {
            const hoverAvailable = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
            setMenuOpen(hoverAvailable || menuToggle.getAttribute("aria-expanded") !== "true");
        });

        document.addEventListener("pointerdown", event => {
            if (!menuShell.contains(event.target)) {
                setMenuOpen(false);
            }
        });

        document.addEventListener("keydown", event => {
            if (event.key === "Escape" && menuToggle.getAttribute("aria-expanded") === "true") {
                setMenuOpen(false);
                menuToggle.focus();
            }
        });

        navigationPanel.addEventListener("click", event => {
            if (event.target.closest("a")) {
                setMenuOpen(false);
            }
        });
    } catch (error) {
        console.error("Failed to load site header:", error);
        headerMount.textContent = "Navigation could not be loaded.";
    }
}

loadSiteHeader();
