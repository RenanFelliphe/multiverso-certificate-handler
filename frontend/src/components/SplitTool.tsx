"use client";

import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import {
  BUILTIN_PRESETS,
  compactPages,
  detectCertisignTail,
  nameFiles,
  planSplit,
  resolveDetections,
  resolveRoles,
  rolesToRules,
  rulesForPreset,
  templateRecognizer,
  type NamingRule,
  type PageAssignment,
  type PageRole,
  type Recognized,
  type SplitConfig,
  type SplitMode,
} from "@certificados/page-planner";
import { formatBytes, getConfig, startSplitJob, type SplitResponse } from "@/lib/api";
import { useJobRunner } from "@/lib/jobs";
import { closePdf, openPdf, readPageTexts, type PdfDoc } from "@/lib/pdf";
import { createPreset, deletePreset, listPresets, recognizePages, updatePreset, type ToolPreset } from "@/lib/tools";
import { PdfThumbnail } from "./PdfThumbnail";
import { JobStatus } from "./JobStatus";
import { Alert, Button, Card, DownloadButton, FileDrop, Modal, StepTitle, fieldClass } from "./ui";

const ROLE_LABEL: Record<PageRole, string> = { split: "Separar", exclude: "Excluir", attach: "Anexar" };
const ROLE_STYLE: Record<PageRole, string> = {
  split: "border-ink-200 bg-white",
  exclude: "border-red-200 bg-red-50/70 opacity-60",
  attach: "border-amber-300 bg-amber-50",
};
const ROLE_BADGE: Record<PageRole, string> = {
  split: "bg-ink-100 text-ink-600",
  exclude: "bg-red-100 text-red-700",
  attach: "bg-amber-100 text-amber-800",
};

const PREVIEW_LIMIT = 300;

type ModeKind = SplitMode["kind"];
type NamingKind = NamingRule["kind"];

function freshRoles(total: number): PageAssignment[] {
  return Array.from({ length: total }, (_, i) => ({ page: i + 1, role: "split", ownFile: false, position: "after" }));
}

