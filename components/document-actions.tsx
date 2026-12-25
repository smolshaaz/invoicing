"use client";

import { useRef, useState } from "react";
import { ChevronDown, Copy, Download, Mail, Printer, Send } from "@/lib/icons";
import { useProduct } from "./product-context";
import { isStaticExport } from "@/lib/demo-mode";
import {
  buildInvoiceDocumentModel,
  buildQuotationDocumentModel,
} from "@/lib/document-layout";
import { renderClientDocumentPdf } from "@/lib/client-pdf";

interface DocumentActionsProps {
  documentId: string;
  kind: "Quotation" | "Invoice";
  number: string;
  customerName: string;
  customerPhone?: string;
  customerEmail?: string;
  total: number;
  onBeforePrint?: () => void;
}

const amount = new Intl.NumberFormat("en-SA", {
  style: "currency",
  currency: "SAR",
});

const safeFilenamePart = (value: string) =>
  value
    .trim()
    .replace(/[^a-zA-Z0-9\u0600-\u06ff_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "Customer";

const whatsappNumber = (value?: string) => {
  const digits = value?.replace(/\D/g, "") ?? "";
  if (digits.startsWith("05")) return `966${digits.slice(1)}`;
  if (digits.length === 9 && digits.startsWith("5")) return `966${digits}`;
  return digits;
};

export function DocumentActions({
  documentId,
  kind,
  number,
  customerName,
  customerPhone,
  customerEmail,
  total,
  onBeforePrint,
}: DocumentActionsProps) {
  const { data } = useProduct();
  const menuRef = useRef<HTMLDetailsElement>(null);
  const [copied, setCopied] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const closeMenu = () => {
    if (menuRef.current) menuRef.current.open = false;
  };

  const shareText = () =>
    `${kind} ${number} for ${customerName}\nTotal: ${amount.format(total)}\n${window.location.href}`;

  const downloadPdf = async () => {
    if (downloading) return;
    setDownloading(true);
    const filename = `${kind}-${safeFilenamePart(customerName)}-${safeFilenamePart(number)}.pdf`;
    const url = `/api/documents/pdf?kind=${kind.toLowerCase()}&id=${encodeURIComponent(documentId)}`;

    try {
      let blob: Blob;
      if (isStaticExport()) {
        const model =
          kind === "Quotation"
            ? (() => {
                const quote = data?.quotations.find((q) => q.id === documentId);
                if (!quote || !data) throw new Error("Quotation not found");
                return buildQuotationDocumentModel({
                  numberLabel: quote.number,
                  seller: data.organisation,
                  customer: quote.customer,
                  issueDate: quote.issueDate,
                  expiryDate: quote.expiryDate,
                  taxEnabled: quote.taxEnabled,
                  lines: quote.lines,
                  notes: quote.notes,
                  terms: quote.terms,
                });
              })()
            : (() => {
                const invoice = data?.invoices.find((i) => i.id === documentId);
                if (!invoice) throw new Error("Invoice not found");
                return buildInvoiceDocumentModel({
                  numberLabel: invoice.number,
                  seller: invoice.seller,
                  customer: invoice.customer,
                  issueDate: invoice.issueDate,
                  supplyDate: invoice.supplyDate,
                  dueDate: invoice.dueDate,
                  lines: invoice.lines,
                  notes: invoice.notes,
                  paymentTerms: invoice.paymentTerms,
                  kind: invoice.kind,
                  documentType: invoice.documentType,
                  originalInvoiceNumber: invoice.originalInvoiceNumber,
                  adjustmentReason: invoice.adjustmentReason,
                  qrBase64: invoice.qrBase64,
                });
              })();
        const bytes = await renderClientDocumentPdf(model);
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        blob = new Blob([copy.buffer], { type: "application/pdf" });
      } else {
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error("PDF could not be generated");
        }
        blob = await response.blob();
      }
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
    } catch {
      if (!isStaticExport()) window.location.assign(url);
    } finally {
      setDownloading(false);
    }
  };

  const printDocument = () => {
    closeMenu();
    onBeforePrint?.();
    window.setTimeout(() => {
      const previousTitle = document.title;
      const filename = `${kind}-${safeFilenamePart(customerName)}-${safeFilenamePart(number)}`;
      const restoreTitle = () => {
        document.title = previousTitle;
        window.removeEventListener("afterprint", restoreTitle);
      };

      document.title = filename;
      window.addEventListener("afterprint", restoreTitle, { once: true });
      window.print();
      window.setTimeout(restoreTitle, 30_000);
    }, 50);
  };

  const sendWhatsApp = () => {
    const phone = whatsappNumber(customerPhone);
    const target = `https://wa.me/${phone}?text=${encodeURIComponent(shareText())}`;
    window.open(target, "_blank", "noopener,noreferrer");
    closeMenu();
  };

  const sendEmail = () => {
    const subject = `${kind} ${number} — ${customerName}`;
    const target = `mailto:${customerEmail ?? ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(shareText())}`;
    window.location.href = target;
    closeMenu();
  };

  const shareOrCopy = async () => {
    const text = shareText();
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${kind} ${number}`,
          text,
          url: window.location.href,
        });
        closeMenu();
        return;
      }

      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
      closeMenu();
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      window.prompt("Copy this message", text);
    }
  };

  return (
    <>
      <button
        type="button"
        className="button primary document-print-action"
        disabled={downloading}
        onClick={() => void downloadPdf()}
      >
        <Download size={16} />
        {downloading ? "Downloading…" : "Download PDF"}
      </button>
      <details
        ref={menuRef}
        className="document-share-menu"
        aria-label={`Send ${kind.toLowerCase()} ${number}`}
      >
        <summary className="button secondary">
          <Send size={16} />
          Send
          <ChevronDown size={14} />
        </summary>
        <div className="document-share-menu-content">
          <button type="button" onClick={sendWhatsApp}>
            <Send size={16} />
            <span>
              <strong>WhatsApp</strong>
              <small>{customerPhone || "Choose a contact in WhatsApp"}</small>
            </span>
          </button>
          <button type="button" onClick={sendEmail}>
            <Mail size={16} />
            <span>
              <strong>Email</strong>
              <small>{customerEmail || "Choose a recipient"}</small>
            </span>
          </button>
          <button type="button" onClick={printDocument}>
            <Printer size={16} />
            <span>
              <strong>Print</strong>
              <small>Send directly to a printer</small>
            </span>
          </button>
          <button type="button" onClick={() => void shareOrCopy()}>
            <Copy size={16} />
            <span>
              <strong>{copied ? "Copied" : "More sharing"}</strong>
              <small>Phone share sheet or copy the link</small>
            </span>
          </button>
        </div>
      </details>
    </>
  );
}
