import { Suspense } from "react";
import { InvoiceForm } from "@/components/invoice-form";

export default function NewInvoicePage() {
  return (
    <Suspense
      fallback={
        <div className="page">
          <div className="skeleton large-skeleton" />
        </div>
      }
    >
      <InvoiceForm />
    </Suspense>
  );
}
