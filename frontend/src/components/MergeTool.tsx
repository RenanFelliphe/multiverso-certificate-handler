"use client";

// Merge tool (docs/ferramentas-pdf/design.md §6): uploaded PDFs and/or
// certificates of the database (plan F6), in the order chosen.

import { useRef, useState } from "react";
import { formatBytes, startMergeJob, type MergeResponse } from "@/lib/api";
import { CERTIFICATE_STATUS } from "@/lib/catalog";
import type { CertificateStatus, CertificateSummary } from "@/lib/certificates";
import { useJobRunner } from "@/lib/jobs";
import { closePdf, openPdf, type PdfDoc } from "@/lib/pdf";
import type { CertificateSelectionFilters, MergeOrderEntry } from "@/lib/tools";
import { CertificatePicker, STATUS_TONE } from "./CertificatePicker";
import { PdfThumbnail } from "./PdfThumbnail";
import { JobStatus } from "./JobStatus";
import { Alert, Button, Card, DownloadButton, FileDrop, Modal, Pill, StepTitle, fieldClass } from "./ui";

/** An uploaded file (uploaded once, however many times it's in the list). */
interface Source {
  key: number;
  file: File;
  doc: PdfDoc | null;
  pages: number | null;
  problem: string | null;
}

interface DbCertificate {
  id: string;
  label: string;
  courseName: string;
  editionName: string;
  status: CertificateStatus | null;
}

/** A line of the result: a file (duplicates point to the same source) or a certificate of the database. */
type Item = { id: number; sourceKey: number; cert?: undefined } | { id: number; cert: DbCertificate; sourceKey?: undefined };

/** What the history keeps of a merge (tool_runs.settings), for "Repetir". */
export interface MergeRepeat {
  fileName: string;
  items: ({ kind: "file"; name: string } | { kind: "certificate"; id: string; label: string })[];
}

const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

