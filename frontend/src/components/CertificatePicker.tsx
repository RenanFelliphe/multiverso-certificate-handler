"use client";

// Choosing certificates of the database for the tools (plan F6): filters
// (course, edition, status, student/code), a paginated list with
// checkboxes. Canceled certificates aren't offered.

import { useEffect, useState } from "react";
import { CERTIFICATE_STATUS, formatDate, listCourses, listEditions, type Course, type Edition } from "@/lib/catalog";
import { listCertificates, type CertificatePage, type CertificateStatus, type CertificateSummary } from "@/lib/certificates";
import type { CertificateSelectionFilters } from "@/lib/tools";
import { Alert, FormField, LoadingBlock, Pill, fieldClass } from "./ui";

const PAGE_SIZE = 100;
const ACTIVE = "pending,in_signing,signed";

export const STATUS_TONE: Record<CertificateStatus, "neutral" | "good" | "muted" | "warn"> = {
  pending: "warn",
  in_signing: "neutral",
  signed: "good",
  canceled: "muted",
};

export function CertificatePicker({
  filters,
  onFilters,
  selected,
  onSelected,
}: {
  filters: CertificateSelectionFilters;
  onFilters: (next: CertificateSelectionFilters) => void;
  selected: Map<string, CertificateSummary>;
  onSelected: (next: Map<string, CertificateSummary>) => void;
}) {
  const [courses, setCourses] = useState<Course[]>([]);
  const [editionList, setEditionList] = useState<{ course: string; items: Edition[] } | null>(null);
  const editions = filters.course && editionList?.course === filters.course ? editionList.items : [];
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState(filters.q ?? "");
  const key = JSON.stringify(filters);

  useEffect(() => {
    listCourses().then(setCourses, () => {});
  }, []);
  useEffect(() => {
    const course = filters.course;
    if (!course) return;
    listEditions(course).then(
      (items) => setEditionList({ course, items }),
      () => setEditionList({ course, items: [] })
    );
  }, [filters.course]);
  useEffect(() => {
    if (text === (filters.q ?? "")) return;
    const timer = setTimeout(() => onFilters({ ...filters, q: text }), 350);
    return () => clearTimeout(timer);
  }, [text, filters, onFilters]);
  // The page goes back to 1 whenever the filters change.
  const [paging, setPaging] = useState({ key, page: 1 });
  const page = paging.key === key ? paging.page : 1;
  const setPage = (n: number) => setPaging({ key, page: n });
  const [loaded, setLoaded] = useState<{ at: string; data: CertificatePage } | null>(null);
  const at = `${key}|${page}`;
  const result = loaded?.at === at ? loaded.data : null;
  useEffect(() => {
    let alive = true;
    listCertificates({ ...filters, status: filters.status || ACTIVE, order: "name", page, pageSize: PAGE_SIZE })
      .then((r) => alive && (setLoaded({ at, data: r }), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [key, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const items = result?.items ?? [];
  const allOnPage = items.length > 0 && items.every((c) => selected.has(c.id));
  const toggle = (cert: CertificateSummary) => {
    const next = new Map(selected);
    if (next.has(cert.id)) next.delete(cert.id);
    else next.set(cert.id, cert);
    onSelected(next);
  };
  const togglePage = () => {
    const next = new Map(selected);
    items.forEach((c) => (allOnPage ? next.delete(c.id) : next.set(c.id, c)));
    onSelected(next);
  };
  const pages = result ? Math.max(1, Math.ceil(result.total / PAGE_SIZE)) : 1;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FormField label="Aluno ou código">
          <input className={`${fieldClass} w-full`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Nome ou 7KQ2-M9XA" />
        </FormField>
        <FormField label="Curso">
          <select className={`${fieldClass} w-full`} value={filters.course ?? ""} onChange={(e) => onFilters({ ...filters, course: e.target.value, edition: "" })}>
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
            value={filters.edition ?? ""}
            disabled={!filters.course}
            onChange={(e) => onFilters({ ...filters, edition: e.target.value })}
          >
            <option value="">{filters.course ? "Todas" : "Escolha o curso"}</option>
            {editions.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Status">
          <select className={`${fieldClass} w-full`} value={filters.status ?? ""} onChange={(e) => onFilters({ ...filters, status: e.target.value })}>
            <option value="">Todos (menos cancelados)</option>
            {(["signed", "pending", "in_signing"] as CertificateStatus[]).map((s) => (
              <option key={s} value={s}>
                {CERTIFICATE_STATUS[s]}
              </option>
            ))}
          </select>
        </FormField>
      </div>

      {error && <Alert kind="error">{error}</Alert>}
      {!result ? (
        <LoadingBlock />
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-ink-200 px-4 py-6 text-center text-sm text-ink-500">
          Nenhum certificado com esses filtros.
        </p>
      ) : (
        <div className="max-h-[28rem] overflow-auto rounded-xl border border-ink-200">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-ink-50 text-[11px] tracking-wider text-ink-500 uppercase">
              <tr>
                <th className="w-10 px-3 py-2.5">
                  <input type="checkbox" className="accent-brand-600" checked={allOnPage} onChange={togglePage} aria-label="Selecionar a página" />
                </th>
                <th className="px-3 py-2.5 font-semibold">Aluno</th>
                <th className="px-3 py-2.5 font-semibold">Curso · edição</th>
                <th className="px-3 py-2.5 font-semibold">Status</th>
                <th className="px-3 py-2.5 font-semibold">Conclusão</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="cursor-pointer border-t border-ink-100 hover:bg-ink-50/60" onClick={() => toggle(c)}>
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      className="accent-brand-600"
                      checked={selected.has(c.id)}
                      onChange={() => toggle(c)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Selecionar ${c.studentName}`}
                    />
                  </td>
                  <td className="px-3 py-2 font-medium text-ink-800">{c.studentName}</td>
                  <td className="px-3 py-2 text-ink-600">
                    {c.courseName} · {c.editionName}
                  </td>
                  <td className="px-3 py-2">
                    <Pill tone={STATUS_TONE[c.status]}>{CERTIFICATE_STATUS[c.status]}</Pill>
                  </td>
                  <td className="px-3 py-2 tabular-nums text-ink-600">{formatDate(c.completionDate)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {result && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink-500">
          <span>
            {result.total} certificado{result.total === 1 ? "" : "s"} com esses filtros · {selected.size} selecionado
            {selected.size === 1 ? "" : "s"}
            {selected.size > 0 && (
              <button type="button" className="ml-2 font-semibold text-brand-700 hover:underline" onClick={() => onSelected(new Map())}>
                limpar seleção
              </button>
            )}
          </span>
          {pages > 1 && (
            <span className="flex items-center gap-2">
              <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)} className="rounded px-2 hover:bg-ink-100 disabled:opacity-30">
                ←
              </button>
              página {page} de {pages}
              <button type="button" disabled={page >= pages} onClick={() => setPage(page + 1)} className="rounded px-2 hover:bg-ink-100 disabled:opacity-30">
                →
              </button>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
