"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  AuditRecord,
  CatalogItem,
  CustomerRecord,
  EgsState,
  InvoiceRecord,
  PaymentRecord,
  QuotationRecord,
} from "@/lib/product-types";
import type { Party } from "@/lib/types";
import { isStaticExport } from "@/lib/demo-mode";
import {
  browserWorkspaceFetch,
  resetBrowserDemoWorkspace,
} from "@/lib/browser-store";

export interface WorkspaceSnapshot {
  storage: { mode: "local" | "shared"; durable: boolean };
  customers: CustomerRecord[];
  items: CatalogItem[];
  quotations: QuotationRecord[];
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
  audit: AuditRecord[];
  egs: EgsState;
  organisation: Party;
}

interface ProductContextValue {
  data: WorkspaceSnapshot | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  mutate: <T>(url: string, init?: RequestInit) => Promise<T>;
  resetDemo: () => Promise<void>;
}

const ProductContext = createContext<ProductContextValue | null>(null);

export function ProductProvider({ children }: { children: React.ReactNode }) {
  const [data, setData] = useState<WorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const refreshId = useRef(0);

  const refresh = useCallback(async () => {
    const requestId = ++refreshId.current;
    try {
      setError(null);
      const body = isStaticExport()
        ? await browserWorkspaceFetch<WorkspaceSnapshot>("/api/workspace")
        : await (async () => {
            const response = await fetch("/api/workspace", {
              cache: "no-store",
            });
            const json = await response.json().catch(() => ({}));
            if (!response.ok)
              throw new Error(json.error || "Could not load the workspace");
            return json as WorkspaceSnapshot;
          })();
      if (requestId === refreshId.current) setData(body);
    } catch (reason) {
      if (requestId === refreshId.current)
        setError(
          reason instanceof Error
            ? reason.message
            : "Could not load the workspace",
        );
    } finally {
      if (requestId === refreshId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const mutate = useCallback(
    async <T,>(url: string, init: RequestInit = {}) => {
      if (isStaticExport()) {
        const value = await browserWorkspaceFetch<T>(url, init);
        await refresh();
        return value;
      }
      const response = await fetch(url, {
        ...init,
        headers: {
          "Content-Type": "application/json",
          ...(init.headers || {}),
        },
      });
      if (!response.ok) {
        const body = await response
          .json()
          .catch(() => ({ error: "Request failed" }));
        const issueSummary = Array.isArray(body.issues)
          ? body.issues
              .slice(0, 4)
              .map(
                (issue: { path?: string; message?: string }) =>
                  `${issue.path || "request"}: ${issue.message || "Invalid value"}`,
              )
              .join(" · ")
          : "";
        throw new Error(
          issueSummary
            ? `${body.error || "Validation failed"}: ${issueSummary}`
            : body.error || "Request failed",
        );
      }
      const value = response.status === 204 ? undefined : await response.json();
      await refresh();
      return value as T;
    },
    [refresh],
  );

  const resetDemo = useCallback(async () => {
    resetBrowserDemoWorkspace();
    await refresh();
  }, [refresh]);

  const value = useMemo(
    () => ({ data, loading, error, refresh, mutate, resetDemo }),
    [data, loading, error, refresh, mutate, resetDemo],
  );

  if (!loading && error && !data) {
    return (
      <ProductContext.Provider value={value}>
        <main className="standalone-state">
          <section role="alert">
            <span className="standalone-mark">ف</span>
            <p className="state-code">WORKSPACE UNAVAILABLE</p>
            <h1>Invoicing could not load its data</h1>
            <p>{error}</p>
            <button className="button primary" onClick={() => void refresh()}>
              Try again
            </button>
          </section>
        </main>
      </ProductContext.Provider>
    );
  }

  return (
    <ProductContext.Provider value={value}>{children}</ProductContext.Provider>
  );
}

export function useProduct() {
  const value = useContext(ProductContext);
  if (!value) throw new Error("useProduct must be used inside ProductProvider");
  return value;
}
