# Vuln Radar — Serverless Edition

This is the static, browser-only edition of Vuln Radar. It does not require the API, Docker, or PostgreSQL at runtime.

## Build

From this folder with Node.js installed:

```sh
npm install
npm run build
```

The production website is generated in `dist/`.

## Publish on Netlify

Connect this folder as a Netlify site and deploy the project (build command `npm run build`, publish directory `dist`). The included Netlify Function fetches RSS feeds server-side to avoid browser CORS restrictions. Deploying only the contents of `dist/` to static hosting will not deploy the function; the site must be built and deployed by Netlify or another platform that supports serverless functions.

## Publish on cPanel shared hosting

Build with `npm run build`, upload the contents of `dist/` to `public_html`, then upload `server/api/rss.php` to `public_html/api/rss.php` (create the `api` directory if needed). Select a PHP version in cPanel and ensure the PHP cURL extension is enabled. The app calls this PHP endpoint on cPanel and falls back to the Netlify Function when the PHP endpoint returns 404.

## Local data and feed collection

- Articles, feeds, keywords, and each user's read/archive status are stored in that browser. They are not shared or synced across browsers or devices. Clearing browser site data removes them.
- The local CTI library stores normalized indicators and their article sightings in IndexedDB. It migrates existing browser-local CTI records automatically. From the library, users can scan the articles already cached in that browser for CVEs, IPv4 addresses, domains, URLs, and common file hashes; the scan runs in resumable batches and can be paused. Analysts can filter by indicator type and assessment, search and paginate the library, assess indicators in bulk, and review co-occurrences. These records remain specific to that browser profile and can be moved with the JSON backup.
- Local investigations group articles and intelligence records, track status changes, notes, and link events in a timeline, and export a Markdown report. The intelligence library sorts unreviewed records first by default, with options for repeated sightings and recency.
- The Browser data panel exports/imports a mergeable JSON backup including investigations. Intelligence records can also be exported as a STIX 2.1 bundle, deduplicating matching indicators while preserving their source references and article reports.
- The local article cache uses IndexedDB, keeps articles for up to one year, and defaults to 10,000 items. Each browser can choose a cap of 2,000, 5,000, 10,000, or 20,000 items; actual capacity depends on available browser storage. Older localStorage article caches are migrated automatically.
- RSS feeds are fetched through `netlify/functions/rss.js` or `server/api/rss.php`. New public HTTPS feed hosts do not need to be added to a hard-coded allow-list. Both proxies validate each redirect, pin DNS to public IPv4 addresses, block local/private/reserved destinations, require the standard HTTPS port, and limit redirects and response size. On cPanel, upload the updated `server/api/rss.php` to `public_html/api/rss.php`; on Netlify, redeploy the site so the updated Function is published. A public source may still refuse automated requests or require authentication; the console then reports that upstream response separately from proxy blocking.
- Collection happens while the site is open or when a user refreshes. It does not run in the background after the browser is closed.

The source application and its backend remain untouched in the original `VT` folder.
