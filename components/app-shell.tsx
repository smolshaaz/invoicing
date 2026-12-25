"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { clsx } from "clsx";
import {
  Cube,
  FileText,
  LayoutDashboard,
  Menu,
  Plus,
  ReceiptText,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from "@/lib/icons";
import { useProduct } from "./product-context";
import { DemoCornerCta } from "./demo-corner-cta";
import { isDemoMode, isStaticExport } from "@/lib/demo-mode";

const primaryNav = [
  { label: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { label: "Quotations", href: "/quotations", icon: FileText },
  { label: "Invoices", href: "/invoices", icon: ReceiptText },
];

const directoryNav = [
  { label: "Customers", href: "/customers", icon: Users },
  { label: "Catalogue", href: "/items", icon: Cube },
  { label: "ZATCA Phase 2", href: "/compliance", icon: ShieldCheck },
];

const mobileNav = [
  { label: "Overview", href: "/dashboard", icon: LayoutDashboard },
  { label: "Quotations", href: "/quotations", icon: FileText },
  { label: "Invoices", href: "/invoices", icon: ReceiptText },
  { label: "ZATCA", href: "/compliance", icon: ShieldCheck },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { data, error, refresh } = useProduct();
  const [open, setOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [search, setSearch] = useState("");
  const [searching, setSearching] = useState(false);
  const demo = isDemoMode();

  useEffect(() => {
    if (!window.location.hash) window.scrollTo({ top: 0, behavior: "instant" });
  }, [path]);

  useEffect(() => {
    try {
      setSidebarCollapsed(
        localStorage.getItem("invoicing-sidebar-collapsed") === "true",
      );
    } catch {
      /* Navigation works without localStorage. */
    }
  }, []);

  function toggleSidebar() {
    const collapsed = !sidebarCollapsed;
    setSidebarCollapsed(collapsed);
    try {
      localStorage.setItem("invoicing-sidebar-collapsed", String(collapsed));
    } catch {
      /* Ignore storage error. */
    }
  }

  const results = [
    ...(data?.invoices || []).map((i) => ({
      label: i.number,
      detail: `${i.documentType.replaceAll("_", " ")} · ${i.customer.name}`,
      href: `/invoices/view?id=${encodeURIComponent(i.id)}`,
    })),
    ...(data?.quotations || []).map((q) => ({
      label: q.number,
      detail: `Quotation · ${q.customer.name}`,
      href: `/quotations/view?id=${encodeURIComponent(q.id)}`,
    })),
    ...(data?.customers || []).map((c) => ({
      label: c.name,
      detail: c.vatNumber ? `VAT ${c.vatNumber}` : c.email || "Customer",
      href: `/customers/view?id=${encodeURIComponent(c.id)}`,
    })),
  ]
    .filter((r) =>
      `${r.label} ${r.detail}`.toLowerCase().includes(search.toLowerCase()),
    )
    .slice(0, 8);

  const renderNavItem = (entry: (typeof primaryNav)[number]) => {
    const Icon = entry.icon;
    const active = path === entry.href || path.startsWith(entry.href + "/");
    return (
      <Link
        className={clsx("nav-link", active && "active")}
        key={entry.href}
        href={entry.href}
        onClick={() => setOpen(false)}
        aria-current={active ? "page" : undefined}
      >
        <Icon size={21} weight={active ? "fill" : "regular"} />
        <span>{entry.label}</span>
      </Link>
    );
  };

  return (
    <div
      className={clsx(
        "app-shell workshop-shell",
        sidebarCollapsed && "sidebar-collapsed",
      )}
    >
      <a className="skip-link" href="#workspace-main">
        Skip to content
      </a>
      <aside
        id="workspace-sidebar"
        className={clsx("sidebar", open && "mobile-open")}
      >
        <div className="brand-row">
          <Link className="brand" href="/dashboard">
            <span className="brand-mark">ف</span>
            <span>Invoicing</span>
          </Link>
          <button
            className="mobile-close icon-button"
            onClick={() => setOpen(false)}
            aria-label="Close menu"
          >
            <X size={22} />
          </button>
        </div>
        <p className="workshop-name">
          {data?.organisation.name || "Your company"}
        </p>
        <nav className="primary-nav" aria-label="Main menu">
          {primaryNav.map(renderNavItem)}
          <div className="nav-space" />
          {directoryNav.map(renderNavItem)}
        </nav>
        <div className="sidebar-footer">
          <Link
            className={clsx(
              "nav-link",
              (path === "/settings" ||
                path === "/organisation" ||
                path === "/audit" ||
                path.startsWith("/reports/")) &&
                "active",
            )}
            href="/settings"
            onClick={() => setOpen(false)}
          >
            <Settings size={21} />
            Settings &amp; reports
          </Link>
          <p className="workspace-mode">
            {isStaticExport()
              ? "Browser sandbox (local)"
              : demo
                ? "Public testing sandbox"
                : data?.storage?.mode === "shared"
                  ? "Shared database"
                  : "Local database"}
          </p>
        </div>
      </aside>
      {open && (
        <button
          className="mobile-overlay"
          aria-label="Close menu"
          onClick={() => setOpen(false)}
        />
      )}
      <div className="app-main">
        {demo && (
          <div className="demo-sandbox-strip" role="status">
            <span>
              <strong>Testing sandbox only</strong> —{" "}
              {isStaticExport()
                ? "runs entirely in your browser (localStorage + client PDF & UBL 2.1 XML + QR). "
                : "wired to ZATCA's Developer Portal for evaluation. "}
              Generated PDFs and previews carry a DEMO watermark and are not
              legal tax invoices.
            </span>
          </div>
        )}
        <header className="topbar">
          <button
            type="button"
            className="desktop-sidebar-toggle icon-button"
            onClick={toggleSidebar}
            aria-label={sidebarCollapsed ? "Open sidebar" : "Hide sidebar"}
            title={sidebarCollapsed ? "Open sidebar" : "Hide sidebar"}
            aria-expanded={!sidebarCollapsed}
            aria-controls="workspace-sidebar"
          >
            <Menu size={23} />
          </button>
          <button
            className="mobile-menu icon-button"
            onClick={() => setOpen(!open)}
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="workspace-sidebar"
          >
            <Menu size={23} />
          </button>
          <div className="workshop-search">
            <label className="search-field">
              <Search size={19} aria-hidden="true" />
              <input
                className="search-input"
                type="search"
                aria-label="Search quotations, invoices, and customers"
                placeholder="Search quotations, invoices, or customers"
                value={search}
                onFocus={() => setSearching(true)}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setSearching(false)}
              />
              {search && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="Clear search"
                  onClick={() => setSearch("")}
                >
                  <X size={18} />
                </button>
              )}
            </label>
            {searching && search && (
              <div className="workshop-search-results">
                {results.map((r) => (
                  <Link
                    key={r.href}
                    href={r.href}
                    onClick={() => {
                      setSearching(false);
                      setSearch("");
                    }}
                  >
                    <strong>{r.label}</strong>
                    <small>{r.detail}</small>
                  </Link>
                ))}
                {!results.length && (
                  <p>No matches. Try a document number or customer name.</p>
                )}
                <button
                  className="text-link"
                  onClick={() => setSearching(false)}
                >
                  Close search
                </button>
              </div>
            )}
          </div>
          <div className="topbar-actions">
            <Link className="button secondary" href="/quotations/new">
              <Plus size={16} /> New quote
            </Link>
            <Link className="button primary topbar-add" href="/invoices/new">
              <Plus size={16} /> New invoice
            </Link>
          </div>
        </header>
        {error && (
          <div className="refresh-warning" role="alert">
            The latest records could not load. Your saved records are still
            shown. <button onClick={() => void refresh()}>Try again</button>
            <small>{error}</small>
          </div>
        )}
        <main id="workspace-main">{children}</main>
      </div>
      <nav className="mobile-bottom-nav" aria-label="Quick navigation">
        {mobileNav.map(renderNavItem)}
      </nav>
      <DemoCornerCta />
    </div>
  );
}

export function PageHeader({
  title,
  description,
  primaryHref,
  primaryLabel,
  secondary,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  primaryHref?: string;
  primaryLabel?: string;
  secondary?: React.ReactNode;
}) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="page-actions">
        {secondary}
        {primaryHref && (
          <Link className="button primary" href={primaryHref}>
            <Plus size={16} />
            {primaryLabel}
          </Link>
        )}
      </div>
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  return (
    <span
      className={clsx("status-pill", status.toLowerCase().replaceAll("_", "-"))}
    >
      {status.replaceAll("_", " ")}
    </span>
  );
}
