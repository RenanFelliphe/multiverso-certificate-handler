"use client";

// Frame of the logged-in pages: the main menu (components/Sidebar.tsx), the
// top bar with search and account (components/Header.tsx), plus the header
// and body of an inner page.

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useGlobalSearch } from "@/components/GlobalSearch";
import { Header } from "@/components/Header";
import { MobileDrawer, Sidebar, type ToolNav } from "@/components/Sidebar";

export type { ToolSection } from "@/components/Sidebar";

export function AppShell({
  children,
  tool,
}: {
  children: ReactNode;
  /** On the tools page: the active tool and how to switch (no navigation). */
  tool?: ToolNav;
}) {
  const { openSearch, searchDialog } = useGlobalSearch();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="flex min-h-full flex-1">
      <Sidebar tool={tool} />
      <MobileDrawer tool={tool} open={menuOpen} onClose={() => setMenuOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header onSearch={openSearch} onOpenMenu={() => setMenuOpen(true)} menuOpen={menuOpen} />
        {children}
      </div>
      {searchDialog}
    </div>
  );
}

/** Header of an inner page: breadcrumbs, title, description and actions. */
export function PageHeader({
  crumbs = [],
  title,
  description,
  actions,
}: {
  crumbs?: { href: string; label: string }[];
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="border-b border-ink-200 bg-gradient-to-br from-white via-leaf-50/60 to-brand-50/60">
      <div className="mx-auto max-w-6xl px-6 py-7 sm:px-10">
        {crumbs.length > 0 && (
          <nav aria-label="Migalhas" className="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-ink-500">
            {crumbs.map((c, i) => (
              <span key={c.href} className="flex items-center gap-1.5">
                {i > 0 && <span aria-hidden>›</span>}
                <Link href={c.href} className="hover:text-brand-700 hover:underline">
                  {c.label}
                </Link>
              </span>
            ))}
          </nav>
        )}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="font-serif text-3xl text-ink-900">{title}</h1>
            {description && <div className="mt-2 max-w-3xl text-sm leading-relaxed text-ink-600">{description}</div>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>
    </header>
  );
}

export function PageBody({ children }: { children: ReactNode }) {
  return <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-6 py-8 sm:px-10">{children}</main>;
}
