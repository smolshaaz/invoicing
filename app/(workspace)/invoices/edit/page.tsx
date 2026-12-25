"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { InvoiceForm } from "@/components/invoice-form";

function EditInvoiceContent() {
  const params = useSearchParams();
  const id = params.get("id") || undefined;
  return <InvoiceForm invoiceId={id} />;
}

export default function EditInvoicePage() {
  return (
    <Suspense
      fallback={
        <div className="page">
          <div className="skeleton large-skeleton" />
        </div>
      }
    >
      <EditInvoiceContent />
    </Suspense>
  );
}
