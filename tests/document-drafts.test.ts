import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("keeps unfinished documents across process restarts without inventing customers or issuing them", () => {
  const directory = mkdtempSync(join(tmpdir(), "fatoora-drafts-"));
  const database = join(directory, "drafts.db");
  const run = (script: string) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          "--conditions=react-server",
          "--import",
          "tsx",
          "--input-type=module",
          "--eval",
          script,
        ],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            FATOORA_DB_PATH: database,
            FATOORA_DATABASE_URL: "",
            TURSO_DATABASE_URL: "",
            NODE_ENV: "production",
            FATOORA_DEMO_SEED: "false",
          },
          encoding: "utf8",
        },
      ).trim(),
    );
  const imports = `
    const dbModule = await import('./lib/db.ts');
    const repository = dbModule.repository ?? dbModule.default.repository;
    const schemaModule = await import('./lib/schemas.ts');
    const schemas = schemaModule.default ?? schemaModule;
  `;
  try {
    const created = run(String.raw`${imports}
      const quote = repository.quotations.create(schemas.quotationSchema.parse({ notes: '  Waiting for plate number\n' }));
      const invoice = repository.invoices.create(schemas.invoiceSchema.parse({ customerId: '', issueDate: '', lines: [] }));
      const updated = repository.invoices.updateDraft(invoice.id, schemas.invoiceSchema.parse({
        customerId: '', issueDate: '', supplyDate: '', dueDate: '',
        lines: [{ id: 'unfinished', description: '  Brake work\n', quantity: 0, unitPrice: 0, discount: 10, vatCategory: 'E', vatRate: 0 }],
      }));
      let blockedIssue = false, blockedSend = false;
      try { repository.invoices.issueSandbox(invoice.id); } catch { blockedIssue = true; }
      try { repository.quotations.transition(quote.id, 'SENT'); } catch { blockedSend = true; }
      console.log(JSON.stringify({ invoiceId: updated.id, quoteId: quote.id, blockedIssue, blockedSend }));
    `);
    expect(created.blockedIssue).toBe(true);
    expect(created.blockedSend).toBe(true);
    const restored = run(String.raw`${imports}
      const invoice = repository.invoices.get(${JSON.stringify(created.invoiceId)});
      const quote = repository.quotations.get(${JSON.stringify(created.quoteId)});
      console.log(JSON.stringify({
        customers: repository.customers.list().length,
        invoiceCustomerId: invoice.customerId, customerLabel: invoice.customer.name,
        invoiceDate: invoice.issueDate, description: invoice.lines[0].description,
        quantity: invoice.lines[0].quantity, discount: invoice.lines[0].discount,
        invoiceStatus: invoice.status, quoteStatus: quote.status, quoteLines: quote.lines.length, quoteNotes: quote.notes,
      }));
    `);
    expect(restored).toEqual({
      customers: 0,
      invoiceCustomerId: "",
      customerLabel: "Customer not added",
      invoiceDate: "",
      description: "  Brake work\n",
      quantity: 0,
      discount: 10,
      invoiceStatus: "DRAFT",
      quoteStatus: "DRAFT",
      quoteLines: 0,
      quoteNotes: "  Waiting for plate number\n",
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}, 20_000);
