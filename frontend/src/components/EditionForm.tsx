"use client";

// Edition (class/batch) of a course: create and edit
// (docs/cursos-alunos-dashboards/design.md §2). The modality starts as the
// course's default. The dates are chosen on a calendar, as days or as an
// interval: the variable {edicao_data} prints them (DatesCalendar).

import { useState, type FormEvent } from "react";
import { Alert, Button, FormField, fieldClass } from "@/components/ui";
import { MODALITIES, createEdition, updateEdition, type Course, type Edition, type EditionInput } from "@/lib/catalog";
import { DatesCalendar, datesPhrase, type DateMode } from "./DatesCalendar";

export function EditionForm({
  course,
  edition,
  onSaved,
  onCancel,
}: {
  course: Course;
  edition?: Edition;
  onSaved: (edition: Edition) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({
    name: edition?.name ?? "",
    startsOn: edition?.startsOn ?? "",
    endsOn: edition?.endsOn ?? "",
    dateMode: (edition?.dateMode ?? "interval") as DateMode,
    classDays: edition?.classDays ?? ([] as string[]),
    modality: edition?.modality ?? course.defaultModality ?? "",
    city: edition?.city ?? "",
    instructors: edition?.instructors ?? "",
    goal: edition?.goal ? String(edition.goal) : "",
    enrolledCount: edition?.enrolledCount !== null && edition?.enrolledCount !== undefined ? String(edition.enrolledCount) : "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));
  const phrase = datesPhrase(form.dateMode, form.classDays, form.startsOn, form.endsOn);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.dateMode === "days" && form.classDays.length === 0) {
      setError("Marque pelo menos um dia no calendário.");
      return;
    }
    if (form.dateMode === "interval" && (!form.startsOn || !form.endsOn)) {
      setError("Escolha no calendário o primeiro e o último dia.");
      return;
    }
    setBusy(true);
    setError(null);
    const input: EditionInput = {
      name: form.name,
      // by days, the API takes start and end from the first and last day
      startsOn: form.dateMode === "days" ? form.classDays[0] : form.startsOn,
      endsOn: form.dateMode === "days" ? form.classDays[form.classDays.length - 1] : form.endsOn,
      dateMode: form.dateMode,
      classDays: form.dateMode === "days" ? form.classDays : [],
      modality: (form.modality || null) as EditionInput["modality"],
      city: form.city || null,
      instructors: form.instructors || null,
      goal: form.goal || null,
      enrolledCount: form.enrolledCount || null,
    };
    try {
      onSaved(edition ? await updateEdition(edition.id, input) : await createEdition(course.id, input));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <FormField label="Nome" hint="Único no curso. Ex.: Turma Nov/2026.">
        <input className={`${fieldClass} w-full`} value={form.name} onChange={(e) => set("name", e.target.value)} required maxLength={120} autoFocus />
      </FormField>
      <div className="space-y-2">
        <span className="block text-sm font-medium text-ink-700">Data/Duração</span>
        <div className="flex gap-1 rounded-lg bg-ink-100 p-1 text-sm sm:w-fit" role="radiogroup" aria-label="Forma das datas">
          {(
            [
              ["days", "Dias"],
              ["interval", "Intervalo"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={form.dateMode === mode}
              onClick={() => setForm((f) => ({ ...f, dateMode: mode }))}
              className={`flex-1 rounded-md px-4 py-1 font-medium transition-colors ${form.dateMode === mode ? "bg-white text-ink-900 shadow-sm" : "text-ink-600 hover:text-ink-900"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
          <DatesCalendar
            mode={form.dateMode}
            days={form.classDays}
            startsOn={form.startsOn}
            endsOn={form.endsOn}
            onDays={(classDays) => setForm((f) => ({ ...f, classDays }))}
            onInterval={(startsOn, endsOn) => setForm((f) => ({ ...f, startsOn, endsOn }))}
          />
          <div className="min-w-0 flex-1 space-y-1 text-xs text-ink-500">
            <p>
              No certificado, <span className="font-mono text-brand-700">{"{edicao_data}"}</span> fica:
            </p>
            <p className="rounded-lg bg-ink-50 px-3 py-2 text-sm text-ink-800">{phrase ?? "—"}</p>
            <p>Dias: aulas em dias marcados. Intervalo: um período corrido. O último dia é a data de conclusão quando a planilha não tiver.</p>
          </div>
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label="Modalidade">
          <select className={`${fieldClass} w-full`} value={form.modality} onChange={(e) => set("modality", e.target.value)} required>
            <option value="">—</option>
            {Object.entries(MODALITIES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Cidade / local" hint="Opcional (presencial).">
          <input className={`${fieldClass} w-full`} value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={120} />
        </FormField>
        <FormField label="Instrutor(es) / facilitador">
          <input className={`${fieldClass} w-full`} value={form.instructors} onChange={(e) => set("instructors", e.target.value)} maxLength={300} />
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField label="Meta de concluintes">
          <input className={`${fieldClass} w-full`} inputMode="numeric" value={form.goal} onChange={(e) => set("goal", e.target.value)} />
        </FormField>
        <FormField label="Inscritos" hint="Base da taxa de conclusão.">
          <input className={`${fieldClass} w-full`} inputMode="numeric" value={form.enrolledCount} onChange={(e) => set("enrolledCount", e.target.value)} />
        </FormField>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <div className="flex gap-3">
        <Button type="submit" loading={busy}>
          {edition ? "Salvar" : "Criar edição"}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
