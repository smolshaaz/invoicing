"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { DemoDocumentWatermark } from "./demo-watermark";
import {
  buildInvoiceDocumentModel,
  buildQuotationDocumentModel,
  formatDocAmount,
  formatDocQuantity,
  type CustomerDocumentModel,
  type DocumentPageSlice,
} from "@/lib/document-layout";
import type { CustomerRecord } from "@/lib/product-types";
import type {
  DocumentKind,
  FiscalDocumentType,
  LineItem,
  Party,
} from "@/lib/types";

export interface InvoiceDraftPreviewProps {
  numberLabel: string;
  seller: Party;
  customer?: CustomerRecord;
  issueDate: string;
  supplyDate?: string;
  dueDate?: string;
  lines: LineItem[];
  notes?: string;
  paymentTerms?: string;
  kind: DocumentKind;
  documentType: FiscalDocumentType;
  originalInvoiceNumber?: string;
  adjustmentReason?: string;
  qrBase64?: string;
}

export interface QuotationDraftPreviewProps {
  numberLabel: string;
  seller: Party;
  customer?: CustomerRecord;
  issueDate: string;
  expiryDate?: string;
  taxEnabled?: boolean;
  lines: LineItem[];
  notes?: string;
  terms?: string;
}

const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;

export function A4ScaleToFit({ children }: { children: ReactNode }) {
  const frameRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [contentHeight, setContentHeight] = useState(A4_HEIGHT_PX);

  useEffect(() => {
    const frame = frameRef.current;
    const page = pageRef.current;
    if (!frame || !page) return;

    const measure = () => {
      const width = frame.getBoundingClientRect().width;
      if (width > 0) setScale(width / A4_WIDTH_PX);
      if (page.scrollHeight > 0) setContentHeight(page.scrollHeight);
    };

    const observer = new ResizeObserver(measure);
    measure();
    observer.observe(frame);
    observer.observe(page);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={frameRef}
      className="a4-scale-frame"
      style={{ height: contentHeight * scale }}
    >
      <div
        ref={pageRef}
        className="a4-scale-page"
        style={{ transform: `scale(${scale})` }}
      >
        {children}
      </div>
    </div>
  );
}

function IssuerBlock({ model }: { model: CustomerDocumentModel }) {
  if (!model.hasSeller) {
    return (
      <section
        className="customer-document-issuer customer-document-issuer--empty"
        aria-label="Service provider"
      >
        <p className="customer-document-placeholder">
          Company details not set.
        </p>
      </section>
    );
  }

  return (
    <section className="customer-document-issuer" aria-label="Service provider">
      <div className="customer-document-issuer-heading">
        <div>
          {model.seller.name && <strong>{model.seller.name}</strong>}
          {model.seller.nameAr && (
            <span lang="ar" dir="rtl">
              {model.seller.nameAr}
            </span>
          )}
        </div>
      </div>
      {model.sellerLines.length > 0 && (
        <address className="customer-document-address">
          {model.sellerLines.map((detail, index) => (
            <span key={`${detail}-${index}`}>{detail}</span>
          ))}
        </address>
      )}
    </section>
  );
}

function CustomerBlock({ model }: { model: CustomerDocumentModel }) {
  return (
    <section
      className="customer-document-customer"
      aria-label={model.customerLabel}
    >
      <p className="customer-document-kicker">
        {model.customerLabel} / <span lang="ar">{model.customerLabelAr}</span>
      </p>
      <h3>
        {model.customer?.name || "Customer not selected"}
        {model.customer?.nameAr && (
          <span lang="ar" dir="rtl">
            {model.customer.nameAr}
          </span>
        )}
      </h3>
      {model.customerLines.length > 0 ? (
        <address className="customer-document-address">
          {model.customerLines.map((detail, index) => (
            <span key={`${detail}-${index}`}>{detail}</span>
          ))}
        </address>
      ) : !model.customer ? (
        <p className="customer-document-placeholder">
          Select a customer to complete this copy.
        </p>
      ) : null}
    </section>
  );
}

function MetadataBlock({ model }: { model: CustomerDocumentModel }) {
  return (
    <dl className="customer-document-metadata">
      {model.metadata.map((row) => (
        <div key={row.label}>
          <dt>
            {row.label}
            <span lang="ar" dir="rtl">
              {row.labelAr}
            </span>
          </dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function LinesTable({
  model,
  slice,
}: {
  model: CustomerDocumentModel;
  slice: DocumentPageSlice;
}) {
  if (!slice.items.length && !slice.isFirstPage) {
    return null;
  }

  return (
    <div className="customer-document-lines-wrap">
      <table className="customer-document-lines">
        <caption className="sr-only">Document line items</caption>
        <colgroup>
          <col className="line-column-index" />
          <col className="line-column-description" />
          <col className="line-column-quantity" />
          <col className="line-column-amount" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">#</th>
            <th scope="col">
              Description <span lang="ar" dir="rtl">الوصف</span>
            </th>
            <th scope="col">
              Qty <span lang="ar" dir="rtl">الكمية</span>
            </th>
            <th scope="col">
              Amount (excl. VAT){" "}
              <span lang="ar" dir="rtl">المبلغ قبل الضريبة</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {slice.items.length ? (
            slice.items.map((item) => (
              <tr key={`${item.line.id}-${item.index}`}>
                <td className="line-cell-index">{item.index}</td>
                <td>
                  <strong className="line-item-title">{item.title}</strong>
                  {item.detail && (
                    <span className="line-item-detail">{item.detail}</span>
                  )}
                </td>
                <td className="line-cell-qty">
                  <span className="line-qty-val">
                    {formatDocQuantity(item.line.quantity)}
                  </span>
                  <span className="line-qty-unit">
                    {(item.line.unitCode || "PCE").toUpperCase()}
                  </span>
                </td>
                <td className="line-cell-total">
                  {formatDocAmount(item.amounts.gross)}
                  {item.line.discount > 0 && (
                    <small>Disc. -{formatDocAmount(item.line.discount)}</small>
                  )}
                  {model.taxEnabled && model.uniformVatRate === null && (
                    <small>VAT {item.line.vatRate}%</small>
                  )}
                </td>
              </tr>
            ))
          ) : (
            <tr>
              <td className="customer-document-empty" colSpan={4}>
                No items added.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function TotalsBlock({ model }: { model: CustomerDocumentModel }) {
  const { totals, taxEnabled, uniformVatRate } = model;

  return (
    <dl className="customer-document-totals">
      <div>
        <dt>
          Subtotal (excl. VAT){" "}
          <span lang="ar" dir="rtl">المجموع الفرعي دون الضريبة</span>
        </dt>
        <dd>
          <span>SAR</span> {formatDocAmount(totals.subtotal)}
        </dd>
      </div>
      <div>
        <dt>
          Discount <span lang="ar" dir="rtl">الخصم</span>
        </dt>
        <dd>
          <span>SAR</span>{" "}
          {totals.discount > 0 ? `-${formatDocAmount(totals.discount)}` : "0.00"}
        </dd>
      </div>
      {totals.discount > 0 && (
        <div>
          <dt>
            Taxable amount (excl. VAT){" "}
            <span lang="ar" dir="rtl">المبلغ الخاضع للضريبة</span>
          </dt>
          <dd>
            <span>SAR</span> {formatDocAmount(totals.taxable)}
          </dd>
        </div>
      )}
      {taxEnabled ? (
        <div>
          <dt>
            {uniformVatRate !== null
              ? `Total VAT (${uniformVatRate}%)`
              : "Total VAT"}{" "}
            <span lang="ar" dir="rtl">إجمالي ضريبة القيمة المضافة</span>
          </dt>
          <dd>
            <span>SAR</span> {formatDocAmount(totals.vat)}
          </dd>
        </div>
      ) : (
        <div className="customer-document-tax-disabled">
          <dt>
            VAT <span lang="ar" dir="rtl">ضريبة القيمة المضافة</span>
          </dt>
          <dd>Not added</dd>
        </div>
      )}
      <div className="customer-document-total-row">
        <dt>
          Total amount <span lang="ar" dir="rtl">المبلغ الإجمالي</span>
        </dt>
        <dd>
          <span>SAR</span> {formatDocAmount(totals.total)}
        </dd>
      </div>
    </dl>
  );
}

function ClosingSection({ model }: { model: CustomerDocumentModel }) {
  return (
    <div
      className={`customer-document-closing customer-document-closing--${model.variant}`}
    >
      <div className="customer-document-copy-column">
        {model.qrImageSource && (
          <div className="customer-document-qr-block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className="customer-document-qr"
              src={model.qrImageSource}
              alt="Invoice QR code"
            />
          </div>
        )}
        {model.copyBlocks.length > 0 && (
          <div className="customer-document-copy">
            {model.copyBlocks.map((block) => (
              <div
                key={block.label}
                className="customer-document-copy-section"
              >
                <h4>
                  {block.label} / <span lang="ar">{block.labelAr}</span>
                </h4>
                <ul className="customer-document-copy-list">
                  {block.items.map((itemText, idx) => (
                    <li key={`${block.label}-${idx}`}>{itemText}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>
      <TotalsBlock model={model} />
    </div>
  );
}

function PaginatedCustomerDocument({
  model,
}: {
  model: CustomerDocumentModel;
}) {
  const continuationRight = [
    model.customer?.name?.trim(),
    model.issueDateDisplay !== "Not set" ? model.issueDateDisplay : undefined,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className="customer-document-stack"
      aria-label={`${model.heading.english} customer copy`}
    >
      {model.pages.map((slice) => (
        <section
          key={slice.pageNumber}
          className={`customer-document customer-document--${model.variant}${
            slice.isFirstPage ? "" : " customer-document--continued"
          }`}
        >
          <DemoDocumentWatermark />
          {slice.isFirstPage ? (
            <>
              <header className="customer-document-head">
                <div className="customer-document-title">
                  <h2>{model.heading.english}</h2>
                  <p lang="ar" dir="rtl">
                    {model.heading.arabic}
                  </p>
                </div>
                <MetadataBlock model={model} />
                <IssuerBlock model={model} />
                <CustomerBlock model={model} />
                <div className="customer-document-grand-total">
                  <span>
                    Total amount{" "}
                    <b lang="ar" dir="rtl">
                      المبلغ الإجمالي
                    </b>
                  </span>
                  <strong>
                    <small>SAR</small> {formatDocAmount(model.totals.total)}
                  </strong>
                </div>
              </header>
              {model.correctionNotice && (
                <div className="customer-document-reference">
                  <strong>
                    Reference invoice:{" "}
                    {model.correctionNotice.originalInvoiceNumber}
                  </strong>
                  {model.correctionNotice.reason && (
                    <span>{model.correctionNotice.reason}</span>
                  )}
                </div>
              )}
            </>
          ) : (
            <header className="customer-document-continuation-head">
              <strong>
                {model.heading.english} · {model.numberLabel}
              </strong>
              {continuationRight && <span>{continuationRight}</span>}
            </header>
          )}

          <LinesTable model={model} slice={slice} />

          {slice.showClosing && <ClosingSection model={model} />}

          <footer className="customer-document-footer">
            <span>{model.seller.name || ""}</span>
            <span>
              {model.footerKindLabel} · {model.numberLabel}
            </span>
            <span>
              Page {slice.pageNumber} of {slice.totalPages}
            </span>
          </footer>
        </section>
      ))}
    </div>
  );
}

export function InvoiceDraftPreview(props: InvoiceDraftPreviewProps) {
  const model = buildInvoiceDocumentModel(props);
  return <PaginatedCustomerDocument model={model} />;
}

export function QuotationDraftPreview(props: QuotationDraftPreviewProps) {
  const model = buildQuotationDocumentModel(props);
  return <PaginatedCustomerDocument model={model} />;
}