export function MergeTool({ repeat = null }: { repeat?: MergeRepeat | null }) {
  // Ids 1…n are taken by the repeated items below.
  const nextId = useRef((repeat?.items.length ?? 0) + 1);
  const [sources, setSources] = useState<Source[]>([]);
  const [items, setItems] = useState<Item[]>(() =>
    (repeat?.items ?? []).flatMap((i, index) =>
      i.kind === "certificate"
        ? [{ id: index + 1, cert: { id: i.id, label: i.label.replace(/\.pdf$/i, ""), courseName: "", editionName: "", status: null } }]
        : []
    )
  );
  const [outputName, setOutputName] = useState(repeat?.fileName.replace(/\.pdf$/i, "") ?? "certificados-unidos");
  const runner = useJobRunner("merge");
  const running = runner.busy;
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MergeResponse | null>(null);
  const dragFrom = useRef<number | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickFilters, setPickFilters] = useState<CertificateSelectionFilters>({});
  const [picked, setPicked] = useState<Map<string, CertificateSummary>>(new Map());
  const missingFiles = (repeat?.items ?? []).filter((i) => i.kind === "file").map((i) => (i as { name: string }).name);

  const sourceOf = (item: Item) => (item.sourceKey !== undefined ? sources.find((s) => s.key === item.sourceKey) : undefined);
  const nameOf = (item: Item) => (item.cert ? item.cert.label : (sourceOf(item)?.file.name ?? ""));

  const changeItems = (next: Item[]) => {
    setItems(next);
    setResult(null);
    setError(null);
  };

  const addFiles = (added: File[]) => {
    const created: Source[] = added.map((file) => ({ key: nextId.current++, file, doc: null, pages: null, problem: null }));
    setSources((prev) => [...prev, ...created]);
    changeItems([...items, ...created.map((s) => ({ id: nextId.current++, sourceKey: s.key }))]);
    // Page count and thumbnail come from the local file (pdf.js).
    for (const source of created) {
      openPdf(source.file)
        .then((doc) => setSources((prev) => prev.map((s) => (s.key === source.key ? { ...s, doc, pages: doc.numPages } : s))))
        .catch((err: Error) => setSources((prev) => prev.map((s) => (s.key === source.key ? { ...s, problem: err.message } : s))));
    }
  };

  const addCertificates = () => {
    const added: Item[] = [...picked.values()].map((c) => ({
      id: nextId.current++,
      cert: {
        id: c.id,
        label: `${c.studentName}-${c.courseName}${c.status === "signed" ? "" : "-sem-assinatura"}`,
        courseName: c.courseName,
        editionName: c.editionName,
        status: c.status,
      },
    }));
    changeItems([...items, ...added]);
    setPicked(new Map());
    setPicking(false);
  };

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    changeItems(next);
  };

  const sortBy = (kind: "az" | "za" | "upload" | "course") => {
    const next = [...items].sort((a, b) => {
      if (kind === "upload") return a.id - b.id;
      if (kind === "course") {
        const ka = a.cert ? `${a.cert.courseName} ${a.cert.editionName}` : "￿";
        const kb = b.cert ? `${b.cert.courseName} ${b.cert.editionName}` : "￿";
        return collator.compare(ka, kb) || collator.compare(nameOf(a), nameOf(b));
      }
      return collator.compare(nameOf(a), nameOf(b)) * (kind === "az" ? 1 : -1);
    });
    changeItems(next);
  };

  const duplicate = (index: number) => {
    const next = [...items];
    next.splice(index + 1, 0, { ...items[index], id: nextId.current++ } as Item);
    changeItems(next);
  };

  const remove = (index: number) => {
    const next = items.filter((_, i) => i !== index);
    changeItems(next);
    // Forget files no longer in the list.
    const used = new Set(next.flatMap((i) => (i.sourceKey !== undefined ? [i.sourceKey] : [])));
    setSources((prev) => {
      prev.filter((s) => !used.has(s.key)).forEach((s) => closePdf(s.doc));
      return prev.filter((s) => used.has(s.key));
    });
  };

  const clear = () => {
    sources.forEach((s) => closePdf(s.doc));
    setSources([]);
    changeItems([]);
  };

  const fileItems = items.filter((i) => i.sourceKey !== undefined);
  const certCount = items.length - fileItems.length;
  const totalPages = fileItems.reduce((sum, item) => sum + (sourceOf(item)?.pages ?? 0), 0);
  const pagesKnown = fileItems.every((item) => sourceOf(item)?.pages != null);
  const problems = sources.filter((s) => s.problem);

  const onRun = async () => {
    setError(null);
    setResult(null);
    try {
      // Each distinct file goes once; `order` points to it (or to a certificate) for every line.
      const keys = [...new Set(fileItems.map((i) => i.sourceKey!))];
      const files = keys.map((key) => sources.find((s) => s.key === key)!.file);
      const order: MergeOrderEntry[] = items.map((i) => (i.cert ? { certificate: i.cert.id } : keys.indexOf(i.sourceKey!)));
      // Chunked job (10 items per part); progress and errors in <JobStatus>.
      const done = await runner.run(() => startMergeJob(files, order, outputName));
      setResult(done.result as unknown as MergeResponse);
    } catch {
      // shown by <JobStatus>
    }
  };

  return (
    <>
      <div className="lg:hidden">
        <Alert kind="info">O agrupador de PDFs precisa de uma tela maior. Use um computador para juntar arquivos.</Alert>
      </div>

      <div className="hidden lg:block">
        <Card>
          <StepTitle
            number={1}
            title="Selecione os arquivos"
            description="Envie PDFs e/ou adicione certificados do banco — pode misturar. A ordem da lista é a ordem no arquivo final: arraste para reorganizar, ou ordene."
            aside={
              <Button variant="secondary" onClick={() => setPicking(true)} disabled={running}>
                + Certificados do banco
              </Button>
            }
          />
          {missingFiles.length > 0 && (
            <div className="mb-4">
              <Alert kind="info">
                Repetindo um agrupamento: os certificados do banco já estão na lista. Envie de novo{" "}
                {missingFiles.map((n) => `“${n}”`).join(", ")} — arquivos enviados não ficam guardados — e ajuste a ordem.
              </Alert>
            </div>
          )}
          <FileDrop
            active={items.length > 0}
            accept=".pdf"
            multiple
            label="Clique ou arraste os PDFs aqui"
            hint="Pode enviar vários de uma vez; novos arquivos entram no fim da lista"
            onFiles={(added) => addFiles([...added].sort((a, b) => collator.compare(a.name, b.name)))}
            disabled={running}
          />

          {items.length > 0 && (
            <>
              <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-ink-500">Ordenar:</span>
                <Button variant="ghost" onClick={() => sortBy("az")}>
                  Nome A–Z
                </Button>
                <Button variant="ghost" onClick={() => sortBy("za")}>
                  Nome Z–A
                </Button>
                {certCount > 0 && (
                  <Button variant="ghost" onClick={() => sortBy("course")}>
                    Curso/edição
                  </Button>
                )}
                <Button variant="ghost" onClick={() => sortBy("upload")}>
                  Ordem de envio
                </Button>
                <span className="ml-auto text-ink-500">
                  {items.length} item{items.length === 1 ? "" : "s"}
                  {fileItems.length > 0 && pagesKnown ? ` · ${totalPages} página${totalPages === 1 ? "" : "s"} dos arquivos` : ""}
                  {certCount > 0 ? ` · ${certCount} do banco` : ""}
                </span>
              </div>

              <ol className="mt-3 space-y-2">
                {items.map((item, i) => {
                  const source = sourceOf(item);
                  return (
                    <li
                      key={item.id}
                      draggable
                      onDragStart={(e) => {
                        dragFrom.current = i;
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        if (dragFrom.current !== null && dragFrom.current !== i) {
                          move(dragFrom.current, i);
                          dragFrom.current = i;
                        }
                      }}
                      onDragEnd={() => (dragFrom.current = null)}
                      className="flex cursor-grab items-center gap-4 rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm active:cursor-grabbing"
                    >
                      <span aria-hidden className="text-ink-300">⋮⋮</span>
                      <span className="w-6 tabular-nums text-ink-400">{i + 1}.</span>
                      <div className="shrink-0 overflow-hidden rounded border border-ink-100">
                        {source?.doc ? (
                          <PdfThumbnail doc={source.doc} page={1} width={56} />
                        ) : (
                          <div className="flex h-10 w-14 items-center justify-center bg-brand-50 text-[10px] font-semibold text-brand-700">
                            {item.cert ? "banco" : source?.problem ? "erro" : "…"}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink-800">{nameOf(item)}</p>
                        <p className="flex items-center gap-2 text-xs text-ink-400">
                          {item.cert ? (
                            <>
                              {item.cert.status && <Pill tone={STATUS_TONE[item.cert.status]}>{CERTIFICATE_STATUS[item.cert.status]}</Pill>}
                              {item.cert.courseName && `${item.cert.courseName} · ${item.cert.editionName}`}
                            </>
                          ) : source?.problem ? (
                            source.problem
                          ) : (
                            `${source?.pages ?? "…"} página${source?.pages === 1 ? "" : "s"} · ${formatBytes(source?.file.size ?? 0)}`
                          )}
                        </p>
                      </div>
                      <button type="button" aria-label="Subir" onClick={() => move(i, i - 1)} disabled={i === 0} className="rounded px-1.5 text-ink-500 hover:bg-ink-100 disabled:opacity-30">
                        ↑
                      </button>
                      <button type="button" aria-label="Descer" onClick={() => move(i, i + 1)} disabled={i === items.length - 1} className="rounded px-1.5 text-ink-500 hover:bg-ink-100 disabled:opacity-30">
                        ↓
                      </button>
                      <button type="button" onClick={() => duplicate(i)} className="rounded px-2 py-0.5 text-xs text-brand-700 hover:bg-brand-50">
                        Duplicar
                      </button>
                      <button type="button" aria-label={`Remover ${nameOf(item)}`} onClick={() => remove(i)} className="rounded px-1.5 text-red-500 hover:bg-red-50">
                        ✕
                      </button>
                    </li>
                  );
                })}
              </ol>

              <div className="mt-5 flex flex-wrap items-end gap-3">
                <label className="text-sm">
                  <span className="mb-1 block text-[11px] font-semibold tracking-wider text-ink-500 uppercase">Nome do arquivo</span>
                  <span className="flex items-center gap-1">
                    <input className={`${fieldClass} w-72`} value={outputName} onChange={(e) => setOutputName(e.target.value)} />
                    <span className="text-ink-400">.pdf</span>
                  </span>
                </label>
              </div>
            </>
          )}

          {problems.length > 0 && (
            <div className="mt-4">
              <Alert kind="warning">
                Não consegui abrir {problems.map((p) => `“${p.file.name}”`).join(", ")} no navegador. Remova da lista ou envie mesmo assim
                para a API tentar.
              </Alert>
            </div>
          )}

          <div className="mt-4 flex gap-3">
            <Button onClick={onRun} loading={running} disabled={items.length === 0}>
              {running ? "Unindo..." : `Unir ${items.length} ite${items.length === 1 ? "m" : "ns"}`}
            </Button>
            {items.length > 0 && (
              <Button variant="secondary" onClick={clear} disabled={running}>
                Limpar lista
              </Button>
            )}
          </div>

          <div className="mt-4">
            <JobStatus<MergeResponse> runner={runner} onDone={setResult} />
          </div>
          {error && (
            <div className="mt-4">
              <Alert kind="error">{error}</Alert>
            </div>
          )}
          {result && (
            <div className="mt-4">
              <Alert kind="success">
                <p className="mb-3 font-medium">
                  {result.count} itens unidos em um arquivo de {result.pageCount} página{result.pageCount === 1 ? "" : "s"}.
                </p>
                <DownloadButton download={result.download} />
              </Alert>
            </div>
          )}
        </Card>
      </div>

      {picking && (
        <Modal title="Adicionar certificados do banco" onClose={() => setPicking(false)}>
          <CertificatePicker filters={pickFilters} onFilters={setPickFilters} selected={picked} onSelected={setPicked} />
          <p className="mt-3 text-xs text-ink-500">
            Assinados entram como o PDF do Certisign; os outros são desenhados pelo template (sem assinatura).
          </p>
          <div className="mt-4 flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setPicking(false)}>
              Cancelar
            </Button>
            <Button onClick={addCertificates} disabled={picked.size === 0}>
              Adicionar {picked.size || ""} à lista
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
