"use client";

// Fixed sidebar with the system's sections (docs/navegacao.md §2). On
// small screens it becomes a top bar with a scrollable menu. Items the
// user can't use don't appear (owner-only settings).

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Logo, MountainArt, PARTNERS } from "@/components/brand";
import { GlobalSearch } from "@/components/GlobalSearch";
import { UserMenu } from "@/components/UserMenu";
import { useMe } from "@/lib/auth";

export type ToolSection = "generate" | "separate" | "merge";

export const TOOLS: { id: ToolSection; label: string; hint: string; step: string }[] = [
  { id: "generate", step: "01", label: "Gerar PDFs", hint: "Do banco ou de uma planilha" },
  { id: "separate", step: "02", label: "Separar PDF", hint: "Retorno Certisign e outros" },
  { id: "merge", step: "+", label: "Agrupar PDFs", hint: "Juntar vários em um" },
];

interface NavLink {
  href: string;
  label: string;
  hint: string;
  icon: ReactNode;
  ownerOnly?: boolean;
}

const icon = (d: string) => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.8}>
    <path strokeLinecap="round" strokeLinejoin="round" d={d} />
  </svg>
);

const ISSUING: NavLink[] = [
  {
    href: "/importar",
    label: "Importar",
    hint: "Planilha → certificados pendentes",
    icon: icon("M12 4v12m0 0-4-4m4 4 4-4M4 20h16"),
  },
  {
    href: "/lotes",
    label: "Lotes de assinatura",
    hint: "PDF para o Certisign e retorno",
    icon: icon("M9 12l2 2 4-4M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"),
  },
  {
    href: "/certificados",
    label: "Certificados",
    hint: "Todos, com filtros",
    icon: icon("M12 15a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-3 2.5L8 22l4-2 4 2-1-4.5"),
  },
];

const HOME: NavLink = {
  href: "/",
  label: "Início",
  hint: "Pendências e atalhos",
  icon: icon("M3 11l9-8 9 8M5 9.5V21h5v-6h4v6h5V9.5"),
};

const ANALYSIS: NavLink[] = [
  {
    href: "/dashboards/cursos",
    label: "Dashboard de cursos",
    hint: "Metas, conclusão, distribuição",
    icon: icon("M4 20V10M10 20V4M16 20v-7M22 20H2"),
  },
  {
    href: "/dashboards/alunos",
    label: "Dashboard de alunos",
    hint: "Novos, perfil, horas",
    icon: icon("M3 20h18M7 16v-4M12 16V8M17 16v-6"),
  },
];

const HISTORY: NavLink = {
  href: "/ferramentas/historico",
  label: "Histórico",
  hint: "Execuções (arquivos por 7 dias)",
  icon: icon("M12 8v4l3 2M3.05 11a9 9 0 1 1 .5 4M3 4v5h5"),
};

const REGISTRATION: NavLink[] = [
  {
    href: "/cursos",
    label: "Cursos",
    hint: "Atributos e edições",
    icon: icon("M4 19.5V5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2Zm0 0A2 2 0 0 0 6 21.5h12M8 7h6"),
  },
  {
    href: "/alunos",
    label: "Alunos",
    hint: "Busca e dados",
    icon: icon("M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1m15-9a3 3 0 1 0 0-6M21 19v-1a4 4 0 0 0-3-3.87M9.5 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"),
  },
  {
    href: "/templates",
    label: "Templates",
    hint: "Modelos dos certificados",
    icon: icon("M4 4h16v16H4zM8 8h8M8 12h8M8 16h4"),
  },
];

const SETTINGS: NavLink[] = [
  {
    href: "/configuracoes/usuarios",
    label: "Usuários",
    hint: "Convidar, nível, desativar",
    icon: icon("M15 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm9-2v6m3-3h-6"),
    ownerOnly: true,
  },
  {
    href: "/configuracoes/listas",
    label: "Listas",
    hint: "Origens, programas, áreas",
    icon: icon("M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"),
    ownerOnly: true,
  },
  {
    href: "/configuracoes/registro",
    label: "Registro de ações",
    hint: "Quem fez o quê (audit log)",
    icon: icon("M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 5a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2M9 5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2m-6 7h6m-6 4h4"),
    ownerOnly: true,
  },
  {
    href: "/configuracoes/excluidos",
    label: "Itens excluídos",
    hint: "Restaurar alunos, cursos, edições",
    icon: icon("M4 7h16M10 11v6M14 11v6M5 7l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M9 7V4h6v3"),
    ownerOnly: true,
  },
];

