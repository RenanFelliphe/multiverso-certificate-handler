"use client";

import Link from "next/link";
import { useAuth, useMe } from "@/lib/auth";

/** Name and level of the logged-in user, with "Minha conta" and "Sair". */
export function UserMenu() {
  const me = useMe();
  const { signOut } = useAuth();
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-ink-800">{me.name || me.email}</p>
        <p className="text-[11px] font-semibold tracking-wider text-ink-400 uppercase">
          {me.role === "owner" ? "Owner" : "Admin"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-xs font-semibold">
        <Link href="/conta" className="text-brand-700 hover:underline">
          Minha conta
        </Link>
        <button type="button" onClick={() => void signOut()} className="text-ink-500 hover:text-ink-800 hover:underline">
          Sair
        </button>
      </div>
    </div>
  );
}
