# Don't Starve Together Catalog

## Run on Render
https://dont-starve-together-catalog.onrender.com/

## OR Run locally

Requires Node.js 20 or newer and a MongoDB database. From the repository root:

```powershell
npm ci
npm start
```

For local development, copy `.env.example` to `DontStarveTogetherCatalog/backend/.env` and set `MONGO_URI` and, if editor access is needed, `ADMIN_TOKEN` there. `MONGO_DATABASE` defaults to `dst_catalog`. Open `http://localhost:3000`. Restart the server after changing `.env` or environment variables. An existing process environment variable takes precedence over `.env`. The server uses the hosting provider's `PORT` value when deployed. Never commit `.env` or credentials.

## Deploy as a Node.js web service

Configure the service with:

- **Build command:** `npm ci`
- **Start command:** `npm start`
- **Environment variable:** `MONGO_URI` set to the connection string for your MongoDB database
- **Database name:** `MONGO_DATABASE=dst_catalog` (the current default)
- **Optional environment variable:** `ADMIN_TOKEN` set to a long, unique secret. Visitors who enter this code when creating an account or signing in can edit and delete catalog entries from their detail pages and use the `/add` form. Signing in with the code grants editor access unless another admin previously removed it. Without it, new accounts cannot receive editor access through the code; existing editor accounts retain their access.

Set `ADMIN_TOKEN` on the deployed service itself; a local `.env` does not configure Render. Select **Want admin privileges?** to reveal the Catalog Editor Code field when signing in or registering. If you already have a standard account, sign out and sign back in with the code to promote it. An incorrect code or an unconfigured server is reported instead of silently creating a standard account.

### Account recovery email

To enable account recovery, configure `APP_ORIGIN` as the site's public HTTPS origin (without a path), and set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM` for an authenticated SMTP provider. Port 465 uses implicit TLS; other ports require STARTTLS. For local development only, `APP_ORIGIN` may use HTTP with `localhost` or `127.0.0.1`. Set these variables on the deployed service, not just in the local `.env`, and never commit credentials.

The recovery email includes the account's username and a link to set a new password and optionally change the username. Links expire after 30 minutes, can be used once, and are replaced when another recovery email is requested. Updating credentials signs out existing sessions. Responses do not disclose whether an email belongs to an account; delivery failures are logged on the server. Without SMTP configuration, recovery reports that it is unavailable.

The Add Item form supports the catalog categories, optional descriptions and images, and optional additional fields entered as a JSON object.

Leave Render's Root Directory blank so it uses the repository root. The database must allow connections from the hosting service. The app serves its frontend files and API from the same host. Uploaded images are saved under `DontStarveTogetherCatalog/frontend/uploads`; on hosts with ephemeral filesystems, those uploads may not persist across restarts or redeploys.

## Page links and routes