function GroupTitle({ children }: { children: ReactNode }) {
  return (
    <p className="hidden px-3 pt-4 pb-1 text-[11px] font-semibold tracking-wider text-ink-400 uppercase first:pt-0 lg:block">
      {children}
    </p>
  );
}

function itemClass(current: boolean) {
  return `group flex shrink-0 items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
    current ? "bg-brand-50 text-brand-800" : "text-ink-600 hover:bg-ink-50 hover:text-ink-900"
  }`;
}

function Badge({ current, children }: { current: boolean; children: ReactNode }) {
  return (
    <span
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums transition-colors ${
        current ? "bg-brand-500 text-white" : "bg-ink-100 text-ink-500 group-hover:bg-ink-200"
      }`}
    >
      {children}
    </span>
  );
}

function Label({ label, hint }: { label: string; hint: string }) {
  return (
    <span>
      <span className="block text-sm font-semibold whitespace-nowrap">{label}</span>
      <span className="hidden text-xs text-ink-400 lg:block">{hint}</span>
    </span>
  );
}

export function AppShell({
  children,
  tool,
}: {
  children: ReactNode;
  /** On the tools page: the active tool and how to switch (no navigation). */
  tool?: { active: ToolSection; onSelect: (id: ToolSection) => void };
}) {
  const me = useMe();
  const pathname = usePathname();
  const isCurrent = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`));
  const settings = SETTINGS.filter((item) => !item.ownerOnly || me.role === "owner");

  const linkItem = (item: NavLink) => {
    const current = isCurrent(item.href);
    return (
      <Link key={item.href} href={item.href} aria-current={current ? "page" : undefined} className={itemClass(current)}>
        <Badge current={current}>{item.icon}</Badge>
        <Label label={item.label} hint={item.hint} />
      </Link>
    );
  };

  return (
    <div className="flex min-h-full flex-1 flex-col lg:flex-row">
      <aside className="relative z-10 flex shrink-0 flex-col border-b border-ink-200 bg-white lg:sticky lg:top-0 lg:h-screen lg:w-72 lg:overflow-y-auto lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between gap-4 px-6 pt-6 pb-4 lg:block lg:px-7 lg:pt-8">
          <Link href="/" aria-label="Início">
            <Logo className="w-28 lg:w-40" preload />
          </Link>
          <p className="text-right text-[11px] font-semibold tracking-[0.18em] text-brand-600 uppercase lg:mt-6 lg:text-left">
            Central de
            <br className="hidden lg:block" /> Certificados
          </p>
        </div>

        <div className="px-4 pb-2 lg:mt-2">
          <GlobalSearch />
        </div>

        <nav aria-label="Seções" className="flex gap-1 overflow-x-auto px-4 pb-3 lg:mt-2 lg:flex-col lg:gap-1 lg:px-4">
          {linkItem(HOME)}

          <GroupTitle>Emissão</GroupTitle>
          {ISSUING.map(linkItem)}

          <GroupTitle>Ferramentas</GroupTitle>
          {TOOLS.map((t) => {
            const current = tool ? tool.active === t.id : false;
            const content = (
              <>
                <Badge current={current}>{t.step}</Badge>
                <Label label={t.label} hint={t.hint} />
              </>
            );
            return tool ? (
              <button
                key={t.id}
                type="button"
                aria-current={current ? "page" : undefined}
                onClick={() => tool.onSelect(t.id)}
                className={itemClass(current)}
              >
                {content}
              </button>
            ) : (
              <Link key={t.id} href={`/ferramentas?secao=${t.id}`} className={itemClass(false)}>
                {content}
              </Link>
            );
          })}
          {linkItem(HISTORY)}

          <GroupTitle>Cadastros</GroupTitle>
          {REGISTRATION.map(linkItem)}

          <GroupTitle>Análise</GroupTitle>
          {ANALYSIS.map(linkItem)}

          {settings.length > 0 && <GroupTitle>Configurações</GroupTitle>}
          {settings.map(linkItem)}
        </nav>

        <div className="border-t border-ink-100 px-4 py-3 lg:hidden">
          <UserMenu />
        </div>

        <div className="mt-auto hidden px-7 pt-6 pb-7 lg:block">
          <MountainArt className="mb-5 h-16 w-full opacity-80" />
          <dl className="space-y-2 text-xs">
            {PARTNERS.map((p) => (
              <div key={p.role}>
                <dt className="text-[10px] font-semibold tracking-wider text-ink-400 uppercase">{p.role}</dt>
                <dd className="font-medium text-ink-700">{p.name}</dd>
              </div>
            ))}
          </dl>
          <div className="mt-6 border-t border-ink-100 pt-4">
            <UserMenu />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">{children}</div>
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
