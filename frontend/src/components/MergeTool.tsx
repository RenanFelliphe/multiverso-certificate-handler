"use client";

import { useRef, useState } from "react";
import { formatBytes, startMergeJob, type MergeResponse } from "@/lib/api";
import { useJobRunner } from "@/lib/jobs";
import { closePdf, openPdf, type PdfDoc } from "@/lib/pdf";
import { PdfThumbnail } from "./PdfThumbnail";
import { JobStatus } from "./JobStatus";
import { Alert, Button, Card, DownloadButton, FileDrop, StepTitle, fieldClass } from "./ui";

/** An uploaded file (uploaded once, however many times it's in the list). */
interface Source {
  key: number;
  file: File;
  doc: PdfDoc | null;
  pages: number | null;
  problem: string | null;
}

/** A line of the result; duplicates point to the same source. */
interface Item {
  id: number;
  sourceKey: number;
}

export function MergeTool() {
  const [sources, setSources] = useState<Source[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [outputName, setOutputName] = useState("certificados-unidos");
  const runner = useJobRunner("merge");
  const running = runner.busy;
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MergeResponse | null>(null);
  const nextId = useRef(1);
  const dragFrom = useRef<number | null>(null);

  const sourceOf = (item: Item) => sources.find((s) => s.key === item.sourceKey)!;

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

  const move = (from: number, to: number) => {
    if (to < 0 || to >= items.length || from === to) return;
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    changeItems(next);
  };

  const sortBy = (kind: "az" | "za" | "upload") => {
    const name = (item: Item) => sourceOf(item).file.name;
    const next = [...items].sort((a, b) =>
      kind === "upload" ? a.sourceKey - b.sourceKey || a.id - b.id : name(a).localeCompare(name(b), "pt-BR", { numeric: true }) * (kind === "az" ? 1 : -1)
    );
    changeItems(next);
  };

  const duplicate = (index: number) => {
    const next = [...items];
    next.splice(index + 1, 0, { id: nextId.current++, sourceKey: items[index].sourceKey });
    changeItems(next);
  };

  const remove = (index: number) => {
    const next = items.filter((_, i) => i !== index);
    changeItems(next);
    // Forget files no longer in the list.
    const used = new Set(next.map((i) => i.sourceKey));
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

  const totalPages = items.reduce((sum, item) => sum + (sourceOf(item)?.pages ?? 0), 0);
  const pagesKnown = items.every((item) => sourceOf(item)?.pages != null);
  const problems = sources.filter((s) => s.problem);

  const onRun = async () => {
    setError(null);
    setResult(null);
    try {
      // Each distinct file goes once; `order` points to it for every line.
      const keys = [...new Set(items.map((i) => i.sourceKey))];
      const files = keys.map((key) => sources.find((s) => s.key === key)!.file);
      const order = items.map((i) => keys.indexOf(i.sourceKey));
      // Chunked job (10 files per part); progress and errors in <JobStatus>.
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
            description="A ordem da lista é a ordem no arquivo final. Arraste para reorganizar, ou ordene por nome."
          />
          <FileDrop
            active={items.length > 0}
            accept=".pdf"
            multiple
            label="Clique ou arraste os PDFs aqui"
            hint="Pode enviar vários de uma vez; novos arquivos entram no fim da lista"
            onFiles={(added) => addFiles([...added].sort((a, b) => a.name.localeCompare(b.name, "pt-BR", { numeric: true })))}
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
                <Button variant="ghost" onClick={() => sortBy("upload")}>
                  Ordem de envio
                </Button>
                <span className="ml-auto text-ink-500">
                  {items.length} item{items.length === 1 ? "" : "s"}
                  {pagesKnown ? ` · ${totalPages} página${totalPages === 1 ? "" : "s"}` : ""}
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
                        {source.doc ? (
                          <PdfThumbnail doc={source.doc} page={1} width={56} />
                        ) : (
                          <div className="flex h-10 w-14 items-center justify-center bg-ink-50 text-[10px] text-ink-400">
                            {source.problem ? "erro" : "…"}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-ink-800">{source.file.name}</p>
                        <p className="text-xs text-ink-400">
                          {source.problem
                            ? source.problem
                            : `${source.pages ?? "…"} página${source.pages === 1 ? "" : "s"} · ${formatBytes(source.file.size)}`}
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
                      <button type="button" aria-label={`Remover ${source.file.name}`} onClick={() => remove(i)} className="rounded px-1.5 text-red-500 hover:bg-red-50">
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
              {running ? "Unindo..." : `Unir ${items.length} PDF${items.length === 1 ? "" : "s"}`}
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
                  {result.count} PDFs unidos em um arquivo de {result.pageCount} página{result.pageCount === 1 ? "" : "s"}.
                </p>
                <DownloadButton download={result.download} />
              </Alert>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