- Edit the shared navigation links in `DontStarveTogetherCatalog/frontend/html/partials/header.html`. The home-page lore button and individual-page back links are in their respective HTML files.
- The character list uses matching `Frontend/images/character/frame_*.png` portraits for the names listed in `frontend/js/catalog.js`. Images are served from both `frontend/images` and `Frontend/images` to support the repository's existing directory casing. Other characters use their catalog image, if available.
- The recipe page lists dishes from the `recipes` collection and foods from the `ingredients` collection or `recipes` records with `type: "ingredient"`. Selecting a card opens its details without leaving the list; click outside, press Escape, or use the close button to dismiss it. Recipe favorites remain available in the popup. Bare food image filenames are resolved under `frontend/images/food/recipes` or `frontend/images/food/ingredients`, with PNG and WebP alternatives tried when available.
- Recipe details show health, hunger, sanity and spoil time on the stat grid. Ingredient boxes show recorded minimums; whole-item requirements use one box per item, while food-value requirements show their minimum on one box. Question marks represent possible filler slots, not a guarantee that every combination is valid. Restrictions show recorded maximums, and clickable boxes retain their food-detail or food-type navigation. Character favorite and Warly badges use the recipe's recorded data.
- Ingredient popups show recorded food values (except filler) and sources, and preparations explicitly linked by another food's source data. Source images are matched by filename from the creature, plant, biome, structure, and ingredient image folders; missing images are labeled. Food type boxes filter the recipe list, and boxes for available catalog entries open their details. Recipe and ingredient favorites are accessible from the heart in the popup.
- The food list searches names; the filter button offers sorting, food values, and specific ingredients. Choose whether all selected filters or at least one must match. These filters show matching ingredients and recipes that can use them, even if additional ingredients are needed. Ingredients are grouped by their recorded `foodValues` and can appear in multiple groups. Stat rankings sort highest first; overall is health + sanity + hunger, with missing values ranked last.
- Visitors can browse **My fridge** ingredients by food-value pictures; sign in to add them. Selecting one adds a single item and briefly shows a confirmation. Ingredient pictures use the catalog image or an ingredient-folder filename matching its ID or name. Types with no available ingredients show an empty message. Open the fridge door to see saved ingredients once each, ordered by food value, change quantities, or select an ingredient to remove it. Ingredients with multiple values use their first alphabetically sorted non-filler value for ordering; those without one are listed last. Fridge quantities are saved to the account, not consumed by searching. The fridge filter finds recipes possible with four available ingredient slots: specific ingredients and food types count individual items, while food values are summed. The search uses recorded restrictions (value restrictions as inclusive maximums), alternatives, cooked relationships, and recipe priorities, assuming all recorded recipes are available, including character-specific recipes. Missing catalog data or the search limit can make results incomplete or affect priority; the page displays a warning when this occurs.
- `/pages` maps to the `DontStarveTogetherCatalog/frontend/html` folder in `backend/backend.js`. For example, `/pages/Characters/characters.html` serves `frontend/html/Characters/characters.html`. Paths are case-sensitive on Render.
- Change individual detail destinations in both `frontend/js/catalog.js` and `backend/routes/index.js` (`detailPages` in each file). The first creates group-page links; the second saves favorite links. Existing favorites retain their saved URLs when a destination changes.
- Special routes such as `/`, `/add`, and `/api/forms` are defined in `backend/backend.js` and `backend/routes/index.js`. Lore links use `/pages/lore.html?page=0` for the introduction and a different `page` number for other lore pages.

## Lore pages

The lore introduction is page 0. Add subsequent pages to the `lore` MongoDB collection with a unique, positive integer `pageNumber`, a `title`, an array of text `paragraphs`, and a `media` array. Use `media: []` for pages without images or videos:

```json
{
  "pageNumber": 1,
  "title": "A story from the Constant",
  "paragraphs": ["Write your own lore text here."],
  "media": [
    { "type": "image", "url": "/images/example.png", "alt": "Description", "caption": "Optional caption" },
    { "type": "video", "url": "https://example.com/video.mp4", "alt": "Video description", "caption": "Optional caption" }
  ]
}
```

Media must be a same-origin path or HTTPS URL. Videos must be directly playable video files, not video-platform page links. Host media somewhere persistent; MongoDB stores the URLs, not the files. The arrows skip unused page numbers. Enter a page number and press Enter or leave the field to open it; missing numbers open the closest available page (the lower page when equally close). Create a unique index on `pageNumber` in the `lore` collection to prevent duplicate pages.

## Profiles and favorites

Visitors can register or sign in from the account link beside the navigation menu, then favorite lore pages and individual catalog entries. The link shows the signed-in username and opens the profile. Accounts and sessions are stored in the `catalog_accounts` and `sessions` collections in the configured MongoDB database; the database user needs permission to create indexes and read and write these collections. Account passwords are stored as salted scrypt hashes. Session cookies are HTTP-only and secure when the app is accessed over HTTPS; Render's proxy is trusted when the `RENDER` environment variable is present.

Favorites appear on the profile as image cards linking to their detail pages. Missing images are labeled; lore cards use the first image on the page when one is available.

The basic account system does not currently provide email verification or password recovery. Login and registration rate limiting is per server instance, so deployments with multiple instances need a shared rate-limit store before relying on it for abuse protection.

Admins can open **Add item**, **Manage users**, and **Review pending comments** from their profile. These pages and their administrative actions require an admin account, including when accessed directly by URL. The user page searches usernames and email addresses, pages through accounts, shows profiles and comments, and lets admins restrict or restore non-admin accounts. Admins can clear all flags for another account, but not their own; this does not remove restrictions or change comment statuses. Admins can grant or remove another account's admin access, but cannot remove their own. An account whose admin access was removed cannot regain it with the editor code; another admin must restore it. Existing comment restrictions remain in place when an account is promoted or demoted. Restricted non-admin accounts cannot post comments. All new comments, including admin comments and replies, remain hidden until an admin approves them. An admin's own comments must be approved or declined by another admin. Previously approved comments remain visible.

The database credential previously present in source should be rotated in MongoDB, and the replacement should be set only in the hosting service's environment settings.
