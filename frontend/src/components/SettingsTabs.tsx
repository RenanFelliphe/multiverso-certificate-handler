"use client";

// Tabs of Configurações (opened from the profile menu): the user's own
// account, then — for the owner — the system settings.

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMe } from "@/lib/auth";

const TABS: { href: string; label: string; ownerOnly?: boolean }[] = [
  { href: "/configuracoes", label: "Conta" },
  { href: "/configuracoes/usuarios", label: "Usuários", ownerOnly: true },
  { href: "/configuracoes/listas", label: "Listas", ownerOnly: true },
  { href: "/configuracoes/registro", label: "Registro de ações", ownerOnly: true },
  { href: "/configuracoes/excluidos", label: "Itens excluídos", ownerOnly: true },
];

export function SettingsTabs() {
  const me = useMe();
  const pathname = usePathname();
  const tabs = TABS.filter((t) => !t.ownerOnly || me.role === "owner");
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Configurações" className="-mt-2 flex gap-1 overflow-x-auto border-b border-ink-200">
      {tabs.map((t) => {
        const current = pathname === t.href;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={current ? "page" : undefined}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold whitespace-nowrap transition-colors ${
              current ? "border-brand-600 text-brand-700" : "border-transparent text-ink-500 hover:border-ink-300 hover:text-ink-800"
            }`}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
