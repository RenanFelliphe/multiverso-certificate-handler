"use client";

// Settings › Audit log (owner; plan B9): who did what and when, newest
// first, with the filters in the URL (shareable link) — person, kind of
// item, action, period, free text — and the CSV/Excel export of the same
// filters. Each entry opens its details and links to the item's page.

import { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { SettingsTabs } from "@/components/SettingsTabs";
import { Pager } from "@/components/CertificateTable";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Pill, Spinner, fieldClass } from "@/components/ui";
import { RequireAuth, useMe } from "@/lib/auth";
import { formatDateTime } from "@/lib/batches";
import { query } from "@/lib/certificates";
import {
  auditFacets,
  downloadAuditLog,
  entityHref,
  listAuditLog,
  type AuditEntry,
  type AuditFacets,
  type AuditPage,
} from "@/lib/settings";

export default function AuditLogPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          crumbs={[{ href: "/configuracoes", label: "Configurações" }]}
          title="Registro de ações"
          description="Tudo o que muda dados importantes fica registrado: quem fez, quando e o quê. O registro não pode ser editado nem apagado."
        />
        <PageBody>
          <SettingsTabs />
          <OwnerOnly />
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

function OwnerOnly() {
  const me = useMe();
  if (me.role !== "owner") return <Alert kind="info">Só o owner vê o registro de ações.</Alert>;
  return (
    <Suspense fallback={<LoadingBlock />}>
      <AuditList />
    </Suspense>
  );
}

const FIELDS = ["actor", "entity", "action", "entityId", "from", "to", "q", "page"] as const;
type Field = (typeof FIELDS)[number];

function AuditList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? ""])) as Record<Field, string>;
  const key = FIELDS.map((f) => filters[f]).join("|");

  const [result, setResult] = useState<{ key: string; page: AuditPage } | null>(null);
  const [facets, setFacets] = useState<AuditFacets | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(filters.q);
  const [exporting, setExporting] = useState<"csv" | "xlsx" | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  const set = useCallback(
    (patch: Partial<Record<Field, string>>) => {
      const next = { ...filters, page: "", ...patch };
      router.replace(`${pathname}${query(next)}`, { scroll: false });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, pathname, router]
  );

  useEffect(() => {
    auditFacets().then(setFacets, () => {});
  }, []);

  useEffect(() => {
    if (text === filters.q) return;
    const timer = setTimeout(() => set({ q: text }), 350);
    return () => clearTimeout(timer);
  }, [text, filters.q, set]);

  useEffect(() => {
    let alive = true;
    listAuditLog(filters)
      .then((page) => alive && (setResult({ key, page }), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const exportAs = async (format: "csv" | "xlsx") => {
    setExporting(format);
    setError(null);
    try {
      await downloadAuditLog(format, filters);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setExporting(null);
    }
  };

  const page = result?.page ?? null;
  const actions = facets?.actions.filter((a) => !filters.entity || a.entity === filters.entity) ?? [];
  const hasFilters = FIELDS.some((f) => f !== "page" && filters[f]);

  return (
    <>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField label="Quem fez">
            <select className={`${fieldClass} w-full`} value={filters.actor} onChange={(e) => set({ actor: e.target.value })}>
              <option value="">Todos</option>
              <option value="system">Sistema (automático)</option>
              {facets?.actors.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.active ? "" : " (desativado)"}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Tipo de item">
            <select
              className={`${fieldClass} w-full`}
              value={filters.entity}
              onChange={(e) => set({ entity: e.target.value, action: "", entityId: "" })}
            >
              <option value="">Todos</option>
              {facets?.entities.map((e) => (
                <option key={e.entity} value={e.entity}>
                  {e.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Ação">
            <select className={`${fieldClass} w-full`} value={filters.action} onChange={(e) => set({ action: e.target.value })}>
              <option value="">Todas</option>
              {actions.map((a) => (
                <option key={a.action} value={a.action}>
                  {a.label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="De">
            <input className={`${fieldClass} w-full`} type="date" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
          </FormField>
          <FormField label="até">
            <input className={`${fieldClass} w-full`} type="date" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
          </FormField>
          <FormField label="Texto nos detalhes">
            <input
              className={`${fieldClass} w-full`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Nome, e-mail, motivo…"
            />
          </FormField>
        </div>
        {(filters.entityId || hasFilters) && (
          <p className="mt-3 text-sm text-ink-500">
            {filters.entityId && <>Mostrando só as ações de um item. </>}
            <button
              type="button"
              className="font-semibold text-brand-700 hover:underline"
              onClick={() => {
                setText("");
                router.replace(pathname, { scroll: false });
              }}
            >
              Limpar filtros
            </button>
          </p>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs font-semibold text-ink-500">Exportar:</span>
        {(["csv", "xlsx"] as const).map((format) => (
          <button
            key={format}
            type="button"
            onClick={() => void exportAs(format)}
            disabled={exporting !== null}
            className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-50 disabled:opacity-50"
          >
            {exporting === format && <Spinner />}
            {format === "csv" ? "CSV" : "Excel"}
          </button>
        ))}
      </div>

      {error && <Alert kind="error">{error}</Alert>}

      <Card>
        {!page || result?.key !== key ? (
          <LoadingBlock />
        ) : page.items.length === 0 ? (
          <EmptyState title="Nenhuma ação encontrada.">{hasFilters ? "Tente outros filtros." : "As ações aparecem aqui à medida que o sistema é usado."}</EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-ink-100 text-sm">
              {page.items.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  open={open === entry.id}
                  onToggle={() => setOpen(open === entry.id ? null : entry.id)}
                  onItem={() => set({ entity: entry.entity, entityId: entry.entityId ?? "", action: "" })}
                />
              ))}
            </ul>
            <Pager page={page} onPage={(n) => set({ page: String(n) })} noun="ações" />
          </>
        )}
      </Card>
    </>
  );
}

function EntryRow({
  entry,
  open,
  onToggle,
  onItem,
}: {
  entry: AuditEntry;
  open: boolean;
  onToggle: () => void;
  onItem: () => void;
}) {
  const href = entityHref(entry);
  const details = Object.entries(entry.details);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p>
            <span className="font-semibold text-ink-900">{entry.label}</span>
            <span className="text-ink-500"> · {entry.actor?.name ?? "Sistema"}</span>
          </p>
          <p className="text-xs text-ink-500">
            <Pill tone="muted">{entry.entityLabel}</Pill>{" "}
            {entry.entityName ? (
              href ? (
                <a href={href} className="font-semibold text-brand-700 hover:underline">
                  {entry.entityName}
                </a>
              ) : (
                <span>{entry.entityName}</span>
              )
            ) : entry.entityId ? (
              <span className="font-mono">{entry.entityId.slice(0, 8)}…</span>
            ) : null}
            {entry.entityDeleted && <span className="text-ink-400"> (excluído)</span>}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-xs text-ink-400 tabular-nums">{formatDateTime(entry.createdAt)}</span>
          {entry.entityId && (
            <Button variant="ghost" onClick={onItem}>
              Ações do item
            </Button>
          )}
          {details.length > 0 && (
            <Button variant="ghost" onClick={onToggle}>
              {open ? "Ocultar" : "Detalhes"}
            </Button>
          )}
        </div>
      </div>
      {open && (
        <dl className="mt-2 grid gap-x-4 gap-y-1 rounded-xl bg-ink-50 px-4 py-3 text-xs sm:grid-cols-[auto_1fr]">
          {details.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-semibold text-ink-600">{k}</dt>
              <dd className="font-mono break-all text-ink-700">{typeof v === "string" ? v : JSON.stringify(v)}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}
