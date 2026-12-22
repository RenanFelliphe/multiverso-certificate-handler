"use client";

// Signing batches (docs/navegacao.md §3): awaiting signature / signed /
// canceled, with the status in the URL.

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { Alert, Card, EmptyState, LinkButton, LoadingBlock, Pill } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { batchLabel, batchTone, formatDateTime, listBatches, type BatchStatus, type BatchSummary } from "@/lib/batches";

export default function BatchesPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          title="Lotes de assinatura"
          description="Cada lote é um PDF único com os certificados pendentes escolhidos, para assinar no Certisign. Depois de assinado, envie o PDF de volta: o sistema confere e guarda o certificado final de cada aluno."
          actions={<LinkButton href="/lotes/novo">+ Novo lote</LinkButton>}
        />
        <PageBody>
          <Suspense fallback={<LoadingBlock />}>
            <BatchList />
          </Suspense>
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

const TABS: { status: BatchStatus; label: string }[] = [
  { status: "awaiting_signature", label: "Aguardando assinatura" },
  { status: "signed", label: "Assinados" },
  { status: "canceled", label: "Cancelados" },
];

function BatchList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const status = (TABS.find((t) => t.status === params.get("status"))?.status ?? "awaiting_signature") as BatchStatus;
  const [loaded, setLoaded] = useState<{ status: BatchStatus; items: BatchSummary[] } | null>(null);
  const batches = loaded?.status === status ? loaded.items : null;
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listBatches(status)
      .then((items) => alive && (setLoaded({ status, items }), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [status]);

  return (
    <>
      <div role="tablist" className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.status}
            type="button"
            role="tab"
            aria-selected={t.status === status}
            onClick={() => router.replace(`${pathname}?status=${t.status}`, { scroll: false })}
            className={`rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              t.status === status ? "bg-brand-600 text-white" : "border border-ink-200 bg-white text-ink-600 hover:bg-ink-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <Alert kind="error">{error}</Alert>}

      {batches === null ? (
        <LoadingBlock />
      ) : batches.length === 0 ? (
        status === "awaiting_signature" ? (
          <EmptyState title="Nenhum lote aguardando assinatura.">
            <Link href="/lotes/novo" className="font-semibold text-brand-700 hover:underline">
              Crie um lote
            </Link>{" "}
            com os certificados pendentes (importados em{" "}
            <Link href="/importar" className="font-semibold text-brand-700 hover:underline">
              Importar
            </Link>
            ).
          </EmptyState>
        ) : (
          <EmptyState title={`Nenhum lote ${status === "signed" ? "assinado" : "cancelado"}.`} />
        )
      ) : (
        <Card className="overflow-x-auto !p-0">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-ink-200 bg-ink-50/70 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
              <tr>
                <th className="px-5 py-3">Lote</th>
                <th className="px-3 py-3">Cursos</th>
                <th className="px-3 py-3 text-right">Certificados</th>
                <th className="px-3 py-3">Criado</th>
                <th className="px-5 py-3">{status === "signed" ? "Assinado" : status === "canceled" ? "Cancelado" : "Situação"}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {batches.map((b) => (
                <tr key={b.id} className="hover:bg-brand-50/40">
                  <td className="px-5 py-3">
                    <Link href={`/lotes/${b.id}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">
                      Lote #{b.number}
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-ink-600">
                    {b.courses.length > 0 ? b.courses.map((c) => `${c.name} (${c.count})`).join(" · ") : "—"}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{b.certificateCount}</td>
                  <td className="px-3 py-3 text-ink-600">
                    {formatDateTime(b.createdAt)}
                    {b.createdBy && <span className="block text-xs text-ink-400">{b.createdBy}</span>}
                  </td>
                  <td className="px-5 py-3">
                    {status === "signed" ? (
                      formatDateTime(b.signedAt)
                    ) : status === "canceled" ? (
                      <>
                        {formatDateTime(b.canceledAt)}
                        {b.cancelReason && <span className="block text-xs text-ink-400">{b.cancelReason}</span>}
                      </>
                    ) : (
                      <Pill tone={batchTone(b)}>{batchLabel(b)}</Pill>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