export function SplitTool({ repeat = null }: { repeat?: { config: SplitConfig; sourceFileName: string } | null }) {
  const [file, setFile] = useState<File | null>(null);
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [opening, setOpening] = useState(false);
  const [texts, setTexts] = useState<string[] | null>(null);
  const [textProgress, setTextProgress] = useState(0);
  const [recognizer, setRecognizer] = useState<((text: string) => Recognized | null) | null>(null);
  // Names looked up in the database (F7), page by page; null while loading or when it failed.
  const [dbLookup, setDbLookup] = useState<{ for: string[]; value: { pages: (Recognized | null)[]; notes: string[] } | "failed" } | null>(
    null
  );
  const [saved, setSaved] = useState<ToolPreset<SplitConfig>[]>([]);
  /** Save dialog: true = new preset, a preset = overwrite it. */
  const [saving, setSaving] = useState<boolean | ToolPreset<SplitConfig>>(false);
  const repeatApplied = useRef(false);

  const [roles, setRoles] = useState<PageAssignment[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [modeKind, setModeKind] = useState<ModeKind>("single");
  const [everyN, setEveryN] = useState("2");
  const [ranges, setRanges] = useState("");
  const [output, setOutput] = useState<"zip" | "single">("zip");
  const [namingKind, setNamingKind] = useState<NamingKind>("recognize");
  const [pattern, setPattern] = useState("Certificado - {n}");
  const [presetId, setPresetId] = useState("");
  const [sheets, setSheets] = useState("1");
  const [presetNote, setPresetNote] = useState<{ kind: "info" | "warning"; text: string } | null>(null);

  const runner = useJobRunner("split");
  const running = runner.busy;
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SplitResponse | null>(null);

  // Drag selection over the thumbnails.
  const drag = useRef<{ active: boolean; select: boolean }>({ active: false, select: true });
  const anchor = useRef<number | null>(null);

  useEffect(() => {
    getConfig()
      .then((config) => setRecognizer(() => templateRecognizer(config.paragraphTemplate)))
      .catch(() => setRecognizer(null));
    const stop = () => {
      drag.current.active = false;
    };
    window.addEventListener("pointerup", stop);
    listPresets<SplitConfig>("split").then(setSaved, () => setSaved([]));
    return () => window.removeEventListener("pointerup", stop);
  }, []);

  // Page text (for the Certisign detection and the names), read in the background.
  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    readPageTexts(doc, (n) => !cancelled && setTextProgress(n))
      .then((t) => !cancelled && setTexts(t))
      .catch(() => !cancelled && setTexts(new Array(doc.numPages).fill("")));
    return () => {
      cancelled = true;
    };
  }, [doc]);

  // Who each page belongs to, looked up in the database — the same lookup the API does when splitting.
  useEffect(() => {
    if (!texts) return;
    let cancelled = false;
    recognizePages(texts)
      .then((r) => !cancelled && setDbLookup({ for: texts, value: r }))
      .catch(() => !cancelled && setDbLookup({ for: texts, value: "failed" }));
    return () => {
      cancelled = true;
    };
  }, [texts]);

  // Only the lookup made for the texts on screen counts (another file may still be answering).
  const dbNames = dbLookup && dbLookup.for === texts ? dbLookup.value : null;
  const total = doc?.numPages ?? 0;
  const mode: SplitMode =
    modeKind === "everyN" ? { kind: "everyN", n: Number(everyN) } : modeKind === "ranges" ? { kind: "ranges", ranges } : { kind: "single" };
  const naming: NamingRule = namingKind === "pattern" ? { kind: "pattern", pattern } : { kind: namingKind };
  const config: SplitConfig = { rules: rolesToRules(roles), mode, output, naming };
  const plan = doc ? planSplit(total, config) : null;
  const named =
    plan && file
      ? nameFiles(plan, naming, {
          sourceFileName: file.name,
          recognize:
            dbNames && dbNames !== "failed"
              ? (f) => dbNames.pages[f.contentPages[0] - 1] ?? null
              : texts && recognizer
                ? (f) => recognizer(texts[f.contentPages[0] - 1] ?? "")
                : undefined,
        })
      : null;
  const namesPending = namingKind === "recognize" && (!texts || dbNames === null || (dbNames === "failed" && !recognizer));
  const recognitionNotes = dbNames && dbNames !== "failed" ? dbNames.notes : [];
  const certisignTail = texts ? detectCertisignTail(texts) : null;
  const attached = roles.filter((r) => r.role === "attach");

  const clearResult = () => {
    setResult(null);
    setError(null);
  };

  const onFile = async (f: File) => {
    clearResult();
    setOpening(true);
    setTexts(null);
    setTextProgress(0);
    setPresetId("");
    setPresetNote(null);
    setSelected(new Set());
    try {
      const opened = await openPdf(f);
      closePdf(doc);
      setDoc(opened);
      setFile(f);
      setRoles(freshRoles(opened.numPages));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setOpening(false);
    }
  };

  const updateRoles = (next: PageAssignment[]) => {
    setRoles(next);
    clearResult();
  };

  const setRoleOf = (pages: Set<number>, role: PageRole) => {
    updateRoles(roles.map((r) => (pages.has(r.page) ? { ...r, role } : r)));
  };

  const patchAttached = (page: number, patch: Partial<PageAssignment>) => {
    updateRoles(roles.map((r) => (r.page === page ? { ...r, ...patch } : r)));
  };

  /** Puts a configuration (built-in preset, saved preset, repeated run) on screen. */
  const applyConfig = (built: SplitConfig, pageTexts: string[], label: string | null) => {
    const { config: resolved, detections } = resolveDetections(built, pageTexts);
    const plainRules = resolved.rules.filter((r) => r.select.kind === "pages");
    const { roles: next, errors } = resolveRoles(total, plainRules);
    updateRoles(next);
    setModeKind(built.mode.kind);
    if (built.mode.kind === "everyN") setEveryN(String(built.mode.n));
    if (built.mode.kind === "ranges") setRanges(built.mode.ranges);
    setOutput(built.output);
    setNamingKind(built.naming.kind);
    if (built.naming.kind === "pattern") setPattern(built.naming.pattern);
    if (errors.length > 0) {
      setPresetNote({ kind: "warning", text: `Parte da configuração não se aplica a este PDF: ${errors.join("; ")}` });
      return;
    }
    if (label) setPresetNote({ kind: "info", text: label });
    return detections;
  };

  const applyPresetDetections = (detections: ReturnType<typeof resolveDetections>["detections"] | undefined) => {
    if (!detections || detections.length === 0) return;
    const missing = detections.filter((d) => !d.pages);
    if (missing.length > 0) {
      setPresetNote({
        kind: "warning",
        text: "Não encontrei o bloco final do Certisign (nenhuma página com “PROTOCOLO DE ASSINATURA”). Marque as páginas finais como “Anexar” manualmente.",
      });
    } else {
      const found = detections.find((d) => d.pages)?.pages;
      if (found) {
        const count = found.to - found.from + 1;
        setPresetNote({
          kind: "info",
          text: `Bloco final do Certisign detectado: página${count === 1 ? "" : "s"} ${compactPages(
            Array.from({ length: count }, (_, i) => found.from + i)
          )} (${count} página${count === 1 ? "" : "s"}), anexado${count === 1 ? "" : "s"} a todos os arquivos.`,
        });
      }
    }
  };

  const applyPreset = (id: string, sheetCount: number) => {
    setPresetId(id);
    setPresetNote(null);
    if (!texts) return;
    if (id.startsWith("saved:")) {
      const preset = saved.find((p) => `saved:${p.id}` === id);
      if (preset) applyPresetDetections(applyConfig(preset.config, texts, `Predefinição “${preset.name}” aplicada.`));
      return;
    }
    const preset = BUILTIN_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    applyPresetDetections(applyConfig(preset.build(sheetCount), texts, null));
  };

  // Repeating a run from the history: applied once the new file's text is read.
  useEffect(() => {
    if (!repeat || !texts || !doc || repeatApplied.current) return;
    repeatApplied.current = true;
    applyPresetDetections(applyConfig(repeat.config, texts, "Configuração da execução repetida aplicada."));
  }, [texts, doc]); // eslint-disable-line react-hooks/exhaustive-deps

  // --- selection ---------------------------------------------------------
  const toggle = (page: number, value?: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const on = value ?? !next.has(page);
      if (on) next.add(page);
      else next.delete(page);
      return next;
    });
  };

  const onCardPointerDown = (page: number, e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.shiftKey && anchor.current !== null) {
      const [a, b] = [Math.min(anchor.current, page), Math.max(anchor.current, page)];
      setSelected((prev) => {
        const next = new Set(prev);
        for (let p = a; p <= b; p += 1) next.add(p);
        return next;
      });
      return;
    }
    const select = !selected.has(page);
    drag.current = { active: true, select };
    anchor.current = page;
    toggle(page, select);
  };

  const onCardPointerEnter = (page: number) => {
    if (drag.current.active) toggle(page, drag.current.select);
  };

  const onRun = async () => {
    if (!file || !plan?.ok) return;
    clearResult();
    try {
      // Chunked job (50 pages per part); progress and errors in <JobStatus>.
      const done = await runner.run(() => startSplitJob(file, config));
      setResult(done.result as unknown as SplitResponse);
    } catch {
      // shown by <JobStatus>
    }
  };

  return (
    <>
      <div className="lg:hidden">
        <Alert kind="info">O separador de PDF precisa de uma tela maior. Use um computador para separar arquivos.</Alert>
      </div>

      <div className="hidden space-y-6 lg:block">
        <Card>
          <StepTitle
            number={1}
            title="Envie o PDF"
            description="Qualquer PDF — por exemplo, o arquivo devolvido pelo Portal de Assinaturas Certisign. As miniaturas são geradas no seu computador, sem esperar o envio."
          />
          <FileDrop
            accept=".pdf"
            active={!!file}
            label={opening ? "Abrindo..." : file ? file.name : "Clique ou arraste o PDF aqui"}
            hint={file ? `${total} página${total === 1 ? "" : "s"} · ${formatBytes(file.size)} — envie outro para substituir` : "Apenas .pdf"}
            onFiles={([f]) => onFile(f)}
            disabled={running || opening}
          />
          {repeat && !doc && (
            <div className="mt-4">
              <Alert kind="info">
                Repetindo uma separação{repeat.sourceFileName ? ` de “${repeat.sourceFileName}”` : ""}: envie o PDF de novo (os arquivos
                enviados não ficam guardados) e a mesma configuração será aplicada.
              </Alert>
            </div>
          )}
          {error && !doc && (
            <div className="mt-4">
              <Alert kind="error">{error}</Alert>
            </div>
          )}
          {!(doc && file && plan) && (
            <div className="mt-4">
              <JobStatus<SplitResponse> runner={runner} onDone={setResult} />
            </div>
          )}
        </Card>

        {doc && file && plan && (
          <>
            <Card>
              <StepTitle
                number={2}
                title="Escolha o papel de cada página"
                description="Clique para selecionar (arraste para selecionar várias, Shift+clique para um intervalo) e aplique um papel. Páginas anexadas entram em todos os arquivos."
                aside={
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-xs font-semibold text-ink-500" htmlFor="split-preset">
                      Predefinição
                    </label>
                    <select
                      id="split-preset"
                      className={fieldClass}
                      value={presetId}
                      disabled={!texts}
                      onChange={(e) => applyPreset(e.target.value, Number(sheets) || 1)}
                    >
                      <option value="">{texts ? "Nenhuma" : `Lendo texto… ${textProgress}/${total}`}</option>
                      <optgroup label="Do sistema">
                        {BUILTIN_PRESETS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </optgroup>
                      {saved.length > 0 && (
                        <optgroup label="Salvas">
                          {saved.map((p) => (
                            <option key={p.id} value={`saved:${p.id}`}>
                              {p.name}
                              {p.createdBy ? ` — ${p.createdBy.name}` : ""}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                    <Button variant="ghost" onClick={() => setSaving(true)} disabled={!plan.ok}>
                      Salvar como predefinição
                    </Button>
                    {(() => {
                      const current = saved.find((p) => `saved:${p.id}` === presetId);
                      if (!current?.canEdit) return null;
                      return (
                        <>
                          <Button variant="ghost" onClick={() => setSaving(current)}>
                            Atualizar
                          </Button>
                          <Button
                            variant="ghost"
                            onClick={() => {
                              if (!window.confirm(`Apagar a predefinição “${current.name}” para todos?`)) return;
                              void deletePreset(current.id)
                                .then(() => {
                                  setSaved((list) => list.filter((p) => p.id !== current.id));
                                  setPresetId("");
                                  setPresetNote(null);
                                })
                                .catch((err: Error) => setPresetNote({ kind: "warning", text: err.message }));
                            }}
                          >
                            Apagar
                          </Button>
                        </>
                      );
                    })()}
                    {BUILTIN_PRESETS.find((p) => p.id === presetId)?.askSheets && (
                      <label className="flex items-center gap-2 text-sm text-ink-600">
                        <input
                          aria-label="Páginas por aluno"
                          type="number"
                          min={1}
                          max={10}
                          className={`${fieldClass} w-20`}
                          value={sheets}
                          onChange={(e) => {
                            setSheets(e.target.value);
                            if (Number(e.target.value) >= 1) applyPreset(presetId, Number(e.target.value));
                          }}
                        />
                        página(s) por aluno
                      </label>
                    )}
                  </div>
                }
              />

              {certisignTail && !presetId && (
                <div className="mb-4">
                  <Alert kind="info">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <span>Este PDF parece ter sido assinado pelo Certisign (protocolo a partir da página {certisignTail.from}).</span>
                      <Button variant="secondary" onClick={() => applyPreset("certisign", Number(sheets) || 1)}>
                        Usar “Retorno Certisign”
                      </Button>
                    </div>
                  </Alert>
                </div>
              )}
              {presetNote && (
                <div className="mb-4">
                  <Alert kind={presetNote.kind}>{presetNote.text}</Alert>
                </div>
              )}

              {/* top-16: below the sticky app header (components/Header.tsx) */}
              <div className="sticky top-16 z-10 -mx-2 mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-white/95 px-2 py-2 backdrop-blur">
                <span className="text-sm text-ink-600">
                  {selected.size > 0 ? `${selected.size} selecionada${selected.size === 1 ? "" : "s"}:` : "Nenhuma página selecionada"}
                </span>
                {(["split", "exclude", "attach"] as PageRole[]).map((role) => (
                  <Button
                    key={role}
                    variant="secondary"
                    disabled={selected.size === 0}
                    onClick={() => {
                      setRoleOf(selected, role);
                      setSelected(new Set());
                    }}
                  >
                    {role === "attach" ? "Anexar a todos" : ROLE_LABEL[role]}
                  </Button>
                ))}
                <span className="mx-1 h-5 w-px bg-ink-200" />
                <Button variant="ghost" onClick={() => setSelected(new Set(roles.map((r) => r.page)))}>
                  Selecionar todas
                </Button>
                <Button variant="ghost" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>
                  Limpar seleção
                </Button>
              </div>

              <div className="grid select-none grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3">
                {roles.map((r) => {
                  const isSelected = selected.has(r.page);
                  return (
                    <div
                      key={r.page}
                      role="button"
                      tabIndex={0}
                      aria-pressed={isSelected}
                      aria-label={`Página ${r.page}: ${ROLE_LABEL[r.role]}`}
                      onPointerDown={(e) => onCardPointerDown(r.page, e)}
                      onPointerEnter={() => onCardPointerEnter(r.page)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggle(r.page);
                        }
                      }}
                      className={`flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 p-2 transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 ${ROLE_STYLE[r.role]} ${
                        isSelected ? "!border-brand-500 ring-2 ring-brand-200" : ""
                      }`}
                    >
                      <PdfThumbnail doc={doc} page={r.page} width={120} />
                      <div className="flex w-full items-center justify-between gap-1 text-xs">
                        <span className="font-semibold tabular-nums text-ink-700">{r.page}</span>
                        <span className={`rounded-full px-2 py-0.5 font-semibold ${ROLE_BADGE[r.role]}`}>{ROLE_LABEL[r.role]}</span>
                      </div>
                      <div className="flex w-full overflow-hidden rounded-lg border border-ink-200 text-[11px]" onPointerDown={(e) => e.stopPropagation()}>
                        {(["split", "exclude", "attach"] as PageRole[]).map((role) => (
                          <button
                            key={role}
                            type="button"
                            title={ROLE_LABEL[role]}
                            onClick={() => setRoleOf(new Set([r.page]), role)}
                            className={`flex-1 py-1 font-medium ${r.role === role ? "bg-brand-600 text-white" : "bg-white text-ink-500 hover:bg-ink-50"}`}
                          >
                            {role === "split" ? "Sep." : role === "exclude" ? "Excl." : "Anex."}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              {attached.length > 0 && (
                <div className="mt-5 space-y-2 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
                  <p className="text-sm font-semibold text-ink-900">Páginas anexadas a todos os arquivos</p>
                  {attached.map((r) => (
                    <div key={r.page} className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-ink-700">
                      <span className="w-24 font-medium">Página {r.page}</span>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          className="accent-brand-600"
                          checked={r.ownFile}
                          onChange={(e) => patchAttached(r.page, { ownFile: e.target.checked })}
                        />
                        também gerar arquivo só com ela
                      </label>
                      <span className="flex items-center gap-3">
                        Posição:
                        {(["before", "after"] as const).map((position) => (
                          <label key={position} className="flex items-center gap-1">
                            <input
                              type="radio"
                              className="accent-brand-600"
                              name={`pos-${r.page}`}
                              checked={r.position === position}
                              onChange={() => patchAttached(r.page, { position })}
                            />
                            {position === "before" ? "antes" : "depois"}
                          </label>
                        ))}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <StepTitle number={3} title="Divisão, saída e nomes" />
              <div className="grid gap-6 lg:grid-cols-3">
                <fieldset className="space-y-2 text-sm">
                  <legend className="mb-2 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">Modo</legend>
                  <Radio name="mode" checked={modeKind === "single"} onChange={() => (setModeKind("single"), clearResult())}>
                    Uma página por arquivo
                  </Radio>
                  <Radio name="mode" checked={modeKind === "everyN"} onChange={() => (setModeKind("everyN"), clearResult())}>
                    A cada
                    <input
                      type="number"
                      min={1}
                      aria-label="Páginas por arquivo"
                      className={`${fieldClass} mx-2 w-16 py-1`}
                      value={everyN}
                      onFocus={() => setModeKind("everyN")}
                      onChange={(e) => (setEveryN(e.target.value), clearResult())}
                    />
                    páginas
                  </Radio>
                  <Radio name="mode" checked={modeKind === "ranges"} onChange={() => (setModeKind("ranges"), clearResult())}>
                    Intervalos
                  </Radio>
                  {modeKind === "ranges" && (
                    <input
                      className={`${fieldClass} w-full`}
                      placeholder="ex.: 1-2, 3, 4-6"
                      value={ranges}
                      onChange={(e) => (setRanges(e.target.value), clearResult())}
                    />
                  )}
                </fieldset>

                <fieldset className="space-y-2 text-sm">
                  <legend className="mb-2 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">Saída</legend>
                  <Radio name="output" checked={output === "zip"} onChange={() => (setOutput("zip"), clearResult())}>
                    ZIP com um PDF por arquivo
                  </Radio>
                  <Radio name="output" checked={output === "single"} onChange={() => (setOutput("single"), clearResult())}>
                    PDF único com o resultado
                  </Radio>
                  <p className="text-xs text-ink-400">Para remover páginas: marque-as como “Excluir” e escolha PDF único.</p>
                </fieldset>

                <fieldset className="space-y-2 text-sm" disabled={output === "single"}>
                  <legend className="mb-2 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">Nomes</legend>
                  <select
                    className={`${fieldClass} w-full`}
                    value={namingKind}
                    onChange={(e) => (setNamingKind(e.target.value as NamingKind), clearResult())}
                  >
                    <option value="recognize">Reconhecer aluno e curso</option>
                    <option value="pages">Número das páginas</option>
                    <option value="pattern">Padrão próprio</option>
                  </select>
                  {namingKind === "pattern" && (
                    <>
                      <input className={`${fieldClass} w-full`} value={pattern} onChange={(e) => (setPattern(e.target.value), clearResult())} />
                      <p className="text-xs text-ink-400">
                        <code>{"{n}"}</code> = número do arquivo · <code>{"{paginas}"}</code> = páginas
                      </p>
                    </>
                  )}
                </fieldset>
              </div>
            </Card>

            <Card>
              <StepTitle
                number={4}
                title="Prévia do resultado"
                description={
                  plan.ok
                    ? output === "single"
                      ? `Um PDF com ${plan.singlePages.length} página${plan.singlePages.length === 1 ? "" : "s"}: ${compactPages(plan.singlePages)}`
                      : `${plan.files.length} arquivo${plan.files.length === 1 ? "" : "s"} no ZIP`
                    : "Corrija a configuração para ver a prévia."
                }
              />

              <div className="space-y-3">
                {plan.errors.length > 0 && (
                  <Alert kind="error">
                    <ul className="list-disc space-y-0.5 pl-5">
                      {plan.errors.map((e) => (
                        <li key={e}>{capitalize(e)}</li>
                      ))}
                    </ul>
                  </Alert>
                )}
                {(() => {
                  const warnings = [
                    ...plan.warnings,
                    ...(output === "zip" && !namesPending && named ? named.warnings : []),
                    ...(output === "zip" && namingKind === "recognize" ? recognitionNotes : []),
                  ];
                  return (
                    warnings.length > 0 && (
                      <Alert kind="warning">
                        <ul className="list-disc space-y-0.5 pl-5">
                          {warnings.slice(0, 20).map((w) => (
                            <li key={w}>{capitalize(w)}</li>
                          ))}
                          {warnings.length > 20 && <li>… e mais {warnings.length - 20} avisos</li>}
                        </ul>
                      </Alert>
                    )
                  );
                })()}
                {certisignTail && (
                  <Alert kind="warning">
                    Separar um PDF assinado invalida a assinatura digital de cada arquivo; a validade fica pelo protocolo e pelo QR
                    Code anexados.
                  </Alert>
                )}

                {plan.ok && output === "zip" && named && (
                  <div className="max-h-96 overflow-auto rounded-xl border border-ink-200">
                    <table className="w-full text-left text-sm">
                      <thead className="sticky top-0 bg-ink-50 text-[11px] tracking-wider text-ink-500 uppercase">
                        <tr>
                          <th className="px-3 py-2.5 font-semibold">#</th>
                          <th className="px-3 py-2.5 font-semibold">Páginas</th>
                          <th className="px-3 py-2.5 font-semibold">Arquivo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {named.files.slice(0, PREVIEW_LIMIT).map((f) => (
                          <tr key={f.n} className="border-t border-ink-100">
                            <td className="px-3 py-2 tabular-nums text-ink-400">{f.n}</td>
                            <td className="px-3 py-2 tabular-nums text-ink-700">{f.label}</td>
                            <td className="px-3 py-2 text-ink-900">
                              {namesPending && f.kind === "group" ? (
                                <span className="text-ink-400">lendo o texto das páginas…</span>
                              ) : (
                                f.fileName
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {named.files.length > PREVIEW_LIMIT && (
                      <p className="border-t border-ink-100 px-3 py-2 text-xs text-ink-500">
                        … e mais {named.files.length - PREVIEW_LIMIT} arquivos
                      </p>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <Button onClick={onRun} loading={running} disabled={!plan.ok}>
                    {running ? "Separando..." : "Separar"}
                  </Button>
                </div>

                <JobStatus<SplitResponse> runner={runner} onDone={setResult} />
                {error && <Alert kind="error">{error}</Alert>}
                {result && (
                  <Alert kind="success">
                    <p className="mb-3 font-medium">
                      {result.output === "single"
                        ? "PDF pronto."
                        : `${result.files.length} arquivo${result.files.length === 1 ? "" : "s"} gerado${result.files.length === 1 ? "" : "s"}.`}
                    </p>
                    <DownloadButton download={result.download} />
                    {result.warnings.length > 0 && (
                      <ul className="mt-3 list-disc space-y-0.5 pl-5 text-amber-900">
                        {result.warnings.map((w) => (
                          <li key={w}>{capitalize(w)}</li>
                        ))}
                      </ul>
                    )}
                  </Alert>
                )}
              </div>
            </Card>
          </>
        )}
      </div>

      {saving && doc && (
        <SavePresetDialog
          target={saving === true ? null : saving}
          roles={roles}
          tail={certisignTail ? { from: certisignTail.from, to: certisignTail.to } : null}
          base={{ mode, output, naming }}
          onClose={() => setSaving(false)}
          onSaved={(preset) => {
            setSaved((list) => [...list.filter((p) => p.id !== preset.id), preset].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")));
            setPresetId(`saved:${preset.id}`);
            setPresetNote({ kind: "info", text: `Predefinição “${preset.name}” salva — fica disponível para todos.` });
            setSaving(false);
          }}
        />
      )}
    </>
  );
}

/**
 * Saving the configuration on screen as a preset (design §5.6–5.7): page
 * numbers fixed or counted from the end, and the Certisign block stored as
 * its detection when the attached pages are exactly that block.
 */
function SavePresetDialog({
  target,
  roles,
  tail,
  base,
  onClose,
  onSaved,
}: {
  target: ToolPreset<SplitConfig> | null;
  roles: PageAssignment[];
  tail: { from: number; to: number } | null;
  base: Omit<SplitConfig, "rules">;
  onClose: () => void;
  onSaved: (preset: ToolPreset<SplitConfig>) => void;
}) {
  const [name, setName] = useState(target?.name ?? "");
  const [relative, setRelative] = useState(true);
  const tailAttached = !!tail && roles.slice(tail.from - 1, tail.to).every((r) => r.role === "attach");
  const [detect, setDetect] = useState(tailAttached);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasMarked = roles.some((r) => r.role !== "split");

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const config: SplitConfig = { ...base, rules: rulesForPreset(roles, { relative, tail: detect ? tail : null }) };
      const preset = target ? await updatePreset(target.id, { name, config }) : await createPreset("split", name, config);
      onSaved(preset as ToolPreset<SplitConfig>);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={target ? `Atualizar “${target.name}”` : "Salvar como predefinição"} onClose={onClose}>
      <div className="space-y-4 text-sm text-ink-700">
        <label className="block">
          <span className="mb-1 block font-semibold">Nome</span>
          <input className={`${fieldClass} w-full`} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        {hasMarked && (
          <fieldset className="space-y-2">
            <legend className="mb-1 font-semibold">Páginas marcadas (excluir / anexar)</legend>
            <Radio name="preset-pages" checked={relative} onChange={() => setRelative(true)}>
              Contadas a partir do fim (“últimas 2”) — serve para PDFs de outro tamanho
            </Radio>
            <Radio name="preset-pages" checked={!relative} onChange={() => setRelative(false)}>
              Números fixos (página 1, 2…)
            </Radio>
          </fieldset>
        )}
        {tailAttached && (
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-brand-600" checked={detect} onChange={(e) => setDetect(e.target.checked)} />
            Detectar o bloco final do Certisign pelo texto (o tamanho muda de um PDF para outro)
          </label>
        )}
        <p className="text-xs text-ink-500">Predefinições ficam disponíveis para todos os usuários.</p>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={save} loading={busy} disabled={name.trim().length === 0}>
            Salvar
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function Radio({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-ink-700">
      <input type="radio" name={name} checked={checked} onChange={onChange} className="accent-brand-600" />
      <span className="flex items-center">{children}</span>
    </label>
  );
}
