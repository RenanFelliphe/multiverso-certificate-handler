"use client";

// Main menu (docs/navegacao.md §2).
//   - Desktop (≥ lg): fixed sidebar, expanded (256 px, icons and names) or
//     collapsed (68 px, icons only, the name in a tooltip). The button at
//     the foot or "[" toggles it; the choice is remembered (lib/sidebar.ts). The
//     collapsed look is pure CSS (`rail:` variant), so it doesn't flash.
//   - Mobile: the header's button (components/Header.tsx) opens it in a drawer.
// Sections fold like dropdowns (remembered too). Items the user can't use
// don't appear (owner-only settings).

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { BrandLockup } from "@/components/brand";
import { useMe } from "@/lib/auth";
import {
  RAIL_FADE,
  isGroupClosed,
  setGroupOpen,
  setSidebarCollapsed,
  useClosedGroups,
  useSidebarCollapsed,
} from "@/lib/sidebar";

export type ToolSection = "generate" | "separate" | "merge";

/** On the tools page: the active tool and how to switch (no navigation). */
export interface ToolNav {
  active: ToolSection;
  onSelect: (id: ToolSection) => void;
}

interface Entry {
  label: string;
  /** SVG path(s), 24 × 24, stroked. */
  icon: string;
  href: string;
  /** A tool of /ferramentas: switched in place when the page is open. */
  tool?: ToolSection;
  ownerOnly?: boolean;
}

const GROUPS: { title?: string; entries: Entry[] }[] = [
  {
    entries: [{ label: "Início", href: "/", icon: "M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5" }],
  },
  {
    title: "Emissão",
    entries: [
      { label: "Importar", href: "/importar", icon: "M12 4v12m0 0-4-4m4 4 4-4M4 20h16" },
      {
        label: "Lotes de assinatura",
        href: "/lotes",
        icon: "M9 12l2 2 4-4M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z",
      },
      {
        label: "Certificados",
        href: "/certificados",
        icon: "M12 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-3 2.5L8 22l4-2 4 2-1-4.5",
      },
    ],
  },
  {
    title: "Ferramentas",
    entries: [
      {
        label: "Gerar PDFs",
        href: "/ferramentas?secao=generate",
        tool: "generate",
        icon: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M12 11v6m-3-3h6",
      },
      {
        label: "Separar PDF",
        href: "/ferramentas?secao=separate",
        tool: "separate",
        icon: "M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12",
      },
      {
        label: "Agrupar PDFs",
        href: "/ferramentas?secao=merge",
        tool: "merge",
        icon: "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
      },
      {
        label: "Histórico",
        href: "/ferramentas/historico",
        icon: "M12 8v4l3 2M3.05 11a9 9 0 1 1 .5 4M3 4v5h5",
      },
    ],
  },
  {
    title: "Cadastros",
    entries: [
      {
        label: "Cursos",
        href: "/cursos",
        icon: "M4 19.5V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Zm0 0A2 2 0 0 0 6 21.5h12M8 7h6",
      },
      {
        label: "Alunos",
        href: "/alunos",
        icon: "M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1m15-9a3 3 0 1 0 0-6M21 19v-1a4 4 0 0 0-3-3.87M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
      },
      { label: "Templates", href: "/templates", icon: "M4 4h16v16H4zM8 8h8M8 12h8M8 16h4" },
    ],
  },
  {
    title: "Análise",
    entries: [
      { label: "Dashboard de cursos", href: "/dashboards/cursos", icon: "M4 20V10M10 20V4M16 20v-7M22 20H2" },
      { label: "Dashboard de alunos", href: "/dashboards/alunos", icon: "M3 20h18M7 16v-4M12 16V8M17 16v-6" },
    ],
  },
  {
    title: "Configurações",
    entries: [
      {
        label: "Usuários",
        href: "/configuracoes/usuarios",
        ownerOnly: true,
        icon: "M15 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm9-2v6m3-3h-6",
      },
      {
        label: "Listas",
        href: "/configuracoes/listas",
        ownerOnly: true,
        icon: "M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01",
      },
      {
        label: "Registro de ações",
        href: "/configuracoes/registro",
        ownerOnly: true,
        icon: "M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 7h6m-6 4h4",
      },
      {
        label: "Itens excluídos",
        href: "/configuracoes/excluidos",
        ownerOnly: true,
        icon: "M4 7h16M10 11v6M14 11v6M5 7l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M9 7V4h6v3",
      },
    ],
  },
];

