"use client";

// Tools › History (docs/ferramentas-pdf/design.md §7, plan F4): every run
// of the generator, split, merge and bulk download — who, when, inputs
// (metadata only), result. The file stays 7 days; after that the row says
// "expirado". Filters in the URL.

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { Pager } from "@/components/CertificateTable";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Modal, Pill, fieldClass } from "@/components/ui";
import { formatBytes } from "@/lib/api";
import { RequireAuth } from "@/lib/auth";
import { formatDateTime } from "@/lib/batches";
import { query } from "@/lib/certificates";
import { TOOL_LABELS, listToolRuns, repeatHref, toolRunDownload, type ToolKind, type ToolRun, type ToolRunPage } from "@/lib/tools";

export default function HistoryPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          crumbs={[{ href: "/ferramentas", label: "Ferramentas" }]}
          title="Histórico"
          description="Cada execução das ferramentas fica registrada. O arquivo gerado fica disponível por 7 dias; os arquivos enviados não são guardados — para repetir, envie-os de novo."
        />
        <PageBody>
          <Suspense fallback={<LoadingBlock />}>
            <RunList />
          </Suspense>
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

const FIELDS = ["tool", "user", "from", "to", "page"] as const;
type Field = (typeof FIELDS)[number];

function inputLabel(input: Record<string, unknown>): string {
  const parts = [String(input.name ?? "")];
  if (typeof input.pages === "number") parts.push(`${input.pages} pág.`);
  if (typeof input.size === "number") parts.push(formatBytes(input.size));
  if (typeof input.certificates === "number") parts.push(`${input.certificates} certificado${input.certificates === 1 ? "" : "s"}`);
  if (typeof input.students === "number") parts.push(`${input.students} aluno${input.students === 1 ? "" : "s"}`);
  return parts.filter(Boolean).join(" · ");
}

/** One line about what came out. */
function resultLabel(run: ToolRun): string {
  if (run.status === "failed") return "Falhou";
  const s = run.summary as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  const failures = n(s.failureCount) || (Array.isArray(s.failures) ? s.failures.length : 0);
  const extra = failures ? ` · ${failures} com problema` : "";
  switch (run.tool) {
    case "generate":
      return `${n(s.generated)} certificado${n(s.generated) === 1 ? "" : "s"}${typeof s.signed === "number" ? ` (${s.signed} assinados)` : ""}${extra}`;
    case "split":
      return s.output === "single" ? "PDF único" : `${n(s.files)} arquivo${n(s.files) === 1 ? "" : "s"}`;
    case "merge":
      return `${n(s.items)} itens${typeof s.pageCount === "number" ? ` · ${s.pageCount} páginas` : ""}`;
    case "bulk_download":
      return `${n(s.files)} assinado${n(s.files) === 1 ? "" : "s"}${extra}`;
  }
}

