"use client";

// New signing batch: choose pending certificates (any courses and
// editions) → the API freezes the printed text, assigns the registration
// numbers and starts the single PDF, which the batch page follows.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { Alert, Button, Card, EmptyState, LoadingBlock, Pill, fieldClass } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { RequireAuth } from "@/lib/auth";
import { createBatch, listCandidates, type BatchProblem, type Candidate, type CandidateEdition } from "@/lib/batches";
import { formatDate, formatHours } from "@/lib/catalog";

/** Same limit as the API (backend/src/batches/service.ts). */
const MAX_BATCH = 500;

export default function NewBatchPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          crumbs={[{ href: "/lotes", label: "Lotes de assinatura" }]}
          title="Novo lote"
          description="Escolha os certificados pendentes que vão para assinatura — pode misturar cursos e edições. Ao criar o lote, o texto de cada certificado fica congelado e recebe o número de registro."
        />
        <PageBody>
          <NewBatch />
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

function NewBatch() {
  const router = useRouter();
  const [data, setData] = useState<{ items: Candidate[]; editions: CandidateEdition[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<BatchProblem[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listCandidates().then(
      (d) => {
        setData(d);
        // start with everything that can be issued (up to the limit)
        const ok = new Set(d.editions.filter((e) => !e.problem).map((e) => e.id));
        setSelected(new Set(d.items.filter((c) => ok.has(c.editionId)).slice(0, MAX_BATCH).map((c) => c.id)));
      },
      (err: Error) => setError(err.message)
    );
  }, []);

  const byEdition = useMemo(() => {
    const map = new Map<string, Candidate[]>();
    for (const c of data?.items ?? []) map.set(c.editionId, [...(map.get(c.editionId) ?? []), c]);
    return map;
  }, [data]);

  const visible = (c: Candidate) => !filter.trim() || c.studentName.toLowerCase().includes(filter.trim().toLowerCase());
  const problemIds = new Set(problems.map((p) => p.certificateId));

  const toggle = (ids: string[], on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  const create = async () => {
    setBusy(true);
    setError(null);
    setProblems([]);
    try {
      const created = await createBatch([...selected]);
      router.push(`/lotes/${created.batch.id}`);
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && Array.isArray(err.details.problems)) setProblems(err.details.problems as BatchProblem[]);
      setBusy(false);
    }
  };

  if (!data) return error ? <Alert kind="error">{error}</Alert> : <LoadingBlock />;
  if (data.items.length === 0) {
    return (
      <EmptyState title="Nenhum certificado pendente.">
        Os certificados pendentes vêm de{" "}
        <Link href="/importar" className="font-semibold text-brand-700 hover:underline">
          Importar
        </Link>
        .
      </EmptyState>
    );
  }

  const tooMany = selected.size > MAX_BATCH;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          placeholder="Filtrar por nome…"
          aria-label="Filtrar por nome"
          className={`${fieldClass} min-w-56 flex-1`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <p className="text-sm text-ink-600">
          <span className="font-bold tabular-nums">{selected.size}</span> de {data.items.length} selecionado(s)
        </p>
        <Button variant="ghost" onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
          Limpar seleção
        </Button>
      </div>

      {data.editions.map((edition) => {
        const items = (byEdition.get(edition.id) ?? []).filter(visible);
        if (items.length === 0) return null;
        const ids = items.map((c) => c.id);
        const all = ids.every((id) => selected.has(id));
        const blocked = Boolean(edition.problem);
        return (
          <Card key={edition.id} className="!p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-100 px-5 py-4">
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={!blocked && all}
                  disabled={blocked}
                  onChange={(e) => toggle(ids, e.target.checked)}
                />
                <span>
                  <span className="font-semibold text-ink-900">{edition.courseName}</span>
                  <span className="text-ink-500"> · {edition.name}</span>
                </span>
              </label>
              <span className="flex items-center gap-2 text-xs text-ink-500">
                {edition.count} pendente(s)
                {edition.template ? (
                  <Pill tone="neutral">
                    {edition.template.name} · v{edition.template.version}
                  </Pill>
                ) : (
                  <Pill tone="warn">sem template</Pill>
                )}
              </span>
            </div>
            {blocked && (
              <div className="px-5 pt-3">
                <Alert kind="warning">
                  {edition.problem}{" "}
                  <Link href={`/cursos/${edition.courseId}`} className="font-semibold underline">
                    Abrir o curso
                  </Link>
                </Alert>
              </div>
            )}
            <ul className="divide-y divide-ink-100">
              {items.map((c) => (
                <li key={c.id} className={`flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm ${problemIds.has(c.id) ? "bg-red-50/60" : ""}`}>
                  <input
                    type="checkbox"
                    aria-label={c.studentName}
                    className="h-4 w-4 accent-brand-600"
                    checked={selected.has(c.id)}
                    disabled={blocked}
                    onChange={(e) => toggle([c.id], e.target.checked)}
                  />
                  <span className="min-w-48 flex-1 font-medium text-ink-800">{c.studentName}</span>
                  <span className="text-ink-500 tabular-nums">{formatHours(c.hours)}</span>
                  <span className="text-ink-500 tabular-nums">conclusão {formatDate(c.completionDate)}</span>
                  {c.registrationLabel && <Pill tone="muted">registro {c.registrationLabel}</Pill>}
                </li>
              ))}
            </ul>
          </Card>
        );
      })}

      <Card>
        {error && (
          <div className="mb-4 space-y-3">
            <Alert kind="error">{error}</Alert>
            {problems.length > 0 && (
              <Alert kind="warning">
                <ul className="list-disc space-y-0.5 pl-5">
                  {problems.map((p) => (
                    <li key={p.certificateId}>
                      <span className="font-medium">
                        {p.studentName} ({p.courseName} · {p.editionName}):
                      </span>{" "}
                      {p.problem}
                    </li>
                  ))}
                </ul>
                <div className="mt-3">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      toggle([...problemIds], false);
                      setProblems([]);
                      setError(null);
                    }}
                  >
                    Tirar estes {problems.length} da seleção
                  </Button>
                </div>
              </Alert>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-ink-600">
            {tooMany
              ? `Um lote tem no máximo ${MAX_BATCH} certificados.`
              : "O PDF único é gerado em partes; você acompanha o progresso na página do lote."}
          </p>
          <Button onClick={() => void create()} loading={busy} disabled={selected.size === 0 || tooMany}>
            Criar lote com {selected.size} certificado(s)
          </Button>
        </div>
      </Card>
    </>
  );
}