export function Icon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
  );
}

/** Shows an item's name next to the collapsed sidebar (null hides it). */
type OnTip = (label: string | null, el?: HTMLElement) => void;

const tipHandlers = (label: string, onTip?: OnTip) =>
  onTip
    ? {
        onMouseEnter: (e: React.MouseEvent<HTMLElement>) => onTip(label, e.currentTarget),
        onMouseLeave: () => onTip(null),
        onFocus: (e: React.FocusEvent<HTMLElement>) => onTip(label, e.currentTarget),
        onBlur: () => onTip(null),
      }
    : {};

/** The sections: the same in the sidebar and the drawer. */
function SectionNav({
  tool,
  onNavigate,
  onTip,
  rail = false,
}: {
  tool?: ToolNav;
  /** After following a link (closes the mobile drawer). */
  onNavigate?: () => void;
  onTip?: OnTip;
  /** Collapsed desktop sidebar: every section shows its icons. */
  rail?: boolean;
}) {
  const me = useMe();
  const pathname = usePathname();
  const closed = useClosedGroups();
  const isCurrent = (entry: Entry) => {
    if (entry.tool) return tool?.active === entry.tool;
    if (entry.href === "/") return pathname === "/";
    return pathname === entry.href || pathname.startsWith(`${entry.href}/`);
  };
  const groups = GROUPS.map((g) => ({ ...g, entries: g.entries.filter((e) => !e.ownerOnly || me.role === "owner") })).filter(
    (g) => g.entries.length > 0,
  );
  const currentGroup = groups.find((g) => g.title && g.entries.some(isCurrent))?.title;

  // Arriving at a page of a closed section opens it.
  useEffect(() => {
    if (currentGroup && isGroupClosed(currentGroup)) setGroupOpen(currentGroup, true);
  }, [currentGroup, pathname]);

  return (
    <nav
      aria-label="Seções"
      onScroll={() => onTip?.(null)}
      // Scrolls without a visible bar: a bar would eat the collapsed rail's width.
      className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 pt-1 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {groups.map((group) => {
        const items = (
          <ul className="space-y-0.5">
            {group.entries.map((entry) => (
              <li key={entry.href}>
                <NavItem entry={entry} current={isCurrent(entry)} tool={tool} onNavigate={onNavigate} onTip={onTip} />
              </li>
            ))}
          </ul>
        );
        if (!group.title) return <div key="home">{items}</div>;

        const title = group.title;
        const open = !closed.includes(title);
        const hiddenCurrent = !open && currentGroup === title;
        return (
          <div key={title} className="mt-2">
            <div className="relative flex h-8 items-center">
              <button
                type="button"
                onClick={() => setGroupOpen(title, !open)}
                aria-expanded={open}
                className="flex h-full w-full items-center gap-2 rounded-lg px-3 text-[11px] font-semibold tracking-wider text-ink-400 uppercase transition-colors hover:bg-ink-100/60 hover:text-ink-700 rail:invisible"
              >
                <span className={`whitespace-nowrap ${RAIL_FADE}`}>{title}</span>
                {hiddenCurrent && <span aria-label="página atual aqui" className="h-1.5 w-1.5 rounded-full bg-brand-500" />}
                <span className={`ml-auto ${RAIL_FADE}`}>
                  <Icon d="m6 9 6 6 6-6" className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "" : "-rotate-90"}`} />
                </span>
              </button>
              <span aria-hidden className="absolute inset-x-3 top-1/2 h-px bg-ink-200 opacity-0 transition-opacity rail:opacity-100" />
            </div>
            <div
              inert={!open && !rail}
              className={`grid transition-[grid-template-rows] duration-200 ease-out rail:grid-rows-[1fr] ${
                open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
              }`}
            >
              <div className="min-h-0 overflow-hidden">{items}</div>
            </div>
          </div>
        );
      })}
    </nav>
  );
}

function NavItem({
  entry,
  current,
  tool,
  onNavigate,
  onTip,
}: {
  entry: Entry;
  current: boolean;
  tool?: ToolNav;
  onNavigate?: () => void;
  onTip?: OnTip;
}) {
  const className = `group/item relative flex h-9 w-full items-center gap-3 overflow-hidden rounded-lg px-3 text-left text-sm transition-colors ${
    current
      ? "bg-brand-50 font-semibold text-brand-900 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r-full before:bg-brand-500"
      : "font-medium text-ink-600 hover:bg-ink-100/70 hover:text-ink-900"
  }`;
  const content = (
    <>
      <Icon
        d={entry.icon}
        className={`h-5 w-5 transition-colors ${current ? "text-brand-600" : "text-ink-400 group-hover/item:text-ink-700"}`}
      />
      <span className={`truncate ${RAIL_FADE}`}>{entry.label}</span>
    </>
  );
  const common = {
    className,
    "aria-current": current ? ("page" as const) : undefined,
    ...tipHandlers(entry.label, onTip),
  };

  // On /ferramentas the tools switch in place, without navigating.
  if (entry.tool && tool) {
    const id = entry.tool;
    return (
      <button
        type="button"
        {...common}
        onClick={() => {
          tool.onSelect(id);
          onNavigate?.();
        }}
      >
        {content}
      </button>
    );
  }
  return (
    <Link href={entry.href} {...common} onClick={onNavigate}>
      {content}
    </Link>
  );
}

const isTyping = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
};

/** Desktop sidebar (≥ lg). */
export function Sidebar({ tool }: { tool?: ToolNav }) {
  const collapsed = useSidebarCollapsed();
  const [tip, setTip] = useState<{ label: string; y: number } | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "[" || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      e.preventDefault();
      setTip(null);
      setSidebarCollapsed(document.documentElement.dataset.sidebar !== "collapsed");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const onTip: OnTip = (label, el) => {
    if (!label || !el) return setTip(null);
    const rect = el.getBoundingClientRect();
    setTip({ label, y: rect.top + rect.height / 2 });
  };
  const tips = collapsed ? onTip : undefined;

  return (
    <aside
      aria-label="Menu principal"
      className="sticky top-0 z-30 hidden h-screen w-64 shrink-0 flex-col border-r border-ink-200/80 bg-gradient-to-b from-white via-white to-brand-50/60 transition-[width] duration-200 ease-[cubic-bezier(0.2,0,0,1)] lg:flex rail:w-[68px]"
    >
      <Link
        href="/"
        aria-label="Início — Central de Certificados"
        className="flex h-16 shrink-0 items-center gap-3 overflow-hidden px-3.5"
      >
        <BrandLockup fade={RAIL_FADE} />
      </Link>

      <SectionNav tool={tool} onTip={tips} rail={collapsed} />

      <div className="shrink-0 border-t border-ink-200/70 p-3">
        <button
          type="button"
          onClick={() => {
            setTip(null);
            setSidebarCollapsed(!collapsed);
          }}
          {...tipHandlers("Expandir menu ( [ )", tips)}
          aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
          aria-expanded={!collapsed}
          className="flex h-9 w-full items-center gap-3 overflow-hidden rounded-lg px-3 text-left text-sm font-medium text-ink-500 transition-colors hover:bg-ink-100/70 hover:text-ink-800"
        >
          <Icon d="m11 17-5-5 5-5M18 17l-5-5 5-5" className="h-5 w-5 transition-transform duration-200 rail:rotate-180" />
          <span className={`flex-1 whitespace-nowrap ${RAIL_FADE}`}>Recolher menu</span>
          <kbd className={`rounded border border-ink-200 bg-white px-1.5 text-[10px] font-semibold text-ink-400 ${RAIL_FADE}`}>[</kbd>
        </button>
      </div>

      {collapsed && tip && (
        <div
          role="tooltip"
          style={{ top: tip.y }}
          className="pointer-events-none fixed left-[76px] z-50 -translate-y-1/2 rounded-md bg-ink-900 px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap text-white shadow-lg"
        >
          {tip.label}
        </div>
      )}
    </aside>
  );
}

/** The menu on small screens (< lg), opened from the header. */
export function MobileDrawer({ tool, open, onClose }: { tool?: ToolNav; open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  return (
    <>
      <div
        aria-hidden
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-ink-900/40 transition-opacity duration-200 lg:hidden ${
          open ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        inert={!open}
        className={`fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col bg-gradient-to-b from-white via-white to-brand-50/60 shadow-xl transition-transform duration-200 ease-[cubic-bezier(0.2,0,0,1)] lg:hidden ${
          open ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="flex h-16 shrink-0 items-center justify-between pr-3 pl-3.5">
          <Link href="/" onClick={onClose} className="flex items-center gap-3">
            <BrandLockup />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar menu"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-100"
          >
            <Icon d="M6 6l12 12M18 6 6 18" />
          </button>
        </div>
        <SectionNav tool={tool} onNavigate={onClose} />
      </div>
    </>
  );
}
