"use client";

// Edition (class/batch) of a course: create and edit
// (docs/cursos-alunos-dashboards/design.md §2). The modality starts as the
// course's default.

import { useState, type FormEvent } from "react";
import { Alert, Button, FormField, fieldClass } from "@/components/ui";
import { MODALITIES, createEdition, updateEdition, type Course, type Edition, type EditionInput } from "@/lib/catalog";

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
    modality: edition?.modality ?? course.defaultModality ?? "",
    city: edition?.city ?? "",
    instructors: edition?.instructors ?? "",
    goal: edition?.goal ? String(edition.goal) : "",
    enrolledCount: edition?.enrolledCount !== null && edition?.enrolledCount !== undefined ? String(edition.enrolledCount) : "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (form.startsOn && form.endsOn && form.endsOn < form.startsOn) {
      setError("O fim da edição não pode ser antes do início.");
      return;
    }
    setBusy(true);
    setError(null);
    const input: EditionInput = {
      name: form.name,
      startsOn: form.startsOn,
      endsOn: form.endsOn,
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
      <div className="grid gap-4 sm:grid-cols-3">
        <FormField label="Início">
          <input type="date" className={`${fieldClass} w-full`} value={form.startsOn} onChange={(e) => set("startsOn", e.target.value)} required />
        </FormField>
        <FormField label="Fim" hint="Data de conclusão quando a planilha não tiver.">
          <input type="date" className={`${fieldClass} w-full`} value={form.endsOn} min={form.startsOn || undefined} onChange={(e) => set("endsOn", e.target.value)} required />
        </FormField>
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
