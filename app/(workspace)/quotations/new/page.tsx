import { Suspense } from "react";
import { QuotationForm } from "@/components/quotation-form";

export default function NewQuotationPage() {
  return (
    <Suspense
      fallback={
        <div className="page">
          <div className="skeleton large-skeleton" />
        </div>
      }
    >
      <QuotationForm />
    </Suspense>
  );
}
