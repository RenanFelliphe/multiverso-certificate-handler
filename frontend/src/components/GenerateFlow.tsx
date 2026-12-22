"use client";

import { useState } from "react";
import Image from "next/image";
import {
  analyzeCsv,
  previewCertificate,
  startGenerateJob,
  type CsvAnalysis,
  type GenerateFormat,
  type GenerateResponse,
  type Student,
  type StudentRow,
} from "@/lib/api";
import { Alert, Button, Card, DownloadButton, FailureList, FileDrop, Stat, StepTitle, fieldClass } from "./ui";
import { JobStatus } from "./JobStatus";
import { PdfPreviewModal } from "./PdfPreviewModal";
import { useJobRunner } from "@/lib/jobs";

function toStudent(row: StudentRow): Student {
  return {
    name: row.name,
    course: row.course,
    hours: row.hours,
    completionDate: row.completionDate,
    ...(row.email ? { email: row.email } : {}),
  };
}

const FORMATS = [
  {
    value: "merged",
    title: "PDF único para assinatura",
    description:
      "Todos os certificados em um só arquivo, pronto para o Portal de Assinaturas Certisign. Depois de assinado, siga para a etapa 2.",
    tag: "Recomendado",
  },
  {
    value: "zip",
    title: "ZIP com um PDF por aluno",
    description: "Certificados individuais organizados em uma pasta por curso, sem assinatura digital.",
    tag: null,
  },
] as const;