function RunList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters = Object.fromEntries(FIELDS.map((f) => [f, params.get(f) ?? ""])) as Record<Field, string>;
  const key = FIELDS.map((f) => filters[f]).join("|");
  const [result, setResult] = useState<{ key: string; page: ToolRunPage } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<ToolRun | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const set = useCallback(
    (patch: Partial<Record<Field, string>>) => router.replace(`${pathname}${query({ ...filters, page: "", ...patch })}`, { scroll: false }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, pathname, router]
  );

  useEffect(() => {
    let alive = true;
    listToolRuns({ ...filters, page: Number(filters.page) || 1 })
      .then((page) => alive && (setResult({ key, page }), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const download = async (run: ToolRun) => {
    setDownloading(run.id);
    setError(null);
    try {
      const link = await toolRunDownload(run.id);
      window.location.assign(link.url);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDownloading(null);
    }
  };

  const page = result?.page ?? null;

  return (
    <>
      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FormField label="Ferramenta">
            <select className={`${fieldClass} w-full`} value={filters.tool} onChange={(e) => set({ tool: e.target.value })}>
              <option value="">Todas</option>
              {(Object.keys(TOOL_LABELS) as ToolKind[]).map((t) => (
                <option key={t} value={t}>
                  {TOOL_LABELS[t]}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Usuário">
            <select className={`${fieldClass} w-full`} value={filters.user} onChange={(e) => set({ user: e.target.value })}>
              <option value="">Todos</option>
              {(page?.users ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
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
        </div>
      </Card>

      {error && <Alert kind="error">{error}</Alert>}

      <Card>
        {!page || result?.key !== key ? (
          <LoadingBlock />
        ) : page.items.length === 0 ? (
          <EmptyState title="Nenhuma execução encontrada.">
            Use as ferramentas <Link href="/ferramentas" className="font-semibold text-brand-700 hover:underline">Gerar, Separar ou Agrupar</Link>;
            cada execução aparece aqui.
          </EmptyState>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-[11px] tracking-wider text-ink-500 uppercase">
                  <tr className="border-b border-ink-200">
                    <th className="px-3 py-2.5 font-semibold">Quando</th>
                    <th className="px-3 py-2.5 font-semibold">Ferramenta</th>
                    <th className="px-3 py-2.5 font-semibold">Quem</th>
                    <th className="px-3 py-2.5 font-semibold">Entrada</th>
                    <th className="px-3 py-2.5 font-semibold">Resultado</th>
                    <th className="px-3 py-2.5 font-semibold">Arquivo</th>
                    <th className="px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((run) => {
                    const repeat = repeatHref(run);
                    return (
                      <tr key={run.id} className="border-b border-ink-100 align-top">
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-ink-600">{formatDateTime(run.createdAt)}</td>
                        <td className="px-3 py-2.5 font-medium whitespace-nowrap text-ink-800">{TOOL_LABELS[run.tool]}</td>
                        <td className="px-3 py-2.5 text-ink-600">{run.createdBy?.name ?? "—"}</td>
                        <td className="max-w-xs px-3 py-2.5 text-ink-600">
                          {run.inputs.slice(0, 3).map((input, i) => (
                            <p key={i} className="truncate">
                              {inputLabel(input)}
                            </p>
                          ))}
                          {run.inputs.length > 3 && <p className="text-xs text-ink-400">+ {run.inputs.length - 3} arquivo(s)</p>}
                        </td>
                        <td className="px-3 py-2.5">
                          {run.status === "failed" ? <Pill tone="warn">Falhou</Pill> : <span className="text-ink-700">{resultLabel(run)}</span>}
                        </td>
                        <td className="px-3 py-2.5">
                          {!run.output ? (
                            <span className="text-ink-400">—</span>
                          ) : run.expired ? (
                            <Pill tone="muted">Expirado</Pill>
                          ) : (
                            <Button variant="ghost" loading={downloading === run.id} onClick={() => void download(run)}>
                              Baixar ({formatBytes(run.output.size)})
                            </Button>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {repeat && (
                            <Link href={repeat} className="mr-3 text-xs font-semibold text-brand-700 hover:underline">
                              Repetir
                            </Link>
                          )}
                          <button type="button" onClick={() => setDetails(run)} className="text-xs font-semibold text-ink-500 hover:underline">
                            Detalhes
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <Pager page={page} onPage={(n) => set({ page: String(n) })} />
          </>
        )}
      </Card>

      {details && <RunDetails run={details} onClose={() => setDetails(null)} />}
    </>
  );
}

function RunDetails({ run, onClose }: { run: ToolRun; onClose: () => void }) {
  const failures = (Array.isArray(run.summary.failures) ? run.summary.failures : []) as { name?: string; course?: string; reason?: string }[];
  const warnings = (Array.isArray(run.summary.warnings) ? run.summary.warnings : []) as string[];
  return (
    <Modal title={`${TOOL_LABELS[run.tool]} · ${formatDateTime(run.createdAt)}`} onClose={onClose}>
      <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-ink-500">Quem</dt>
        <dd className="text-ink-800">{run.createdBy?.name ?? "—"}</dd>
        <dt className="text-ink-500">Resultado</dt>
        <dd className="text-ink-800">{resultLabel(run)}</dd>
        {run.error && (
          <>
            <dt className="text-ink-500">Erro</dt>
            <dd className="text-red-700">{run.error}</dd>
          </>
        )}
        <dt className="text-ink-500">Arquivo</dt>
        <dd className="text-ink-800">
          {run.output ? `${run.output.name} (${formatBytes(run.output.size)})` : "—"}
          {run.output && (run.expired ? " · expirado" : ` · disponível até ${formatDateTime(run.expiresAt)}`)}
        </dd>
        <dt className="text-ink-500">Entradas</dt>
        <dd className="space-y-0.5 text-ink-800">
          {run.inputs.length === 0 ? "—" : run.inputs.map((input, i) => <p key={i}>{inputLabel(input)}</p>)}
        </dd>
      </dl>
      {warnings.length > 0 && (
        <div className="mt-4">
          <Alert kind="warning">
            <ul className="list-disc space-y-0.5 pl-5">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      {failures.length > 0 && (
        <div className="mt-4">
          <Alert kind="warning">
            <p className="mb-1 font-semibold">Com problema</p>
            <ul className="list-disc space-y-0.5 pl-5">
              {failures.map((f, i) => (
                <li key={i}>
                  <span className="font-medium">
                    {f.name}
                    {f.course ? ` (${f.course})` : ""}:
                  </span>{" "}
                  {f.reason}
                </li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
    </Modal>
  );
}
