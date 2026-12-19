# QR Studio — Cloudflare Pages + Workers + D1 Deployment Guide (Free Tier)

This package deploys **QR Studio** on **Cloudflare Pages** (static frontend, 25 pre-rendered SEO routes, PWA, `sitemap.xml`, `robots.txt`) with **Cloudflare Pages Functions** (serverless API + `/r/:id` redirects) and **Cloudflare D1** (persistent SQLite storage for Dynamic QR codes and scan analytics).

## 1. Confirmed Project & Database Configuration (`wrangler.toml`)
- **Pages Project Name**: `qr-studio`
- **Production Branch**: `main`
- **Production URL**: `https://qr-studio-did.pages.dev`
- **Cloudflare Account ID**: `18af78d50b990dbd5c70b3580083d1f4`
- **D1 Database**: `qr-studio-db` (`e783e028-3d9d-40aa-9672-cb337e54b5b7`), binding `DB`

> Your D1 database `qr-studio-db` is already initialized (`0001_init.sql` applied). Do not create another database or rerun migrations unless importing legacy JSON records.

## 2. Deploy from Extracted Archive Root
Extract `qr-studio-cloudflare-final.zip`, open a terminal in the extracted folder (where `wrangler.toml`, `dist/`, and `functions/` sit at the root), and run:
```bash
npx wrangler login
npx wrangler pages deploy dist --project-name qr-studio --branch main
```
Wrangler automatically discovers `wrangler.toml`, `dist/` (`pages_build_output_dir = "dist"`), and `functions/` at the project root.

## 3. Manual Dashboard Configuration (Required for Git Integration / Optional Secrets)
If deploying via Cloudflare Pages Git integration (or to verify dashboard bindings):
1. **D1 Binding**: **Cloudflare Pages -> `qr-studio` -> Settings -> Functions -> D1 database bindings** -> Production: Variable name `DB` -> Database `qr-studio-db`.
2. **Environment Variable**: **Settings -> Environment variables** -> Production: `PUBLIC_BASE_URL = https://qr-studio-did.pages.dev`.
3. **Optional Contact Form Email Secrets** (for `/api/contact` via Resend):
   ```bash
   npx wrangler pages secret put RESEND_API_KEY --project-name qr-studio
   npx wrangler pages secret put CONTACT_TO_EMAIL --project-name qr-studio
   # Optional:
   npx wrangler pages secret put CONTACT_FROM_EMAIL --project-name qr-studio
   ```
   If unset, `/api/contact` returns HTTP `503` with `configured: false`, while all other QR Studio features work normally.

## 4. Optional: Migrate Legacy Node.js Dynamic QR Data
If you have a populated `data/dynamic-qrs.json` from a Node.js host:
```bash
node scripts/migrate-json-to-d1.mjs --input /path/to/data/dynamic-qrs.json --dry-run
node scripts/migrate-json-to-d1.mjs --input /path/to/data/dynamic-qrs.json --output migrations/0002_migrated_data.sql
npx wrangler d1 execute qr-studio-db --remote --file=migrations/0002_migrated_data.sql
```

## 5. Free-Tier Quotas & Security Notes
- **Pages**: Unlimited static requests/bandwidth; `dist/_headers` applies `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy: camera=(self)`, and `Cache-Control: no-store` on `/api/*` and `/r/*`.
- **Pages Functions / Workers**: 100,000 requests/day.
- **D1**: 5,000,000 rows read/day, 100,000 rows written/day, 5 GB storage.
- **Rate Limiting**: Built-in `CF-Connecting-IP` rate limiting is per-isolate in memory (zero D1 writes). Add a free Cloudflare **WAF Rate Limiting Rule** on `/api/*` and `/r/*` for global edge-wide enforcement.