export function GenerateFlow({ onGoToSeparate }: { onGoToSeparate?: () => void }) {
  const [analysis, setAnalysis] = useState<CsvAnalysis | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [format, setFormat] = useState<GenerateFormat>("merged");
  const runner = useJobRunner("generate");
  const generating = runner.busy;
  const [result, setResult] = useState<GenerateResponse | null>(null);

  const [preview, setPreview] = useState<{ url: string; title: string } | null>(null);
  const [previewing, setPreviewing] = useState<number | null>(null);

  const [courseFilter, setCourseFilter] = useState("");
  const [search, setSearch] = useState("");

  const onCsv = async (file: File) => {
    setAnalyzing(true);
    setError(null);
    setResult(null);
    try {
      const data = await analyzeCsv(file);
      setAnalysis(data);
      setSelected(new Set(data.students.flatMap((s, i) => (s.problem ? [] : [i]))));
      setCourseFilter("");
      setSearch("");
    } catch (err) {
      setAnalysis(null);
      setError((err as Error).message);
    } finally {
      setAnalyzing(false);
    }
  };

  const students = analysis?.students ?? [];
  const courses = [...new Set(students.map((s) => s.course))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const courseStats = courses.map((course) => {
    const indexes = students.flatMap((s, i) => (s.course === course ? [i] : []));
    return {
      course,
      total: indexes.length,
      chosen: indexes.filter((i) => selected.has(i)).length,
      hours: students[indexes[0]].hours,
    };
  });
  const visible = students
    .map((student, index) => ({ student, index }))
    .filter(({ student }) => !courseFilter || student.course === courseFilter)
    .filter(({ student }) => !search || student.name.toLowerCase().includes(search.toLowerCase()));
  const selectableVisible = visible.filter(({ student }) => !student.problem);
  const allVisibleSelected = selectableVisible.length > 0 && selectableVisible.every(({ index }) => selected.has(index));
  const problems = students.filter((s) => s.problem).length;

  const toggle = (index: number) => {
    setResult(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const toggleAllVisible = () => {
    setResult(null);
    setSelected((prev) => {
      const next = new Set(prev);
      selectableVisible.forEach(({ index }) => (allVisibleSelected ? next.delete(index) : next.add(index)));
      return next;
    });
  };

  const onPreview = async (index: number) => {
    setPreviewing(index);
    setError(null);
    try {
      const url = await previewCertificate(toStudent(students[index]));
      setPreview({ url, title: `${students[index].name} — ${students[index].course}` });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPreviewing(null);
    }
  };

  const closePreview = () => {
    if (preview) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  // Runs as a chunked job (25 certificates per part); progress and errors
  // are shown by <JobStatus>.
  const onGenerate = async () => {
    setError(null);
    setResult(null);
    const chosen = [...selected].sort((a, b) => a - b).map((i) => toStudent(students[i]));
    try {
      const done = await runner.run(() => startGenerateJob(chosen, format, analysis?.fileName));
      setResult(done.result as unknown as GenerateResponse);
    } catch {
      // shown by <JobStatus>
    }
  };

  const jobStatus = <JobStatus<GenerateResponse> runner={runner} onDone={setResult} />;

  return (
    <div className="space-y-6">
      {!(analysis && students.length > 0) && jobStatus}
      <Card>
        <StepTitle
          number={1}
          title="Planilha de aprovados"
          description="CSV exportado do Forms/Excel com as colunas Nome, E-mail, Data de Conclusão, Curso e Carga Horária. Uma mesma planilha pode reunir vários cursos."
        />
        <div className="grid gap-6 lg:grid-cols-[1fr_20rem]">
          <div>
            <FileDrop
              accept=".csv"
              active={!!analysis}
              label={analyzing ? "Lendo planilha..." : analysis ? analysis.fileName : "Clique ou arraste o arquivo CSV aqui"}
              hint={
                analysis
                  ? `${students.length} aluno${students.length === 1 ? "" : "s"} em ${courses.length} curso${courses.length === 1 ? "" : "s"} — envie outro arquivo para substituir`
                  : "Separador , ; ou tab — detectado automaticamente"
              }
              onFiles={([file]) => onCsv(file)}
              disabled={analyzing}
            />
            {error && !analysis && (
              <div className="mt-4">
                <Alert kind="error">{error}</Alert>
              </div>
            )}
          </div>

          <figure className="rounded-2xl border border-ink-200 bg-ink-50/70 p-3">
            <div className="overflow-hidden rounded-lg bg-white shadow-sm ring-1 ring-ink-200/70">
              <Image
                src="/certificate-template.png"
                alt="Modelo do certificado Rio Pomba Valley"
                width={1200}
                height={848}
                className="h-auto w-full"
              />
            </div>
            <figcaption className="mt-3 px-1">
              <p className="text-xs font-semibold text-ink-800">Modelo oficial do ecossistema</p>
              <p className="mt-0.5 text-xs text-ink-500">
                Nome, curso, carga horária e data são preenchidos automaticamente. Use “Prévia” na lista para conferir.
              </p>
            </figcaption>
          </figure>
        </div>
      </Card>

      {analysis && (
        <Card>
          <StepTitle
            number={2}
            title="Confira os alunos"
            description="Desmarque quem não deve receber certificado agora. Clique em um curso para filtrar a lista."
          />

          <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Alunos lidos" value={students.length} />
            <Stat label="Selecionados" value={selected.size} tone="good" />
            <Stat label="Com problema" value={problems} tone={problems ? "bad" : "neutral"} />
            <Stat label="Linhas descartadas" value={analysis.rowErrors.length} tone={analysis.rowErrors.length ? "bad" : "neutral"} />
          </div>

          <div className="mb-5 space-y-3 empty:hidden">
            <FailureList
              title="Linhas da planilha que foram descartadas:"
              items={analysis.rowErrors.map((e) => ({ key: `l${e.line}`, label: `Linha ${e.line}`, reason: e.reason }))}
            />
            {students.length === 0 && <Alert kind="error">Nenhum aluno válido foi encontrado nessa planilha.</Alert>}
          </div>

          {courseStats.length > 0 && (
            <div className="mb-5">
              <p className="mb-2 text-[11px] font-semibold tracking-wider text-ink-400 uppercase">Cursos nesta planilha</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {courseStats.map((c) => {
                  const on = courseFilter === c.course;
                  return (
                    <button
                      key={c.course}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setCourseFilter(on ? "" : c.course)}
                      className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        on ? "border-brand-400 bg-brand-50 ring-1 ring-brand-400" : "border-ink-200 hover:border-brand-300 hover:bg-brand-50/40"
                      }`}
                    >
                      <span aria-hidden className="h-9 w-1.5 shrink-0 rounded-full bg-gradient-to-b from-leaf-400 to-brand-400" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink-800" title={c.course}>
                          {c.course}
                        </span>
                        <span className="block text-xs text-ink-500">
                          {c.hours} h · {c.chosen}/{c.total} selecionado{c.total === 1 ? "" : "s"}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {students.length > 0 && (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-3">
                <input
                  type="search"
                  placeholder="Buscar aluno pelo nome"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={`w-64 ${fieldClass}`}
                />
                {courses.length > 1 && (
                  <select value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)} className={fieldClass}>
                    <option value="">Todos os cursos ({courses.length})</option>
                    {courses.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                )}
                <span className="text-sm text-ink-500">
                  Mostrando {visible.length} de {students.length}
                </span>
              </div>

              <div className="max-h-[30rem] overflow-auto rounded-xl border border-ink-200">
                <table className="w-full text-left text-sm">
                  <thead className="sticky top-0 z-[1] bg-ink-50 text-[11px] tracking-wider text-ink-500 uppercase">
                    <tr className="border-b border-ink-200">
                      <th className="w-10 px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label="Selecionar todos os visíveis"
                          checked={allVisibleSelected}
                          onChange={toggleAllVisible}
                          className="accent-brand-600"
                        />
                      </th>
                      <th className="px-3 py-2.5 font-semibold">Aluno</th>
                      <th className="px-3 py-2.5 font-semibold">Curso</th>
                      <th className="px-3 py-2.5 font-semibold">Carga</th>
                      <th className="px-3 py-2.5 font-semibold">Conclusão</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Certificado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map(({ student, index }) => (
                      <tr
                        key={index}
                        className={`border-t border-ink-100 ${
                          student.problem ? "bg-red-50/60" : selected.has(index) ? "hover:bg-brand-50/40" : "text-ink-400 hover:bg-ink-50"
                        }`}
                      >
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Selecionar ${student.name}`}
                            checked={selected.has(index)}
                            disabled={!!student.problem}
                            onChange={() => toggle(index)}
                            className="accent-brand-600"
                          />
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-ink-900">
                          {student.name}
                          {student.email && <span className="block text-xs font-normal text-ink-500">{student.email}</span>}
                          {student.problem && <span className="block text-xs font-normal text-red-700">{student.problem}</span>}
                        </td>
                        <td className="px-3 py-2.5 text-ink-700">{student.course}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-ink-700 tabular-nums">{student.hours} h</td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-ink-700 tabular-nums">{student.completionDate}</td>
                        <td className="px-3 py-2.5 text-right">
                          <Button
                            variant="ghost"
                            onClick={() => onPreview(index)}
                            loading={previewing === index}
                            disabled={!!student.problem}
                          >
                            Prévia
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {analysis && students.length > 0 && (
        <Card>
          <StepTitle number={3} title="Gere os certificados" description="Escolha o formato de saída." />
          <fieldset className="mb-5 grid gap-3 sm:grid-cols-2">
            <legend className="sr-only">Formato</legend>
            {FORMATS.map(({ value, title, description, tag }) => (
              <label
                key={value}
                className={`relative cursor-pointer rounded-2xl border p-4 transition-colors ${
                  format === value
                    ? "border-brand-400 bg-brand-50/70 ring-1 ring-brand-400"
                    : "border-ink-200 hover:border-brand-300 hover:bg-ink-50/60"
                }`}
              >
                <input
                  type="radio"
                  name="format"
                  value={value}
                  checked={format === value}
                  onChange={() => {
                    setFormat(value);
                    setResult(null);
                  }}
                  className="sr-only"
                />
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className={`flex h-4 w-4 items-center justify-center rounded-full border-2 ${
                      format === value ? "border-brand-600" : "border-ink-300"
                    }`}
                  >
                    {format === value && <span className="h-1.5 w-1.5 rounded-full bg-brand-600" />}
                  </span>
                  <span className="font-semibold text-ink-900">{title}</span>
                  {tag && (
                    <span className="ml-auto rounded-full bg-leaf-100 px-2 py-0.5 text-[10px] font-bold tracking-wider text-leaf-700 uppercase">
                      {tag}
                    </span>
                  )}
                </span>
                <span className="mt-1.5 block pl-6 text-sm text-ink-500">{description}</span>
              </label>
            ))}
          </fieldset>

          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={onGenerate} loading={generating} disabled={selected.size === 0}>
              {generating ? "Gerando..." : `Gerar ${selected.size} certificado${selected.size === 1 ? "" : "s"}`}
            </Button>
            {selected.size === 0 && <span className="text-sm text-ink-500">Selecione pelo menos um aluno.</span>}
          </div>

          <div className="mt-4">{jobStatus}</div>

          {error && analysis && (
            <div className="mt-4">
              <Alert kind="error">{error}</Alert>
            </div>
          )}

          {result && (
            <div className="mt-5 space-y-3">
              {result.download ? (
                <Alert kind="success">
                  <p className="mb-3 font-medium">
                    {result.successes.length} certificado{result.successes.length === 1 ? "" : "s"} gerado
                    {result.successes.length === 1 ? "" : "s"} com sucesso.
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <DownloadButton download={result.download} />
                    {format === "merged" && onGoToSeparate && (
                      <Button variant="secondary" onClick={onGoToSeparate}>
                        Já assinou? Ir para a etapa 2 →
                      </Button>
                    )}
                  </div>
                </Alert>
              ) : (
                <Alert kind="error">Nenhum certificado pôde ser gerado.</Alert>
              )}
              <FailureList
                title="Não foi possível gerar:"
                items={result.failures.map((f, i) => ({ key: `f${i}`, label: `${f.name} (${f.course})`, reason: f.reason }))}
              />
            </div>
          )}
        </Card>
      )}

      {preview && <PdfPreviewModal url={preview.url} title={preview.title} onClose={closePreview} />}
    </div>
  );
}
