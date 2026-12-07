function getCookie(req, name) {
    const cookieHeader = req.get("cookie") || "";
    const entry = cookieHeader.split(";").map(cookie => cookie.trim())
        .find(cookie => cookie.startsWith(`${name}=`));
    const token = entry ? entry.slice(name.length + 1) : null;
    return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}

function createAuthMiddleware(userService) {
    async function loadOptionalUser(req, res, next) {
        try {
            req.catalogSessionToken = getCookie(req, "catalog_session");
            req.catalogUser = req.catalogSessionToken
                ? await userService.getSession(req.catalogSessionToken)
                : null;
            next();
        } catch (error) {
            next(error);
        }
    }

    function requireCatalogAdmin(req, res, next) {
        if (!req.catalogUser) {
            const error = "Sign in with a catalog editor account.";
            return req.path.startsWith("/api/")
                ? res.status(401).json({ error })
                : res.status(401).send(error);
        }
        if (!req.catalogUser.isAdmin) {
            const error = "A catalog editor account is required.";
            return req.path.startsWith("/api/")
                ? res.status(403).json({ error })
                : res.status(403).send(error);
        }
        next();
    }

    return { loadOptionalUser, requireCatalogAdmin };
}

module.exports = { createAuthMiddleware };