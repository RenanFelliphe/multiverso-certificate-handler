"use client";

// Template the course issues with (docs/templates/design.md §11, T9):
// choose one, open it in the editor, see who else shares it (changing a
// shared template changes every course that uses it) or make an
// independent copy just for this course. Without a published template the
// course can't import nor issue certificates.

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Course } from "@/lib/catalog";
import { listTemplates, setCourseTemplate, type TemplateSummary } from "@/lib/templates";
import { DuplicateDialog } from "./template-editor/dialogs";
import { Alert, Button, Card, Pill, fieldClass } from "./ui";

export function CourseTemplate({ course, onChanged }: { course: Course; onChanged: () => void }) {
  const [templates, setTemplates] = useState<TemplateSummary[] | null>(null);
  const current = course.template?.id ?? "";
  // null = no local change: follows the course as it reloads.
  const [picked, setPicked] = useState<string | null>(null);
  const choice = picked ?? current;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState(false);

  useEffect(() => {
    listTemplates().then(setTemplates, (err: Error) => setError(err.message));
  }, [course.template?.id]);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await setCourseTemplate(course.id, choice || null);
      setPicked(null);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const linked = templates?.find((t) => t.id === current);
  const others = linked?.courses.filter((c) => c.id !== course.id) ?? [];
  const chosen = templates?.find((t) => t.id === choice);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink-900">Template do certificado</h2>
          <p className="text-sm text-ink-500">
            {course.template ? (
              <>
                {course.template.name}{" "}
                {course.template.published ? <Pill tone="good">publicado</Pill> : <Pill tone="warn">nunca publicado</Pill>}
              </>
            ) : (
              "Nenhum: escolha um para poder importar e emitir certificados deste curso."
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Template" className={fieldClass} value={choice} onChange={(e) => setPicked(e.target.value)} disabled={!templates}>
            <option value="">Sem template</option>
            {(templates ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.currentVersion ? ` (v${t.currentVersion.number})` : " (não publicado)"}
              </option>
            ))}
          </select>
          <Button variant="secondary" onClick={() => void save()} loading={busy} disabled={choice === current}>
            Salvar
          </Button>
          {course.template && choice === current && (
            <Link href={`/templates/${course.template.id}`} className="rounded-xl px-3 py-2 text-sm font-semibold text-brand-700 hover:bg-brand-50">
              Editar template
            </Link>
          )}
          {linked && choice === current && (
            <Button variant="ghost" onClick={() => setDuplicating(true)}>
              Duplicar para este curso
            </Button>
          )}
        </div>
      </div>
      {choice === current && others.length > 0 && (
        <div className="mt-3">
          <Alert kind="info">
            Este template é compartilhado com {others.length} outro(s) curso(s): {others.map((c) => c.name).join(", ")}. Ao publicar uma
            mudança, ela vale para todos. Para mudar só este curso, use “Duplicar para este curso”.
          </Alert>
        </div>
      )}
      {choice !== current && chosen && !chosen.currentVersion && (
        <div className="mt-3">
          <Alert kind="warning">“{chosen.name}” ainda não foi publicado: o curso não consegue importar nem gerar lotes até a publicação.</Alert>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Alert kind="error">{error}</Alert>
        </div>
      )}
      {duplicating && linked && (
        <DuplicateDialog template={{ ...linked, name: linked.name }} courseId={course.id} onClose={() => setDuplicating(false)} />
      )}
    </Card>
  );
}
