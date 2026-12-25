import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("SQLite repository smoke workflow", () => {
  it("boots a fresh database and completes quotation, invoice, QR, payment, note, and immutability flows", () => {
    const directory = mkdtempSync(join(tmpdir(), "invoicing-repo-"));
    const database = join(directory, "workspace.db");
    const script = `
      const module=await import('./lib/db.ts');
      const dates=await import('./lib/business-date.ts');
      const repository=module.repository ?? module.default.repository;
      const workspaceSnapshot=module.workspaceSnapshot ?? module.default.workspaceSnapshot;
      const riyadhDate=dates.riyadhDate ?? dates.default.riyadhDate;
      const addCalendarDays=dates.addCalendarDays ?? dates.default.addCalendarDays;
      const today=riyadhDate();
      const in14=addCalendarDays(today,14);
      const in30=addCalendarDays(today,30);
      const initial=workspaceSnapshot();
      if(initial.customers.length!==3||initial.items.length!==3||initial.invoices.length!==1)throw new Error('seed failed');
      const customer=initial.customers[0];
      const input={customerId:customer.id,kind:'STANDARD',issueDate:today,supplyDate:today,dueDate:in30,lines:[{id:'line-smoke',description:'Repository smoke service',quantity:1,unitCode:'PCE',unitPrice:100,discount:0,vatCategory:'S',vatRate:15}],notes:'first',paymentTerms:'Due in 30 days'};
      const quotation=repository.quotations.create({customerId:customer.id,issueDate:today,expiryDate:in14,lines:input.lines,notes:'direct conversion',terms:'Due in 30 days'});
      const converted=repository.quotations.convert(quotation.id,'STANDARD');
      if(converted.quotationId!==quotation.id||repository.quotations.get(quotation.id)?.status!=='CONVERTED')throw new Error('direct quotation conversion failed');
      const draft=repository.invoices.create(input);
      const updated=repository.invoices.updateDraft(draft.id,{...input,notes:'updated'});
      if(updated.notes!=='updated')throw new Error('draft update failed');
      repository.organisation.update({...initial.organisation,name:'Northstar Updated Display Name'});
      const issued=repository.invoices.issueSandbox(draft.id);
      if(!issued.immutableAt||issued.status!=='SANDBOX_ISSUED'||issued.counter!==1)throw new Error('sandbox issue failed');
      if(!issued.qrBase64)throw new Error('issued invoice missing QR code');
      if(issued.seller.name!==draft.seller.name||!issued.archivedXml.includes(draft.seller.name))throw new Error('seller snapshot drifted during issuance');
      const payment=repository.payments.create(issued.id,15,'BANK_TRANSFER','SMOKE-REF',new Date().toISOString());
      if(payment.amount!==15||repository.invoices.get(issued.id)?.paidAmount!==15)throw new Error('payment failed');
      const reversed=repository.payments.reverse(payment.id,'Entered in error');
      if(reversed.amount!==-15||repository.invoices.get(issued.id)?.paidAmount!==0)throw new Error('payment reversal failed');
      const creditNote=repository.invoices.createNote(issued.id,'CREDIT_NOTE','Commercial adjustment');
      if(creditNote.documentType!=='CREDIT_NOTE'||creditNote.originalInvoiceNumber!==issued.number)throw new Error('credit note creation failed');
      let immutable=false;
      try { repository.invoices.updateDraft(issued.id,input); } catch { immutable=true; }
      if(!immutable)throw new Error('issued document mutated');
      const tinyRejected=(()=>{try{repository.payments.create(issued.id,.004,'BANK_TRANSFER','TINY',new Date().toISOString());return false}catch{return true}})();
      console.log(JSON.stringify({customers:initial.customers.length,converted:converted.kind,issued:issued.status,hasQr:Boolean(issued.qrBase64),payment:payment.amount,reversed:reversed.amount,creditNote:creditNote.documentType,immutable,tinyRejected}));
    `;
    try {
      const output = execFileSync(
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
          env: { ...process.env, FATOORA_DB_PATH: database, NODE_ENV: "test" },
          encoding: "utf8",
        },
      );
      expect(JSON.parse(output.trim())).toEqual({
        customers: 3,
        converted: "STANDARD",
        issued: "SANDBOX_ISSUED",
        hasQr: true,
        payment: 15,
        reversed: -15,
        creditNote: "CREDIT_NOTE",
        immutable: true,
        tinyRejected: true,
      });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }, 20_000);
});
