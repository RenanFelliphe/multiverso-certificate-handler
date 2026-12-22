"use client";

// Course page (M4 version): attributes, counters and the editions, with
// create / edit / close / reopen. Indicators per edition, the certificate
// table and the edition actions (ZIP, report) arrive with M8.

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { CourseTemplate } from "@/components/CourseTemplate";
import { EditionForm } from "@/components/EditionForm";
import { Alert, Button, Card, EmptyState, LinkButton, LoadingBlock, Modal, Pill, Stat } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import {
  LEVELS,
  MODALITIES,
  formatHours,
  formatPeriod,
  getCourse,
  listEditions,
  setEditionStatus,
  type Course,
  type Edition,
} from "@/lib/catalog";

export default function CoursePage() {
  return (
    <RequireAuth>
      <AppShell>
        <CourseDetail />
      </AppShell>
    </RequireAuth>
  );
}

function CourseDetail() {
  const { id } = useParams<{ id: string }>();
  const [course, setCourse] = useState<Course | null>(null);
  const [editions, setEditions] = useState<Edition[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Edition | "new" | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([getCourse(id), listEditions(id)]).then(
        ([c, e]) => {
          setCourse(c);
          setEditions(e);
        },
        (err: Error) => setError(err.message)
      ),
    [id]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (edition: Edition) => {
    const closing = edition.status === "open";
    if (closing && !window.confirm(`Encerrar "${edition.name}"? Edição encerrada não recebe novas importações.`)) return;
    setBusyId(edition.id);
    setError(null);
    try {
      await setEditionStatus(edition.id, closing ? "closed" : "open");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  if (!course) {
    return (
      <>
        <PageHeader crumbs={[{ href: "/cursos", label: "Cursos" }]} title="Curso" />
        <PageBody>{error ? <Alert kind="error">{error}</Alert> : <LoadingBlock />}</PageBody>
      </>
    );
  }

  const attributes = [
    course.source?.name,
    course.program?.name,
    course.area?.name,
    course.level && LEVELS[course.level],
    course.defaultModality && MODALITIES[course.defaultModality],
    formatHours(course.defaultHours),
  ].filter(Boolean);

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/cursos", label: "Cursos" }]}
        title={
          <>
            {course.name} {!course.active && <Pill tone="muted">inativo</Pill>}
          </>
        }
        description={
          <>
            <p className="font-medium text-ink-700">{attributes.join(" · ")}</p>
            {course.description && <p className="mt-2 whitespace-pre-line">{course.description}</p>}
            {(course.link || course.tags.length > 0) && (
              <p className="mt-2 flex flex-wrap items-center gap-2">
                {course.link && (
                  <a href={course.link} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:underline">
                    Página do curso ↗
                  </a>
                )}
                {course.tags.map((t) => (
                  <Pill key={t}>{t}</Pill>
                ))}
              </p>
            )}
          </>
        }
        actions={<LinkButton href={`/cursos/${course.id}/editar`} variant="secondary">Editar</LinkButton>}
      />
      <PageBody>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Certificados" value={course.certificates} />
          <Stat label="Alunos" value={course.students} />
          <Stat label="Edições" value={course.editions} />
          <Stat label="Meta anual" value={course.annualGoal ?? "—"} />
        </div>

        {error && <Alert kind="error">{error}</Alert>}

        <CourseTemplate course={course} onChanged={() => void load()} />

        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink-900">Edições</h2>
              <p className="text-sm text-ink-500">Turmas ou remessas. Toda importação de certificados vai para uma edição.</p>
            </div>
            {course.active && <Button onClick={() => setEditing("new")}>+ Edição</Button>}
          </div>

          {editions === null ? (
            <LoadingBlock />
          ) : editions.length === 0 ? (
            <EmptyState title="Nenhuma edição.">
              {course.active ? "Crie a primeira para poder importar certificados deste curso." : "Reative o curso para criar edições."}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-ink-100">
              {editions.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink-900">
                      {e.name}{" "}
                      <Pill tone={e.status === "open" ? "good" : "muted"}>{e.status === "open" ? "aberta" : "encerrada"}</Pill>
                    </p>
                    <p className="text-sm text-ink-500">
                      {[
                        formatPeriod(e.startsOn, e.endsOn),
                        MODALITIES[e.modality],
                        e.city,
                        e.instructors && `com ${e.instructors}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="text-xs text-ink-400">
                      {e.certificates} certificado{e.certificates === 1 ? "" : "s"}
                      {e.goal ? ` · meta ${e.goal}` : ""}
                      {e.enrolledCount !== null ? ` · ${e.enrolledCount} inscritos` : ""}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button variant="ghost" onClick={() => setEditing(e)}>
                      Editar
                    </Button>
                    <Button variant="ghost" onClick={() => void toggle(e)} loading={busyId === e.id}>
                      {e.status === "open" ? "Encerrar" : "Reabrir"}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </PageBody>

      {editing && (
        <Modal title={editing === "new" ? "Nova edição" : `Editar ${editing.name}`} onClose={() => setEditing(null)}>
          <EditionForm
            course={course}
            edition={editing === "new" ? undefined : editing}
            onCancel={() => setEditing(null)}
            onSaved={() => {
              setEditing(null);
              void load();
            }}
          />
        </Modal>
      )}
    </>
  );
}
