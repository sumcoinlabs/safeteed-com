# safeteed-com

Public frontend for **https://safeteed.com** (Safeteed).

This repository holds only the static files that are served to visitors' browsers. It is intentionally separate from [`sumcoinlabs/sweeper`](https://github.com/sumcoinlabs/sweeper) and from the Safeteed backend, which stay private.

## Layout

| Path | Source on the live site | Contents |
| --- | --- | --- |
| `site/` | `/` (website document root) | Landing page, Privacy Policy, Terms of Service, CSS/JS, icons, favicons, social preview images, `robots.txt`, `sitemap.xml`, web manifest |
| `map/` | `/sweeper-map/` | Public Safeteed community safety map: `index.html`, `map.css`, `map.js`, `demo-assets/` (demo pin preview images), and the vendored Leaflet library under `vendor/leaflet/` (BSD-2-Clause, see its `LICENSE`) |

To mirror the live layout, deploy `site/` as the site root and `map/` as `/sweeper-map/`.

## What is NOT in this repository

- No backend server code (API, database migrations, billing/webhook handlers, tests, server configuration).
- No admin / moderation UI.
- No environment files, credentials, API keys, payment secrets, mail-provider settings, SSH keys, server addresses, or deployment scripts.
- No `.bak` backup copies.
- The Android APK offered on the landing page (`/downloads/...`) and its download statistics are not included; the download links in `site/index.html` point at the live site's hosted file.

The map frontend talks to the public Safeteed API over HTTPS at runtime; that API's implementation is not part of this repository.

## robots.txt note

`site/robots.txt` lists `Disallow: /sweeper-admin/` and `Disallow: /sweeper-api/`. This is ordinary public SEO configuration telling crawlers not to index those paths; it exposes nothing about them.
