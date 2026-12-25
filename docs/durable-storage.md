# Storage & Deployment Guide

## Public Demo Mode (Zero-Config Vercel Deploy)

By default (`INVOICING_LICENSE_MODE` unset), **Invoicing** runs in strict public testing sandbox mode:

- Locally, SQLite data lives at `.data/invoicing.db` and ZATCA sandbox credentials live at `.data/zatca/`.
- On Vercel without Turso env vars, demo data falls back automatically to `/tmp/invoicing-demo.db` and `/tmp/invoicing-zatca/` so visitors can evaluate quotations, PDFs, and ZATCA Developer Portal onboarding immediately without external setup.
- All web previews, prints, and downloaded PDFs carry a DEMO watermark, and live legal production statuses remain locked.

## Licensed Self-Hosted Deployment (Durable Storage)

For a licensed production deployment:

1. Create a Turso (libSQL) database:
   ```bash
   turso db create invoicing-prod
   turso db show invoicing-prod --url
   turso db tokens create invoicing-prod --expiration never
   ```
2. Configure environment variables:
   - `TURSO_DATABASE_URL`
   - `TURSO_AUTH_TOKEN`
   - `INVOICING_LICENSE_MODE=licensed`
   - `NEXT_PUBLIC_LICENSE_MODE=licensed`
   - `SITE_PASSWORD` and `SITE_SESSION_SECRET` (optional access gate)
   - `FATOORA_DEMO_SEED=false` (start with a clean empty company workspace)
3. Deploy via Vercel or any Node.js host (`npm run build && npm start`).

## Importing a Local SQLite Database to Turso

Preview local table counts:

```bash
npm run db:migrate -- --source .data/invoicing.db
```

Apply to an empty Turso database (creates an automatic local backup first):

```bash
npm run db:migrate -- --source .data/invoicing.db --apply
```
