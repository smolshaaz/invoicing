import { createHash, randomUUID } from "node:crypto";

const base = process.env.FATOORA_SMOKE_BASE || "http://127.0.0.1:3000";

async function call(path, options = {}, expected = [200]) {
  const response = await fetch(`${base}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  const text = await response.text();
  let body = text;
  try {
    body = JSON.parse(text);
  } catch {}
  if (!expected.includes(response.status))
    throw new Error(
      `${options.method || "GET"} ${path} returned ${response.status}: ${text.slice(0, 500)}`,
    );
  return { response, body, text };
}

const stamp = Date.now().toString(36).toUpperCase();
const initial = (await call("/api/workspace")).body;
const customer = (
  await call(
    "/api/customers",
    {
      method: "POST",
      body: JSON.stringify({
        name: `Smoke Trading ${stamp}`,
        email: `smoke-${stamp.toLowerCase()}@example.sa`,
        vatNumber: "310222222200003",
        additionalIdType: "CRN",
        additionalId: `10${Date.now()}`,
        address: {
          street: "Olaya Street",
          buildingNumber: "8110",
          district: "Al Olaya",
          city: "Riyadh",
          postalCode: "12211",
          countryCode: "SA",
        },
      }),
    },
    [201],
  )
).body;
const item = (
  await call(
    "/api/items",
    {
      method: "POST",
      body: JSON.stringify({
        sku: `SMK-${stamp}`,
        name: "Smoke-tested advisory service",
        description: "Temporary end-to-end workflow verification item",
        unitCode: "PCE",
        unitPrice: 800,
        vatCategory: "S",
        vatRate: 15,
      }),
    },
    [201],
  )
).body;
const today = new Date().toISOString().slice(0, 10);
const expiry = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const line = {
  id: randomUUID(),
  description: item.name,
  quantity: 1,
  unitCode: item.unitCode,
  unitPrice: item.unitPrice,
  discount: 0,
  vatCategory: item.vatCategory,
  vatRate: item.vatRate,
};
const quote = (
  await call(
    "/api/quotations",
    {
      method: "POST",
      body: JSON.stringify({
        customerId: customer.id,
        issueDate: today,
        expiryDate: expiry,
        lines: [line],
        notes: "HTTP smoke quotation",
        terms: "Valid for 14 days",
      }),
    },
    [201],
  )
).body;
await call(`/api/quotations/${quote.id}`, {
  method: "POST",
  body: JSON.stringify({ action: "transition", status: "SENT" }),
});
await call(`/api/quotations/${quote.id}`, {
  method: "POST",
  body: JSON.stringify({ action: "transition", status: "ACCEPTED" }),
});
const invoice = (
  await call(`/api/quotations/${quote.id}`, {
    method: "POST",
    body: JSON.stringify({ action: "convert", kind: "STANDARD" }),
  })
).body;
const conversionRetry = (
  await call(`/api/quotations/${quote.id}`, {
    method: "POST",
    body: JSON.stringify({ action: "convert", kind: "STANDARD" }),
  })
).body;
if (conversionRetry.id !== invoice.id)
  throw new Error("Quotation conversion is not idempotent");
if (invoice.paymentTerms !== quote.terms)
  throw new Error("Quotation terms were not preserved during conversion");
const updated = (
  await call(`/api/invoices/${invoice.id}`, {
    method: "PATCH",
    body: JSON.stringify({
      customerId: customer.id,
      kind: "STANDARD",
      issueDate: today,
      supplyDate: today,
      dueDate: due,
      lines: [{ ...line, unitPrice: 1000 }],
      notes: "Persisted after conversion",
      paymentTerms: "Due in 30 days",
      quotationId: quote.id,
    }),
  })
).body;
if (updated.total !== 1150 || updated.notes !== "Persisted after conversion")
  throw new Error("Draft update did not persist exact totals and notes");
const issued = (
  await call(`/api/invoices/${invoice.id}`, {
    method: "POST",
    body: JSON.stringify({ action: "issue-sandbox" }),
  })
).body;
const archive = await call(`/api/invoices/${invoice.id}/xml`);
if (
  !archive.text.includes(
    '<cbc:InvoiceTypeCode name="0100000">388</cbc:InvoiceTypeCode>',
  )
)
  throw new Error(
    "Invoice archive does not contain the expected Saudi invoice type code",
  );
const archiveHash = createHash("sha256").update(archive.text).digest("hex");
if (archiveHash !== issued.xmlHash)
  throw new Error("Archived XML does not match its persisted raw-byte hash");
await call(
  "/api/payments",
  {
    method: "POST",
    body: JSON.stringify({
      invoiceId: invoice.id,
      amount: 100,
      method: "BANK_TRANSFER",
      reference: `SMOKE-${stamp}`,
      paidAt: new Date().toISOString(),
    }),
  },
  [201],
);
const note = (
  await call(
    `/api/invoices/${invoice.id}`,
    {
      method: "POST",
      body: JSON.stringify({
        action: "create-note",
        type: "CREDIT_NOTE",
        reason: "End-to-end correction test",
      }),
    },
    [201],
  )
).body;
const issuedNote = (
  await call(`/api/invoices/${note.id}`, {
    method: "POST",
    body: JSON.stringify({ action: "issue-sandbox" }),
  })
).body;
const noteArchive = await call(`/api/invoices/${note.id}/xml`);
if (
  !noteArchive.text.includes(
    '<cbc:InvoiceTypeCode name="0100000">381</cbc:InvoiceTypeCode>',
  )
)
  throw new Error(
    "Credit note does not use the Saudi Invoice vocabulary and type code 381",
  );
const firstChainHash = createHash("sha256")
  .update(archive.text)
  .digest("base64");
if (
  issuedNote.counter !== issued.counter + 1 ||
  issuedNote.previousHash !== firstChainHash
)
  throw new Error(
    "Counter or local previous-hash chain did not advance atomically",
  );
await call(`/api/invoices/${invoice.id}`, { method: "DELETE" }, [409]);
await call(
  "/api/payments",
  {
    method: "POST",
    body: JSON.stringify({
      invoiceId: note.id,
      amount: 1,
      method: "BANK_TRANSFER",
      reference: "INVALID-CREDIT-COLLECTION",
      paidAt: new Date().toISOString(),
    }),
  },
  [409],
);
await call(
  `/api/invoices/${invoice.id}`,
  { method: "POST", body: JSON.stringify({ action: "unsupported" }) },
  [422],
);
await call("/api/compliance/validate", { method: "POST", body: "{}" }, [422]);
const final = (await call("/api/workspace")).body;
const finalCustomer = final.customers.find((entry) => entry.id === customer.id);
if (!finalCustomer || finalCustomer.outstanding !== -100)
  throw new Error(
    `Signed receivable calculation is wrong: ${finalCustomer?.outstanding}`,
  );

console.log(
  JSON.stringify(
    {
      routes: "ok",
      customer: customer.id,
      item: item.id,
      quotation: quote.id,
      invoice: {
        id: issued.id,
        status: issued.status,
        counter: issued.counter,
        paid: 100,
      },
      creditNote: {
        id: issuedNote.id,
        status: issuedNote.status,
        counter: issuedNote.counter,
      },
      archiveHashMatches: true,
      conversionIdempotent: true,
      issuedMutationBlocked: true,
      creditPaymentBlocked: true,
      signedOutstanding: finalCustomer.outstanding,
    },
    null,
    2,
  ),
);
