"use client";

// Top bar of the logged-in pages, above the content: the global search and
// the user's menu. On small screens also the button of the menu (drawer)
// and the brand, since the sidebar is hidden there.

import Link from "next/link";
import { BrandLockup } from "@/components/brand";
import { Icon } from "@/components/Sidebar";
import { UserMenu } from "@/components/UserMenu";

const SEARCH_ICON = "m21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z";

export function Header({ onSearch, onOpenMenu, menuOpen }: { onSearch: () => void; onOpenMenu: () => void; menuOpen: boolean }) {
  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-2 border-b border-ink-200/80 bg-white/85 px-2 backdrop-blur sm:gap-4 sm:px-4 lg:px-6">
      <button
        type="button"
        onClick={onOpenMenu}
        aria-label="Abrir menu"
        aria-expanded={menuOpen}
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-600 hover:bg-ink-100 lg:hidden"
      >
        <Icon d="M4 6h16M4 12h16M4 18h16" />
      </button>
      <Link href="/" aria-label="Início" className="flex shrink-0 items-center gap-2.5 lg:hidden">
        <BrandLockup />
      </Link>

      <button
        type="button"
        onClick={onSearch}
        aria-label="Buscar"
        className="ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-ink-600 hover:bg-ink-100 md:hidden"
      >
        <Icon d={SEARCH_ICON} />
      </button>
      <button
        type="button"
        onClick={onSearch}
        className="hidden h-10 w-full max-w-md items-center gap-3 rounded-xl border border-ink-200 bg-ink-50/70 px-3.5 text-left text-sm text-ink-400 transition-colors hover:border-brand-300 hover:bg-white hover:text-ink-600 md:ml-auto md:flex lg:ml-0"
      >
        <Icon d={SEARCH_ICON} className="h-[18px] w-[18px]" />
        <span className="flex-1 truncate">Buscar aluno, curso, edição ou código…</span>
        <kbd className="rounded border border-ink-200 bg-white px-1.5 text-[10px] font-semibold whitespace-nowrap text-ink-400">Ctrl K</kbd>
      </button>

      <div className="shrink-0 lg:ml-auto">
        <UserMenu />
      </div>
    </header>
  );
}
