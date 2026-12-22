"use client";

// Import (docs/navegacao.md §3, docs/cursos-alunos-dashboards/design.md §2 and §12):
// spreadsheet (CSV or .xlsx) → edition of each course → who receives
// (rule + manual decisions) → check students, homonyms and hours → import.
//
// Every choice re-runs the analysis on the API (nothing is written until
// "Importar"); the server re-reads the file again to confirm.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { EditionForm } from "@/components/EditionForm";
import { RuleBuilder, completeRule } from "@/components/import/RuleBuilder";
import { Alert, Button, Card, FileDrop, LinkButton, Modal, Pill, Spinner, Stat, StepTitle, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { formatDate, formatHours, getCourse, listCourses, type Course } from "@/lib/catalog";
import {
  analyzeImport,
  commitImport,
  renameRuleColumns,
  type AnalyzedRow,
  type Field,
  type ImportAnalysis,
  type ImportOptions,
  type ImportResult,
  type RowStatus,
  type SelectionRule,
} from "@/lib/imports";

export default function ImportPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          title="Importar"
          description="Envie a planilha da turma (CSV ou .xlsx), escolha a edição de cada curso e diga quem recebe o certificado. Nada é gravado até você confirmar."
        />
        <PageBody>
          <ImportFlow />
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

const FIELD_ORDER: Field[] = ["name", "email", "course", "hours", "completionDate", "city", "state", "phone", "birthDate", "gender", "educationLevel"];

function ImportFlow() {
  const [file, setFile] = useState<File | null>(null);
  const [options, setOptions] = useState<Omit<ImportOptions, "rule">>({ duplicates: "keep_last", saveRule: true });
  /** undefined = use the rule saved in the course. */
  const [ruleDraft, setRuleDraft] = useState<SelectionRule | null | undefined>(undefined);
  const [analysis, setAnalysis] = useState<ImportAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const sent: ImportOptions = useMemo(
    () => (ruleDraft === undefined ? options : { ...options, rule: completeRule(ruleDraft) }),
    [options, ruleDraft]
  );
  const sentKey = JSON.stringify(sent);

  // Analysis, 350 ms after the last change.
  useEffect(() => {
    if (!file) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      analyzeImport(file, JSON.parse(sentKey), controller.signal)
        .then((a) => {
          setAnalysis(a);
          setError(null);
          if (a.ruleSource === "saved") setRuleDraft((current) => (current === undefined ? a.rule : current));
        })
        .catch((err: Error) => {
          if (err.name !== "AbortError") setError(err.message);
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [file, sentKey]);

  const set = <K extends keyof ImportOptions>(key: K, value: ImportOptions[K]) => setOptions((o) => ({ ...o, [key]: value }));
  const setLine = (key: "overrides" | "students" | "hours", line: number, value: string | null) =>
    setOptions((o) => {
      const map = { ...((o[key] as Record<number, string> | undefined) ?? {}) };
      if (value === null) delete map[line];
      else map[line] = value;
      return { ...o, [key]: map };
    });

  const reset = () => {
    setFile(null);
    setAnalysis(null);
    setResult(null);
    setError(null);
    setRuleDraft(undefined);
    setOptions({ duplicates: "keep_last", saveRule: true });
  };

  const confirm = async () => {
    if (!file || !analysis?.canImport) return;
    setCommitting(true);
    setError(null);
    try {
      setResult(await commitImport(file, sent));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCommitting(false);
    }
  };

  if (result) return <ResultCard result={result} onAgain={reset} />;

  return (
    <div className="space-y-6">
      <Card>
        <StepTitle
          number={1}
          title="Planilha"
          description="CSV ou .xlsx exportado do Forms/Excel. Todas as colunas aparecem, inclusive as que não vão para o certificado."
          aside={loading ? <span className="flex items-center gap-2 text-xs text-ink-500"><Spinner /> analisando…</span> : null}
        />
        <FileDrop
          accept=".csv,.xlsx"
          label={file ? file.name : "Arraste a planilha aqui ou clique para escolher"}
          hint={file ? "Clique para trocar o arquivo" : "CSV ou .xlsx"}
          active={!!file}
          onFiles={([f]) => {
            setFile(f);
            setAnalysis(null);
            setRuleDraft(undefined);
            setOptions({ duplicates: "keep_last", saveRule: true });
          }}
        />
        {analysis && <FileSettings analysis={analysis} options={options} set={set} />}
      </Card>

      {error && <Alert kind="error">{error}</Alert>}

      {analysis && (
        <>
          <Card>
            <StepTitle number={2} title="Curso e edição" description="Cada curso da planilha precisa de uma edição aberta. Sem data de conclusão na planilha, vale o fim da edição." />
            <CoursesStep analysis={analysis} options={options} set={set} />
          </Card>

          <Card>
            <StepTitle
              number={3}
              title="Quem recebe"
              description="A planilha da turma não é a lista de aprovados: monte a regra com as colunas dela. Linhas que a regra não consegue avaliar vão para Revisar."
            />
            <RuleStep analysis={analysis} rule={ruleDraft === undefined ? analysis.rule : ruleDraft} onRule={setRuleDraft} options={options} set={set} />
          </Card>

          <Card>
            <StepTitle number={4} title="Linhas" description="Marque linhas para ignorar (Total, Média da turma) ou decida à mão quem recebe — a decisão manual vale mais que a regra e fica registrada." />
            <RowsTable analysis={analysis} options={options} setLine={setLine} onIgnore={(lines) => set("ignoredRows", lines)} />
          </Card>

          <Card>
            <StepTitle number={5} title="Conferência" description="Quem vai receber: aluno novo ou existente, homônimos, carga horária e avisos." />
            <ReviewStep analysis={analysis} options={options} setLine={setLine} set={set} />
          </Card>

          <Card className="sticky bottom-4 z-10">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap gap-3">
                <Stat label="Recebe" value={analysis.counts.receive} tone="good" />
                <Stat label="Não recebe" value={analysis.counts.reject} />
                <Stat label="Revisar" value={analysis.counts.review} tone={analysis.counts.review > 0 ? "bad" : "neutral"} />
                <Stat label="Ignoradas" value={analysis.counts.ignored} />
              </div>
              <Button onClick={confirm} disabled={!analysis.canImport || loading} loading={committing}>
                Importar {analysis.counts.receive}
              </Button>
            </div>
            {analysis.blockers.length > 0 && (
              <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-amber-800">
                {analysis.blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 1. File settings: sheet, header row, date format, column mapping
// ---------------------------------------------------------------------

type Setter = <K extends keyof ImportOptions>(key: K, value: ImportOptions[K]) => void;

function FileSettings({ analysis, options, set }: { analysis: ImportAnalysis; options: ImportOptions; set: Setter }) {
  const columnNames = analysis.columns.map((c) => c.name);
  return (
    <div className="mt-5 space-y-4">
      <div className="flex flex-wrap items-end gap-4 text-sm">
        {analysis.sheets.length > 1 && (
          <label>
            <span className="mb-1 block font-semibold text-ink-700">Aba</span>
            <select className={fieldClass} value={analysis.sheet ?? ""} onChange={(e) => set("sheet", e.target.value)}>
              {analysis.sheets.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        <label>
          <span className="mb-1 block font-semibold text-ink-700">Linha do cabeçalho</span>
          <input
            type="number"
            min={1}
            className={`${fieldClass} w-24`}
            value={analysis.headerRow}
            onChange={(e) => set("headerRow", Number(e.target.value) || null)}
          />
          <span className="ml-2 text-xs text-ink-400">
            {analysis.headerRow === analysis.headerRowDetected ? "detectada" : `detectada: ${analysis.headerRowDetected}`} · linhas acima são ignoradas
          </span>
        </label>
        {(analysis.ambiguousDateColumns.length > 0 || options.dateOrder) && (
          <label>
            <span className="mb-1 block font-semibold text-ink-700">Datas como 05/11/2026 são</span>
            <select className={fieldClass} value={options.dateOrder ?? ""} onChange={(e) => set("dateOrder", (e.target.value || null) as ImportOptions["dateOrder"])}>
              <option value="">— escolha —</option>
              <option value="dmy">dia/mês (5 de novembro)</option>
              <option value="mdy">mês/dia (11 de maio — Forms)</option>
            </select>
          </label>
        )}
      </div>
      <p className="text-xs text-ink-500">
        {analysis.rows.length} linha(s) de dados · {analysis.columns.length} coluna(s)
        {analysis.emptyRowsSkipped > 0 && ` · ${analysis.emptyRowsSkipped} linha(s) vazia(s) ignorada(s)`} · contam como vazio: {analysis.emptyMarkers.join(", ")}
      </p>
      {analysis.warnings.map((w) => (
        <Alert key={w} kind="warning">
          {w}
        </Alert>
      ))}
      <details className="rounded-xl border border-ink-200 bg-ink-50/50 px-4 py-3">
        <summary className="cursor-pointer text-sm font-semibold text-ink-700">
          Colunas usadas no certificado e no aluno:{" "}
          <span className="font-normal text-ink-500">
            {FIELD_ORDER.filter((f) => analysis.mapping[f]).map((f) => `${analysis.fieldLabels[f]} ← ${analysis.mapping[f]}`).join(" · ") || "nenhuma"}
          </span>
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FIELD_ORDER.map((field) => (
            <label key={field} className="text-sm">
              <span className="mb-1 block font-semibold text-ink-700">{analysis.fieldLabels[field]}</span>
              <select
                className={`${fieldClass} w-full`}
                value={analysis.mapping[field] ?? ""}
                onChange={(e) => set("mapping", { ...(options.mapping ?? {}), [field]: e.target.value || null })}
              >
                <option value="">— nenhuma —</option>
                {columnNames.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-ink-400">CPF e as demais colunas não viram dados do aluno: ficam guardadas na linha de origem do certificado.</p>
      </details>
    </div>
  );
}

// ---------------------------------------------------------------------
// 2. Courses and editions
// ---------------------------------------------------------------------

function CoursesStep({ analysis, options, set }: { analysis: ImportAnalysis; options: ImportOptions; set: Setter }) {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [creatingFor, setCreatingFor] = useState<Course | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  useEffect(() => {
    if (!analysis.courseColumn && !courses) listCourses().then((items) => setCourses(items.filter((c) => c.active)));
  }, [analysis.courseColumn, courses]);

  const chooseEdition = (courseId: string, editionId: string) => {
    const next = { ...(options.editions ?? {}) };
    if (editionId) next[courseId] = editionId;
    else delete next[courseId];
    set("editions", next);
  };

  const openCreate = async (courseId: string) => {
    setOpening(courseId);
    try {
      setCreatingFor(await getCourse(courseId));
    } finally {
      setOpening(null);
    }
  };

  return (
    <div className="space-y-3">
      {!analysis.courseColumn && (
        <label className="block text-sm">
          <span className="mb-1 block font-semibold text-ink-700">A planilha não tem coluna de curso. Curso destes alunos:</span>
          <select className={`${fieldClass} w-full max-w-md`} value={options.courseId ?? ""} onChange={(e) => set("courseId", e.target.value || null)}>
            <option value="">— escolha o curso —</option>
            {courses?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {analysis.courses.map((c) => (
        <div key={c.key || c.course?.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-ink-200 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-ink-900">
              {c.course ? (
                <Link href={`/cursos/${c.course.id}`} target="_blank" className="hover:underline">
                  {c.course.name}
                </Link>
              ) : (
                c.label
              )}{" "}
              <span className="text-sm font-normal text-ink-500">
                · {c.rows} linha(s){c.course && ` · ${formatHours(c.course.defaultHours)}`}
              </span>
            </p>
            {!c.course && (
              <p className="text-sm text-red-700">
                Curso não cadastrado{c.suggestion && <> — parecido: <strong>{c.suggestion.name}</strong> (corrija a planilha)</>}.{" "}
                <Link href="/cursos/novo" target="_blank" className="font-semibold underline">
                  Cadastrar curso
                </Link>{" "}
                e envie a planilha de novo.
              </p>
            )}
            {c.course && c.problem && c.problem !== "escolha a edição" && <p className="text-sm text-red-700">{c.problem}</p>}
            {c.template && c.template.version !== null && (
              <p className="text-xs text-ink-500">
                Template: <span className="font-semibold text-ink-700">{c.template.name}</span> (versão {c.template.version})
                {c.requiredColumns.length > 0 && (
                  <>
                    {" · colunas usadas: "}
                    {c.requiredColumns.map((r, i) => (
                      <span key={r.variable} className={r.present ? "" : r.optional ? "text-amber-700" : "font-semibold text-red-700"}>
                        {i > 0 && ", "}
                        {r.column}
                        {!r.present && (r.optional ? " (ausente, usa o padrão)" : " (ausente)")}
                      </span>
                    ))}
                  </>
                )}
              </p>
            )}
          </div>
          {c.course && c.course.active && (
            <div className="flex items-center gap-2">
              <select
                className={`${fieldClass} ${!c.edition ? "!border-amber-400" : ""}`}
                value={c.edition?.id ?? ""}
                onChange={(e) => chooseEdition(c.course!.id, e.target.value)}
              >
                <option value="">— escolha a edição —</option>
                {c.editions.map((e) => (
                  <option key={e.id} value={e.id} disabled={e.status === "closed"}>
                    {e.name} · {formatDate(e.startsOn)}–{formatDate(e.endsOn)}
                    {e.status === "closed" ? " (encerrada)" : ""}
                  </option>
                ))}
              </select>
              <Button variant="ghost" loading={opening === c.course.id} onClick={() => openCreate(c.course!.id)}>
                + Nova edição
              </Button>
            </div>
          )}
        </div>
      ))}
      {creatingFor && (
        <Modal title={`Nova edição — ${creatingFor.name}`} onClose={() => setCreatingFor(null)}>
          <EditionForm
            course={creatingFor}
            onCancel={() => setCreatingFor(null)}
            onSaved={(edition) => {
              chooseEdition(creatingFor.id, edition.id);
              setCreatingFor(null);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 3. Rule
// ---------------------------------------------------------------------

function RuleStep({
  analysis,
  rule,
  onRule,
  options,
  set,
}: {
  analysis: ImportAnalysis;
  rule: SelectionRule | null;
  onRule: (rule: SelectionRule | null) => void;
  options: ImportOptions;
  set: Setter;
}) {
  return (
    <div className="space-y-4">
      {analysis.ruleSavedIn && analysis.ruleSource !== "none" && (
        <Alert kind="info">
          Regra salva no curso <strong>{analysis.ruleSavedIn.courseName}</strong> aplicada. Altere à vontade: ela vale para esta importação.
        </Alert>
      )}
      {analysis.ruleMissingColumns.length > 0 && rule && (
        <Alert kind="warning">
          <p className="mb-2 font-semibold">Religue as colunas da regra que não estão nesta planilha:</p>
          <div className="space-y-2">
            {analysis.ruleMissingColumns.map((missing) => (
              <label key={missing} className="flex flex-wrap items-center gap-2">
                <span>
                  <strong>{missing}</strong> →
                </span>
                <select
                  className={fieldClass}
                  value=""
                  onChange={(e) => e.target.value && onRule(renameRuleColumns(rule, (c) => (c === missing ? e.target.value : c)))}
                >
                  <option value="">escolha a coluna…</option>
                  {analysis.columns.map((c) => (
                    <option key={c.index}>{c.name}</option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </Alert>
      )}
      <RuleBuilder rule={rule} columns={analysis.columns} missingColumns={analysis.ruleMissingColumns} onChange={onRule} />
      <p className="rounded-xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-900">{analysis.ruleText}</p>
      <div className="flex flex-wrap items-center gap-6 text-sm">
        <label className="flex items-center gap-2">
          <span className="font-semibold text-ink-700">Linhas duplicadas</span>
          <select className={fieldClass} value={options.duplicates ?? "keep_last"} onChange={(e) => set("duplicates", e.target.value as ImportOptions["duplicates"])}>
            <option value="keep_last">manter a última</option>
            <option value="keep_first">manter a primeira</option>
            <option value="review">mandar todas para Revisar</option>
          </select>
          <span className="text-xs text-ink-400">mesmo e-mail (ou mesmo nome, sem e-mail) na mesma edição</span>
        </label>
        <label className="flex items-center gap-2 text-ink-700">
          <input type="checkbox" checked={options.saveRule !== false} onChange={(e) => set("saveRule", e.target.checked)} />
          Salvar esta regra no(s) curso(s) para a próxima importação
        </label>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// 4. Rows
// ---------------------------------------------------------------------

const TABS: { id: RowStatus | "all"; label: string }[] = [
  { id: "receive", label: "Recebe" },
  { id: "reject", label: "Não recebe" },
  { id: "review", label: "Revisar" },
  { id: "ignored", label: "Ignoradas" },
  { id: "all", label: "Todas" },
];

const STATUS_PILL: Record<RowStatus, { tone: "good" | "muted" | "warn" | "neutral"; label: string }> = {
  receive: { tone: "good", label: "✅ Recebe" },
  reject: { tone: "muted", label: "❌ Não recebe" },
  review: { tone: "warn", label: "⚠️ Revisar" },
  ignored: { tone: "muted", label: "Ignorada" },
};

function RowsTable({
  analysis,
  options,
  setLine,
  onIgnore,
}: {
  analysis: ImportAnalysis;
  options: ImportOptions;
  setLine: (key: "overrides" | "students" | "hours", line: number, value: string | null) => void;
  onIgnore: (lines: number[]) => void;
}) {
  const [tab, setTab] = useState<RowStatus | "all">(analysis.counts.review > 0 ? "review" : "all");
  const [limit, setLimit] = useState(100);
  const reviewBefore = useRef(analysis.counts.review);
  useEffect(() => {
    // Jump to Revisar when new rows land there.
    if (analysis.counts.review > reviewBefore.current) setTab("review");
    reviewBefore.current = analysis.counts.review;
  }, [analysis.counts.review]);

  const ignored = options.ignoredRows ?? [];
  const rows = analysis.rows.filter((r) => tab === "all" || r.status === tab);
  const count = (id: RowStatus | "all") => (id === "all" ? analysis.rows.length : analysis.counts[id]);

  return (
    <div>
      <div role="tablist" className="mb-3 flex flex-wrap gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-xl px-3 py-1.5 text-sm font-semibold ${tab === t.id ? "bg-brand-600 text-white" : "bg-ink-100 text-ink-600 hover:bg-ink-200"}`}
          >
            {t.label} <span className="opacity-75">{count(t.id)}</span>
          </button>
        ))}
      </div>
      <div className="overflow-x-auto rounded-xl border border-ink-200">
        <table className="min-w-full text-left text-[13px]">
          <thead className="bg-ink-50 text-xs text-ink-500">
            <tr>
              <th className="sticky left-0 z-[1] bg-ink-50 px-3 py-2">Linha</th>
              <th className="px-3 py-2">Resultado</th>
              <th className="px-3 py-2">Decisão</th>
              {analysis.columns.map((c) => (
                <th key={c.index} className="px-3 py-2 whitespace-nowrap">
                  {c.name}
                  <span className="ml-1 font-normal text-ink-400">
                    {c.field ? `→ ${analysis.fieldLabels[c.field]}` : { number: "nº", date: "data", option: "opção", text: "texto", empty: "vazia" }[c.type]}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {rows.slice(0, limit).map((row) => (
              <tr key={row.line} className={row.status === "ignored" ? "text-ink-400" : ""}>
                <td className="sticky left-0 bg-white px-3 py-2 font-semibold tabular-nums">{row.line}</td>
                <td className="min-w-64 px-3 py-2">
                  <Pill tone={STATUS_PILL[row.status].tone}>{STATUS_PILL[row.status].label}</Pill>
                  {row.manual && <span className="ml-1 text-[11px] text-brand-700">(manual)</span>}
                  {row.reason && <p className="mt-1 text-xs text-ink-500">{row.reason}</p>}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  {row.status !== "ignored" && (
                    <select
                      className={`${fieldClass} !py-1 text-xs`}
                      value={row.manual ?? ""}
                      onChange={(e) => setLine("overrides", row.line, e.target.value || null)}
                    >
                      <option value="">pela regra</option>
                      <option value="receive">recebe</option>
                      <option value="reject">não recebe</option>
                    </select>
                  )}
                  <button
                    type="button"
                    className="ml-1 rounded-lg px-2 py-1 text-xs text-ink-500 hover:bg-ink-100"
                    onClick={() => onIgnore(ignored.includes(row.line) ? ignored.filter((l) => l !== row.line) : [...ignored, row.line])}
                  >
                    {ignored.includes(row.line) ? "restaurar" : "ignorar"}
                  </button>
                </td>
                {row.cells.map((cell, i) => (
                  <td key={i} className="max-w-56 px-3 py-2 align-top">
                    <span className="line-clamp-2">{cell}</span>
                    {row.read[i] && <span className="block text-[11px] text-brand-700">lido: {row.read[i]}</span>}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={analysis.columns.length + 3} className="px-3 py-6 text-center text-ink-400">
                  Nenhuma linha aqui.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <div className="mt-2">
          <Button variant="ghost" onClick={() => setLimit((l) => l + 200)}>
            Mostrar mais ({rows.length - limit})
          </Button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// 5. Review of who receives
// ---------------------------------------------------------------------

function ReviewStep({
  analysis,
  options,
  setLine,
  set,
}: {
  analysis: ImportAnalysis;
  options: ImportOptions;
  setLine: (key: "overrides" | "students" | "hours", line: number, value: string | null) => void;
  set: Setter;
}) {
  const receiving = analysis.rows.filter((r) => r.status === "receive");
  const hoursRows = receiving.filter(
    (r) => r.data.fileHours !== null && r.data.defaultHours !== null && Math.abs(r.data.fileHours - r.data.defaultHours) > 1e-9
  );
  const allHours = (choice: "default" | "file") =>
    set("hours", { ...(options.hours ?? {}), ...Object.fromEntries(hoursRows.map((r) => [r.line, choice])) });

  if (receiving.length === 0) return <p className="text-sm text-ink-500">Ninguém recebe ainda.</p>;
  return (
    <div className="space-y-3">
      {hoursRows.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {hoursRows.length} linha(s) com carga diferente da padrão do curso.
          <Button variant="ghost" onClick={() => allHours("default")}>
            Usar a padrão em todas
          </Button>
          <Button variant="ghost" onClick={() => allHours("file")}>
            Usar a da planilha em todas
          </Button>
        </div>
      )}
      <div className="overflow-x-auto rounded-xl border border-ink-200">
        <table className="min-w-full text-left text-sm">
          <thead className="bg-ink-50 text-xs text-ink-500">
            <tr>
              <th className="px-3 py-2">Linha</th>
              <th className="px-3 py-2">Aluno</th>
              <th className="px-3 py-2">Curso · edição</th>
              <th className="px-3 py-2">Conclusão</th>
              <th className="px-3 py-2">Carga</th>
              <th className="px-3 py-2">Cadastro</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {receiving.map((row) => (
              <ReviewRow key={row.line} row={row} options={options} setLine={setLine} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ReviewRow({
  row,
  options,
  setLine,
}: {
  row: AnalyzedRow;
  options: ImportOptions;
  setLine: (key: "overrides" | "students" | "hours", line: number, value: string | null) => void;
}) {
  const { data, student } = row;
  const differentHours = data.fileHours !== null && data.defaultHours !== null && Math.abs(data.fileHours - data.defaultHours) > 1e-9;
  return (
    <tr className={row.pending.length > 0 ? "bg-amber-50/50" : ""}>
      <td className="px-3 py-2 align-top tabular-nums">{row.line}</td>
      <td className="px-3 py-2 align-top">
        <p className="font-semibold text-ink-900">{data.name}</p>
        {data.email && <p className="text-xs text-ink-500">{data.email}</p>}
        {row.warnings.map((w) => (
          <p key={w} className="text-xs text-amber-700">
            {w}
          </p>
        ))}
      </td>
      <td className="px-3 py-2 align-top">
        {data.courseName} · {data.editionName}
        {row.redo && (
          <p className="mt-0.5">
            <Pill tone="warn">refazendo</Pill> <span className="text-xs text-ink-500">{row.redo}</span>
          </p>
        )}
      </td>
      <td className="px-3 py-2 align-top whitespace-nowrap">
        {formatDate(data.completionDate)}
        {data.completionDateFrom === "edition" && <span className="block text-[11px] text-ink-400">fim da edição</span>}
      </td>
      <td className="px-3 py-2 align-top whitespace-nowrap">
        {differentHours ? (
          <select
            className={`${fieldClass} !py-1 text-xs ${row.pending.includes("hours") ? "!border-amber-400" : ""}`}
            value={options.hours?.[row.line] ?? ""}
            onChange={(e) => setLine("hours", row.line, e.target.value || null)}
          >
            <option value="">— escolha —</option>
            <option value="default">padrão ({formatHours(data.defaultHours!)})</option>
            <option value="file">planilha ({formatHours(data.fileHours!)})</option>
          </select>
        ) : (
          data.defaultHours !== null && formatHours(data.defaultHours)
        )}
      </td>
      <td className="px-3 py-2 align-top">
        {student?.kind === "new" && <Pill tone="neutral">aluno novo</Pill>}
        {student?.kind === "existing" && (
          <span className="text-xs">
            <Link href={`/alunos/${student.id}`} target="_blank" className="font-semibold text-brand-700 hover:underline">
              {student.name}
            </Link>{" "}
            {student.via === "alias" ? "(pelo apelido)" : student.via === "choice" ? "(escolhido)" : "(já cadastrado)"}
          </span>
        )}
        {row.homonyms.length > 0 && (student?.kind === "choose" || options.students?.[row.line]) && (
          <StudentChoice row={row} value={options.students?.[row.line] ?? ""} onChange={(v) => setLine("students", row.line, v || null)} />
        )}
      </td>
    </tr>
  );
}

function StudentChoice({ row, value, onChange }: { row: AnalyzedRow; value: string; onChange: (value: string) => void }) {
  const known = row.homonyms;
  return (
    <div className="space-y-1">
      {row.student?.kind === "choose" && <p className="text-xs text-amber-800">{row.student.why}</p>}
      <select className={`${fieldClass} !py-1 text-xs ${!value ? "!border-amber-400" : ""}`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">— é a mesma pessoa? —</option>
        {known.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} #{c.homonymSeq} · {c.email ?? "sem e-mail"}
            {c.city ? ` · ${c.city}${c.state ? `/${c.state}` : ""}` : ""}
            {c.courses.length > 0 ? ` · ${c.courses.slice(0, 2).join(", ")}${c.courses.length > 2 ? "…" : ""}` : ""}
          </option>
        ))}
        <option value="new">Outra pessoa (novo aluno homônimo)</option>
      </select>
    </div>
  );
}

// ---------------------------------------------------------------------

function ResultCard({ result, onAgain }: { result: ImportResult; onAgain: () => void }) {
  return (
    <Card>
      <StepTitle number={6} title="Importação concluída" />
      <div className="mb-4 flex flex-wrap gap-3">
        <Stat label="Certificados pendentes criados" value={result.created} tone="good" />
        <Stat label="Alunos novos" value={result.newStudents} />
        <Stat label="Não receberam" value={result.notReceived} />
      </div>
      <ul className="mb-4 space-y-1 text-sm">
        {result.editions.map((e) => (
          <li key={e.editionId}>
            <Link href={`/cursos/${e.courseId}`} className="font-semibold text-brand-700 hover:underline">
              {e.courseName} · {e.editionName}
            </Link>{" "}
            — {e.created} certificado(s)
          </li>
        ))}
      </ul>
      {result.ruleSaved && <Alert kind="info">A regra de seleção foi salva no(s) curso(s) para a próxima importação.</Alert>}
      {result.skipped.length > 0 && (
        <Alert kind="warning">
          <p className="mb-1 font-semibold">Não criados (outra importação ao mesmo tempo):</p>
          <ul className="list-disc pl-5">
            {result.skipped.map((s) => (
              <li key={s.line}>
                Linha {s.line} — {s.name}: {s.reason}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      <div className="mt-5 flex flex-wrap gap-3">
        {result.created > 0 && <LinkButton href="/lotes/novo">Criar lote de assinatura</LinkButton>}
        <Button variant={result.created > 0 ? "secondary" : "primary"} onClick={onAgain}>
          Importar outra planilha
        </Button>
      </div>
    </Card>
  );
}
