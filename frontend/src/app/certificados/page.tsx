"use client";

// Certificates (docs/navegacao.md §3, plan B8): every certificate, with
// the filters in the URL (shareable link) and the actions per row.

import { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { CertificateTable, Pager } from "@/components/CertificateTable";
import { ExportButtons } from "@/components/ExportButtons";
import { Alert, Card, EmptyState, FormField, LoadingBlock, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { CERTIFICATE_STATUS, listCourses, listEditions, type Course, type Edition } from "@/lib/catalog";
import { listCertificates, query, type CertificatePage, type CertificateStatus } from "@/lib/certificates";

export default function CertificatesPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          title="Certificados"
          description="Todos os certificados emitidos pelo sistema. Busque pelo nome do aluno ou pelo código de verificação; filtre por curso, edição, status e período de conclusão."
        />
        <PageBody>
          <Suspense fallback={<LoadingBlock />}>
            <CertificateList />
          </Suspense>
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

const FIELDS = ["q", "status", "course", "edition", "from", "to", "batch", "import", "page"] as const;
type Field = (typeof FIELDS)[number];

function CertificateList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? ""])) as Record<Field, string>;
  const key = FIELDS.map((f) => filters[f]).join("|");

  const [result, setResult] = useState<{ key: string; page: CertificatePage } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [editions, setEditions] = useState<Edition[]>([]);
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
    listCourses().then(setCourses, () => {});
  }, []);
  useEffect(() => {
    if (!filters.course) return;
    listEditions(filters.course).then(setEditions, () => setEditions([]));
  }, [filters.course]);

  // Typing in the search box: apply after a pause.
  useEffect(() => {
    if (text === filters.q) return;
    const timer = setTimeout(() => set({ q: text }), 350);
    return () => clearTimeout(timer);
  }, [text, filters.q, set]);

  useEffect(() => {
    let alive = true;
    listCertificates({ ...filters, page: Number(filters.page) || 1 })
      .then((page) => alive && (setResult({ key, page }), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, reload]);

  const page = result?.page ?? null;
  const statuses = Object.keys(CERTIFICATE_STATUS) as CertificateStatus[];

  return (
    <>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="Busca" className="sm:col-span-2">
            <input
              className={`${fieldClass} w-full`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Nome do aluno ou código (7KQ2-M9XA)"
            />
          </FormField>
          <FormField label="Curso">
            <select
              className={`${fieldClass} w-full`}
              value={filters.course}
              onChange={(e) => set({ course: e.target.value, edition: "" })}
            >
              <option value="">Todos</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Edição">
            <select
              className={`${fieldClass} w-full`}
              value={filters.edition}
              disabled={!filters.course}
              onChange={(e) => set({ edition: e.target.value })}
            >
              <option value="">{filters.course ? "Todas" : "Escolha o curso"}</option>
              {filters.course &&
                editions.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
            </select>
          </FormField>
          <FormField label="Concluído de">
            <input className={`${fieldClass} w-full`} type="date" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
          </FormField>
          <FormField label="até">
            <input className={`${fieldClass} w-full`} type="date" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
          </FormField>
        </div>
        {(filters.batch || filters.import) && (
          <p className="mt-3 text-sm text-ink-500">
            Filtrando por {filters.batch ? "lote" : "importação"}.{" "}
            <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => set({ batch: "", import: "" })}>
              Remover filtro
            </button>
          </p>
        )}
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <ExportButtons kind="certificates" filters={filters} />
        <a
          href={`/ferramentas${query({ secao: "generate", origem: "banco", course: filters.course, edition: filters.edition, status: filters.status })}`}
          className="text-xs font-semibold text-brand-700 hover:underline"
        >
          Gerar PDFs destes certificados →
        </a>
      </div>

      <div role="tablist" className="flex flex-wrap gap-2">
        {[{ value: "", label: "Todos", count: page ? Object.values(page.byStatus).reduce((a, b) => a + b, 0) : null }]
          .concat(statuses.map((s) => ({ value: s, label: CERTIFICATE_STATUS[s], count: page?.byStatus[s] ?? null })))
          .map((tab) => {
            const current = filters.status === tab.value;
            return (
              <button
                key={tab.value || "all"}
                type="button"
                role="tab"
                aria-selected={current}
                onClick={() => set({ status: tab.value })}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
                  current ? "bg-brand-600 text-white" : "border border-ink-200 bg-white text-ink-600 hover:bg-ink-50"
                }`}
              >
                {tab.label}
                {tab.count !== null && <span className="ml-1.5 tabular-nums opacity-75">{tab.count}</span>}
              </button>
            );
          })}
      </div>

      {error && <Alert kind="error">{error}</Alert>}

      <Card>
        {!page || result?.key !== key ? (
          <LoadingBlock />
        ) : page.items.length === 0 ? (
          <EmptyState title="Nenhum certificado encontrado.">
            Os certificados entram pela <a href="/importar" className="font-semibold text-brand-700 hover:underline">importação</a> de
            uma planilha.
          </EmptyState>
        ) : (
          <>
            <CertificateTable items={page.items} onChanged={() => setReload((n) => n + 1)} />
            <Pager page={page} onPage={(n) => set({ page: String(n) })} />
          </>
        )}
      </Card>
    </>
  );
}
