"use client";

// Table of certificates (list page and the editions of the course page).

import Link from "next/link";
import { CertificateActions } from "@/components/CertificateActions";
import { Button, Pill } from "@/components/ui";
import { CERTIFICATE_STATUS, formatDate, formatHours } from "@/lib/catalog";
import { statusTone, type CertificatePage, type CertificateSummary } from "@/lib/certificates";

export function CertificateTable({
  items,
  showCourse = true,
  onChanged,
}: {
  items: CertificateSummary[];
  /** Hide course/edition columns (inside an edition). */
  showCourse?: boolean;
  onChanged: () => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-ink-200 text-[11px] font-semibold tracking-wider text-ink-400 uppercase">
            <th className="py-2 pr-3">Aluno</th>
            {showCourse && <th className="py-2 pr-3">Curso · edição</th>}
            <th className="py-2 pr-3">Status</th>
            <th className="py-2 pr-3">Conclusão</th>
            <th className="py-2 pr-3">Código</th>
            <th className="py-2 text-right">Ações</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink-100">
          {items.map((c) => (
            <tr key={c.id} className="align-middle">
              <td className="py-2 pr-3">
                <Link href={`/alunos/${c.studentId}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">
                  {c.studentName}
                </Link>
                {c.studentEmail && <span className="block text-xs text-ink-400">{c.studentEmail}</span>}
              </td>
              {showCourse && (
                <td className="py-2 pr-3 text-ink-600">
                  <Link href={`/cursos/${c.courseId}`} className="hover:text-brand-700 hover:underline">
                    {c.courseName}
                  </Link>
                  <span className="block text-xs text-ink-400">{c.editionName}</span>
                </td>
              )}
              <td className="py-2 pr-3">
                <Pill tone={statusTone(c.status)}>{CERTIFICATE_STATUS[c.status]}</Pill>
                {c.batch && c.status === "in_signing" && (
                  <Link href={`/lotes/${c.batch.id}`} className="ml-1 text-xs text-brand-700 hover:underline">
                    lote #{c.batch.number}
                  </Link>
                )}
                {c.replacesId && <span className="ml-1 text-xs text-ink-400">2ª via</span>}
              </td>
              <td className="py-2 pr-3 tabular-nums text-ink-600">
                {formatDate(c.completionDate)}
                {c.hoursOverride !== null && <span className="block text-xs text-amber-700">{formatHours(c.hours)} (parcial)</span>}
              </td>
              <td className="py-2 pr-3">
                <Link href={`/certificados/${c.id}`} className="font-mono text-xs text-ink-600 hover:text-brand-700 hover:underline">
                  {c.verificationCode}
                </Link>
                {c.registrationLabel && <span className="block text-xs text-ink-400">reg. {c.registrationLabel}</span>}
              </td>
              <td className="py-1 text-right">
                <CertificateActions certificate={c} compact onChanged={onChanged} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({
  page,
  onPage,
  noun = "certificados",
}: {
  page: Pick<CertificatePage, "page" | "pageSize" | "total">;
  onPage: (n: number) => void;
  noun?: string;
}) {
  const pages = Math.max(1, Math.ceil(page.total / page.pageSize));
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-between text-sm text-ink-500">
      <span>
        Página {page.page} de {pages} · {page.total} {noun}
      </span>
      <span className="flex gap-1">
        <Button variant="ghost" disabled={page.page <= 1} onClick={() => onPage(page.page - 1)}>
          ← Anterior
        </Button>
        <Button variant="ghost" disabled={page.page >= pages} onClick={() => onPage(page.page + 1)}>
          Próxima →
        </Button>
      </span>
    </div>
  );
}
