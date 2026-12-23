"use client";

// Settings › Deleted items (owner; docs/arquitetura/design.md §2): the
// students, courses and editions deleted reversibly, with restore. Tabs by
// kind (with totals), search by name or e-mail, who deleted and when —
// filters in the URL. Editions of a deleted course come back with the
// course and aren't listed.

import { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { SettingsTabs } from "@/components/SettingsTabs";
import { Pager } from "@/components/CertificateTable";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Pill, fieldClass } from "@/components/ui";
import { RequireAuth, useMe } from "@/lib/auth";
import { formatDateTime } from "@/lib/batches";
import { listDeleted, query, restoreItem, type DeletableKind, type DeletedItem, type DeletedPage } from "@/lib/certificates";

const KIND_LABEL: Record<DeletableKind, string> = { student: "Aluno", course: "Curso", edition: "Edição" };
const KIND_TABS: { value: "" | DeletableKind; label: string }[] = [
  { value: "", label: "Todos" },
  { value: "student", label: "Alunos" },
  { value: "course", label: "Cursos" },
  { value: "edition", label: "Edições" },
];

export default function DeletedPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          crumbs={[{ href: "/configuracoes", label: "Configurações" }]}
          title="Itens excluídos"
          description="Alunos, cursos e edições excluídos somem das listas, da busca, dos dashboards e das importações, e seus certificados ficam ocultos. Restaurar devolve tudo como estava."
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
  if (me.role !== "owner") return <Alert kind="error">Só o owner vê e restaura os itens excluídos.</Alert>;
  return (
    <Suspense fallback={<LoadingBlock />}>
      <DeletedList />
    </Suspense>
  );
}

const FIELDS = ["kind", "q", "by", "from", "to", "page"] as const;
type Field = (typeof FIELDS)[number];

function DeletedList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? ""])) as Record<Field, string>;
  const key = FIELDS.map((f) => filters[f]).join("|");

  const [result, setResult] = useState<{ key: string; page: DeletedPage } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ item: DeletedItem } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [text, setText] = useState(filters.q);
  const [reload, setReload] = useState(0);

  const set = useCallback(
    (patch: Partial<Record<Field, string>>) => {
      const next = { ...filters, page: "", ...patch };
      router.replace(`${pathname}${query(next)}`, { scroll: false });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, pathname, router]
  );

  useEffect(() => {
    if (text === filters.q) return;
    const timer = setTimeout(() => set({ q: text }), 350);
    return () => clearTimeout(timer);
  }, [text, filters.q, set]);

  useEffect(() => {
    let alive = true;
    listDeleted(filters)
      .then((page) => alive && (setResult({ key, page }), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  const restore = async (item: DeletedItem) => {
    setBusy(item.id);
    setError(null);
    setDone(null);
    try {
      await restoreItem(item.kind, item.id);
      setDone({ item });
      setReload((n) => n + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const page = result?.page ?? null;
  const counts = page?.counts;

  return (
    <>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="Busca" className="sm:col-span-2 lg:col-span-1">
            <input className={`${fieldClass} w-full`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Nome ou e-mail" />
          </FormField>
          <FormField label="Excluído por">
            <select className={`${fieldClass} w-full`} value={filters.by} onChange={(e) => set({ by: e.target.value })}>
              <option value="">Qualquer pessoa</option>
              {page?.deleters.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Excluído de">
            <input className={`${fieldClass} w-full`} type="date" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
          </FormField>
          <FormField label="até">
            <input className={`${fieldClass} w-full`} type="date" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
          </FormField>
        </div>
      </Card>

      <div role="tablist" className="flex flex-wrap gap-2">
        {KIND_TABS.map((tab) => {
          const current = filters.kind === tab.value;
          const count = counts ? (tab.value ? counts[tab.value] : counts.student + counts.course + counts.edition) : null;
          return (
            <button
              key={tab.value || "all"}
              type="button"
              role="tab"
              aria-selected={current}
              onClick={() => set({ kind: tab.value })}
              className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                current ? "bg-brand-600 text-white" : "border border-ink-200 bg-white text-ink-600 hover:bg-ink-50"
              }`}
            >
              {tab.label}
              {count !== null && <span className="ml-1.5 tabular-nums opacity-75">{count}</span>}
            </button>
          );
        })}
      </div>

      {error && <Alert kind="error">{error}</Alert>}
      {done && (
        <Alert kind="success">
          {KIND_LABEL[done.item.kind]} &quot;{done.item.name}&quot; restaurado(a).{" "}
          <a href={itemHref(done.item)} className="font-semibold underline">
            Abrir
          </a>
          {done.item.kind === "student" && (
            <> Se a pessoa foi recriada por uma importação enquanto estava excluída, mescle os dois cadastros na página do aluno.</>
          )}
        </Alert>
      )}

      <Card>
        {!page || result?.key !== key ? (
          <LoadingBlock />
        ) : page.items.length === 0 ? (
          <EmptyState title="Nenhum item excluído." />
        ) : (
          <>
            <ul className="divide-y divide-ink-100 text-sm">
              {page.items.map((item) => (
                <li key={`${item.kind}-${item.id}`} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <span>
                    <Pill tone="muted">{KIND_LABEL[item.kind]}</Pill> <span className="font-semibold text-ink-900">{item.name}</span>
                    {item.context && <span className="text-ink-500"> · {item.context}</span>}
                    <span className="block text-xs text-ink-400">
                      excluído em {formatDateTime(item.deletedAt)}
                      {item.deletedBy && ` por ${item.deletedBy}`} · {item.certificates} certificado(s) oculto(s)
                      {item.kind === "course" && item.editions > 0 && ` · ${item.editions} edição(ões) voltam com o curso`}
                      {" · "}
                      <a
                        href={`/configuracoes/registro${query({ entity: item.kind, entityId: item.id })}`}
                        className="text-brand-700 hover:underline"
                      >
                        histórico
                      </a>
                    </span>
                  </span>
                  <Button variant="secondary" onClick={() => void restore(item)} loading={busy === item.id}>
                    Restaurar
                  </Button>
                </li>
              ))}
            </ul>
            <Pager page={page} onPage={(n) => set({ page: String(n) })} noun="itens" />
          </>
        )}
      </Card>
    </>
  );
}

function itemHref(item: DeletedItem): string {
  if (item.kind === "student") return `/alunos/${item.id}`;
  if (item.kind === "course") return `/cursos/${item.id}`;
  return `/cursos/${item.courseId}#edicao-${item.id}`;
}
