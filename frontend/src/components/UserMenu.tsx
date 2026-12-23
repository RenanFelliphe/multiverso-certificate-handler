"use client";

// The logged-in user, at the right of the header: avatar, name and level;
// a click opens "Configurações" (account, and system settings for the
// owner) and "Sair".

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth, useMe } from "@/lib/auth";

function initials(name: string) {
  const words = name.trim().split(/[\s@.]+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0][0];
  const last = words.length > 1 ? words[words.length - 1][0] : "";
  return (first + last).toUpperCase();
}

export function UserMenu() {
  const me = useMe();
  const { signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const name = me.name || me.email || "Usuário";
  const role = me.role === "owner" ? "Owner" : "Admin";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const itemClass = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-ink-700 transition-colors hover:bg-ink-100/70";

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Conta de ${name}`}
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-2.5 rounded-full py-1 pr-2 pl-1 transition-colors hover:bg-ink-100/70 sm:pr-3 ${open ? "bg-ink-100/70" : ""}`}
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-leaf-500 to-brand-600 text-xs font-bold text-white shadow-sm">
          {initials(name)}
        </span>
        <span className="hidden max-w-40 min-w-0 text-left leading-tight sm:block">
          <span className="block truncate text-sm font-semibold text-ink-800">{name}</span>
          <span className="block text-[10px] font-semibold tracking-wider text-ink-400 uppercase">{role}</span>
        </span>
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className={`hidden h-4 w-4 shrink-0 text-ink-400 transition-transform duration-200 sm:block ${open ? "rotate-180" : ""}`}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div role="menu" className="absolute top-full right-0 z-50 mt-2 w-64 rounded-xl border border-ink-200 bg-white p-1.5 shadow-lg">
          <div className="border-b border-ink-100 px-3 pt-1.5 pb-2.5">
            <p className="truncate text-sm font-semibold text-ink-900">{name}</p>
            {me.email && me.email !== name && <p className="truncate text-xs text-ink-500">{me.email}</p>}
            <p className="mt-1 text-[11px] font-semibold tracking-wider text-brand-600 uppercase">{role}</p>
          </div>
          <div className="pt-1.5">
            <Link role="menuitem" href="/configuracoes" onClick={() => setOpen(false)} className={itemClass}>
              <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 text-ink-400" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M10.3 4.3c.4-1.7 3-1.7 3.4 0a1.7 1.7 0 0 0 2.6 1.1c1.5-.9 3.3.8 2.4 2.4a1.7 1.7 0 0 0 1 2.5c1.8.5 1.8 3 0 3.4a1.7 1.7 0 0 0-1 2.6c.9 1.5-.9 3.3-2.4 2.4a1.7 1.7 0 0 0-2.6 1c-.4 1.8-3 1.8-3.4 0a1.7 1.7 0 0 0-2.5-1c-1.6.9-3.3-.9-2.4-2.4a1.7 1.7 0 0 0-1.1-2.6c-1.7-.4-1.7-3 0-3.4a1.7 1.7 0 0 0 1.1-2.5c-.9-1.6.8-3.3 2.4-2.4a1.7 1.7 0 0 0 2.5-1.1ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z"
                />
              </svg>
              Configurações
            </Link>
            <button role="menuitem" type="button" onClick={() => void signOut()} className={itemClass}>
              <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 text-ink-400" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 17l5-5-5-5M20 12H9M12 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6" />
              </svg>
              Sair
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
