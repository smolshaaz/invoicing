"use client";

import { useState } from "react";
import { Dialog } from "@radix-ui/themes";
import { ArrowUpRight, Check, Mail, Sparkles, X } from "@/lib/icons";
import { isDemoMode, licenseOfferConfig } from "@/lib/demo-mode";

const INCLUDED_ITEMS = [
  "Full source code — self-host on Vercel or your own server with zero recurring SaaS fees",
  "Removes all DEMO watermarks from web previews, prints, and downloaded PDFs",
  "Pure Node.js ZATCA Phase 2 engine (secp256k1 CSR, C14N 1.1 hash, XAdES-BES signing, 9-tag QR)",
  "Production & Simulation CSID onboarding unlocked for live Clearance (B2B) and Reporting (B2C)",
  "Bilingual Arabic/English A4 quotations, invoices, credit & debit notes with scannable vector QR",
] as const;

export function DemoCornerCta() {
  const [open, setOpen] = useState(false);

  if (!isDemoMode()) return null;
  const offer = licenseOfferConfig();

  return (
    <>
      <button
        type="button"
        className="demo-corner-pill"
        onClick={() => setOpen(true)}
        aria-label="Get a one-time license for your own business"
      >
        <span className="demo-corner-dot" aria-hidden="true" />
        <span className="demo-corner-copy">
          <strong>Testing Sandbox</strong>
          <small>Want this for yourself? One-time payment →</small>
        </span>
      </button>

      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Content className="demo-license-modal" maxWidth="520px">
          <div className="demo-license-head">
            <span className="demo-license-badge">
              <Sparkles size={14} aria-hidden="true" />
              {offer.priceLabel} · Self-hosted
            </span>
            <Dialog.Close>
              <button
                type="button"
                className="icon-button"
                aria-label="Close dialog"
              >
                <X size={18} />
              </button>
            </Dialog.Close>
          </div>

          <Dialog.Title className="demo-license-title">
            Get Invoicing for your own business
          </Dialog.Title>
          <Dialog.Description className="demo-license-desc">
            This live link is strictly a public testing sandbox wired to
            ZATCA&apos;s Developer Portal. Want your own clean, unwatermarked
            instance? Grab a one-time license — no monthly subscriptions.
          </Dialog.Description>

          <ul className="demo-license-list">
            {INCLUDED_ITEMS.map((item) => (
              <li key={item}>
                <Check size={16} aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="demo-license-actions">
            <a
              className="button primary"
              href={offer.contactUrl}
              target="_blank"
              rel="noreferrer"
            >
              Get one-time license
              <ArrowUpRight size={16} aria-hidden="true" />
            </a>
            {offer.contactEmail && (
              <a
                className="button secondary"
                href={`mailto:${offer.contactEmail}?subject=${encodeURIComponent("Invoicing — One-Time License Inquiry")}`}
              >
                <Mail size={16} aria-hidden="true" />
                Email inquiry
              </a>
            )}
            <Dialog.Close>
              <button type="button" className="button secondary">
                Keep testing
              </button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Root>
    </>
  );
}
