# Invoicing

Standalone Saudi quotation and ZATCA Phase 2 e-invoicing workspace built with Next.js 16, pure Node.js cryptography, and bilingual Arabic/English A4 PDF generation.

**Live browser testing sandbox (GitHub Pages):** https://smolshaaz.github.io/invoicing/

> **Public testing sandbox by default:** Generated previews, prints, and downloaded PDFs carry a diagonal `DEMO · TEST ONLY · NOT A LEGAL INVOICE` watermark. Use it freely to evaluate bilingual quotations, ZATCA UBL 2.1 XML generation, TLV QR codes, and invoice workflows.

## What is included

- **Quotations**: Bilingual Arabic/English A4 composer, optional VAT toggle, line-item discounts, drag-reorder lines, lifecycle (`DRAFT` → `SENT` → `ACCEPTED` / `DECLINED` / `EXPIRED`), duplicate, client/server PDF download, and 1-click conversion into a Standard (B2B) or Simplified (B2C) tax invoice.
- **ZATCA Phase 2 Tax Invoices & Notes**: Standard Tax Invoices (`388`), Simplified Tax Invoices (`388`), Credit Notes (`381`), and Debit Notes (`383`) with immutable fiscal snapshots, sequential ICV counter, PIH hash chain, and inline payment recording / reversal.
- **Pure Node.js ZATCA Phase 2 Engine (zero Java SDK JAR)**:
  - ECDSA `secp256k1` keypair & PKCS#10 CSR generator (`TSTZATCA-Code-Signing`, `PREZATCA-Code-Signing`, `ZATCA-Code-Signing`)
  - ZATCA UBL 2.1 XML generator compliant with XSD, EN16931, and `BR-KSA-*` rules
  - W3C C14N 1.1 canonicalizer, canonical SHA-256 invoice hash, and XAdES-BES signing
  - Phase 1 (5-tag) & Phase 2 (9-tag) binary TLV QR encoder with crisp vector QR rendering on web previews and A4 PDFs
  - Full 4-step ZATCA API onboarding (`/compliance` → 6 `/compliance/invoices` checks → `/production/csids` → live `/invoices/clearance/single` & `/invoices/reporting/single`)
- **Customers, Catalogue, Reports & Audit Log**: B2B/B2C customer directory, reusable services/products catalogue, Output VAT summary, receivables aging, and append-only audit trail.

## Browser sandbox vs. self-hosted Node.js mode

| Capability | GitHub Pages static sandbox | Self-hosted Node.js (`npm run dev` / `npm start`) |
| --- | --- | --- |
| Quotations, invoices, credit/debit notes, payments, VAT & aging reports | Full (persisted in browser `localStorage`) | Full (SQLite / libSQL / Turso) |
| Bilingual Arabic/English A4 PDF download with vector QR & watermark | Full (in-browser `pdf-lib` + embedded TTF fonts) | Full (Node.js PDF route) |
| UBL 2.1 XML generation, 6-profile BR-KSA validation, SHA-256 hash & TLV QR | Full (runs locally in browser) | Full |
| Live HTTP calls to `gw-fatoora.zatca.gov.sa` (CSID onboarding, XAdES-BES signing, Clearance & Reporting) | Blocked by ZATCA gateway CORS (`HTTP 403`) | Full live integration (no taxpayer account required on Developer Portal) |

## Run locally (full live ZATCA API mode)

Requirements: Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. The workspace auto-seeds sample Saudi customers, items, quotations, and invoices on a fresh database in `.data/invoicing.db`.

### Test ZATCA Phase 2 live (no ZATCA account needed)

1. Open `/compliance` (or run `npx tsx --conditions=react-server scripts/onboard-zatca.ts --env developer-portal --sandbox-vat`).
2. Keep **Developer Portal Sandbox** selected (OTP `123345`, sandbox test VAT `399999999900003`) and click **Connect & run checks**.
3. Run **Test Standard Clearance (B2B)** and **Test Simplified Reporting (B2C)** or click **Sign & submit to ZATCA** on any invoice.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `INVOICING_LICENSE_MODE` | Set to `licensed` (alongside `NEXT_PUBLIC_LICENSE_MODE=licensed`) on a licensed self-hosted deployment to remove DEMO watermarks and the corner CTA pill. |
| `NEXT_PUBLIC_LICENSE_PRICE` | Optional label shown in the corner license modal (defaults to `One-time payment`). |
| `NEXT_PUBLIC_CONTACT_URL` | Contact or checkout link for one-time self-hosted license inquiries (defaults to `https://smolshaaz.github.io`). |
| `NEXT_PUBLIC_CONTACT_EMAIL` | Optional email address for direct license inquiries. |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | Optional shared libSQL/Turso database for durable cloud deployments. |
| `SITE_PASSWORD` / `SITE_SESSION_SECRET` | Optional shared password gate. When omitted, the workspace opens directly without login. |

## Verification

```bash
npm run typecheck
npm test
npm run build
```
