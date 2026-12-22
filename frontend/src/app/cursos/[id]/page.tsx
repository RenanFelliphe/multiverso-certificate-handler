"use client";

// Course page (docs/cursos-alunos-dashboards/design.md §4): attributes and
// indicators of the course, then the editions in collapsible sections,
// most recent first, each with its indicators and its certificates. The
// owner also deletes (reversibly) the course or an edition.
// ZIP download and list export (M10); edition report (PDF) and the link
// to the course dashboard (M11).

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { CertificateTable, Pager } from "@/components/CertificateTable";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useBulkDownload } from "@/components/BulkDownload";
import { CourseTemplate } from "@/components/CourseTemplate";
import { EditionForm } from "@/components/EditionForm";
import { ExportButtons } from "@/components/ExportButtons";
import { Alert, Button, Card, EmptyState, LinkButton, LoadingBlock, Modal, Pill, Stat } from "@/components/ui";
import { RequireAuth, useMe } from "@/lib/auth";
import {
  LEVELS,
  MODALITIES,
  formatHours,
  formatPeriod,
  getCourse,
  listEditions,
  setEditionStatus,
  type Course,
  type CourseIndicators,
  type Edition,
  type EditionIndicators,
} from "@/lib/catalog";
import { deleteItem, listCertificates, type CertificatePage } from "@/lib/certificates";
import { downloadEditionReport } from "@/lib/analysis";

type EditionRow = Edition & { indicators?: EditionIndicators | null };

export default function CoursePage() {
  return (
    <RequireAuth>
      <AppShell>
        <CourseDetail />
      </AppShell>
    </RequireAuth>
  );
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

function GoalBar({ done, goal }: { done: number; goal: number }) {
  const ratio = Math.min(1, done / goal);
  return (
    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-ink-200" aria-hidden>
      <div className="h-full rounded-full bg-leaf-500" style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}

function CourseDetail() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const router = useRouter();
  const [course, setCourse] = useState<(Course & { indicators?: CourseIndicators }) | null>(null);
  const [editions, setEditions] = useState<EditionRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Edition | "new" | null>(null);
  const [deleting, setDeleting] = useState<{ kind: "course" } | { kind: "edition"; edition: Edition } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [refresh, setRefresh] = useState(0);
  const bulk = useBulkDownload();
  const [reportBusy, setReportBusy] = useState<string | null>(null);

  const report = async (editionId: string) => {
    setReportBusy(editionId);
    setError(null);
    try {
      await downloadEditionReport(editionId);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setReportBusy(null);
    }
  };

  const load = useCallback(
    () =>
      Promise.all([getCourse(id), listEditions(id)]).then(
        ([c, e]) => {
          setCourse(c);
          setEditions(e);
          // first visit: the most recent edition (or the one in the link) open
          setOpen((current) => {
            if (current.size > 0 || e.length === 0) return current;
            const fromHash = typeof window !== "undefined" ? window.location.hash.replace("#edicao-", "") : "";
            return new Set([e.some((x) => x.id === fromHash) ? fromHash : e[0].id]);
          });
        },
        (err: Error) => setError(err.message)
      ),
    [id]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const changed = () => {
    void load();
    setRefresh((n) => n + 1);
  };

  const toggleStatus = async (edition: Edition) => {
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

  const ind = course.indicators;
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
        actions={
          <>
            <LinkButton href={`/certificados?course=${course.id}`} variant="secondary">
              Certificados
            </LinkButton>
            <Button
              variant="secondary"
              loading={bulk.busy}
              disabled={!ind || ind.byStatus.signed === 0}
              onClick={() => void bulk.start({ course: course.id, label: `“${course.name}”` })}
            >
              Baixar assinados (ZIP)
            </Button>
            <ExportButtons kind="certificates" filters={{ course: course.id }} label="Exportar certificados" />
            <LinkButton href={`/dashboards/cursos?course=${course.id}&from=&to=`} variant="secondary">
              Dashboard
            </LinkButton>
            <LinkButton href={`/cursos/${course.id}/editar`} variant="secondary">
              Editar
            </LinkButton>
            {me.role === "owner" && (
              <Button variant="ghost" onClick={() => setDeleting({ kind: "course" })}>
                Excluir
              </Button>
            )}
          </>
        }
      />
      <PageBody>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Certificados" value={ind?.certificates ?? course.certificates} />
          <Stat label="Alunos" value={ind?.students ?? course.students} />
          <Stat label="Horas certificadas" value={ind ? formatHours(ind.signedHours) : "—"} />
          <div className="rounded-xl border border-ink-200 bg-ink-50/70 px-4 py-3">
            <p className="text-[11px] font-semibold tracking-wider text-ink-500 uppercase">Meta {ind?.year ?? ""}</p>
            <p className="mt-0.5 text-2xl font-bold text-ink-900 tabular-nums">
              {course.annualGoal ? `${ind?.yearCertificates ?? 0} / ${course.annualGoal}` : "—"}
            </p>
            {course.annualGoal && ind && <GoalBar done={ind.yearCertificates} goal={course.annualGoal} />}
          </div>
        </div>
        {ind && ind.certificates + ind.byStatus.canceled > 0 && (
          <p className="text-sm text-ink-500">
            {ind.byStatus.signed} assinado(s) · {ind.byStatus.inSigning} aguardando assinatura · {ind.byStatus.pending} pendente(s) ·{" "}
            {ind.byStatus.canceled} cancelado(s)
            {ind.daysToSign !== null && ` · em média ${ind.daysToSign.toLocaleString("pt-BR")} dia(s) da conclusão até a assinatura`}
          </p>
        )}

        {error && <Alert kind="error">{error}</Alert>}

        <CourseTemplate course={course} onChanged={() => void load()} />

        <Card>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink-900">Edições</h2>
              <p className="text-sm text-ink-500">Turmas ou remessas. Toda importação de certificados vai para uma edição.</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <ExportButtons kind="editions" filters={{ course: course.id }} label="Exportar edições" />
              {course.active && <Button onClick={() => setEditing("new")}>+ Edição</Button>}
            </div>
          </div>
          <div className="mb-4">{bulk.panel}</div>

          {editions === null ? (
            <LoadingBlock />
          ) : editions.length === 0 ? (
            <EmptyState title="Nenhuma edição.">
              {course.active ? "Crie a primeira para poder importar certificados deste curso." : "Reative o curso para criar edições."}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-ink-100">
              {editions.map((e) => {
                const expanded = open.has(e.id);
                const i = e.indicators;
                return (
                  <li key={e.id} id={`edicao-${e.id}`} className="py-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        onClick={() =>
                          setOpen((s) => {
                            const next = new Set(s);
                            if (next.has(e.id)) next.delete(e.id);
                            else next.add(e.id);
                            return next;
                          })
                        }
                        className="min-w-0 text-left"
                      >
                        <p className="font-semibold text-ink-900">
                          <span aria-hidden className="mr-1 inline-block w-3 text-ink-400">
                            {expanded ? "▾" : "▸"}
                          </span>
                          {e.name}{" "}
                          <Pill tone={e.status === "open" ? "good" : "muted"}>{e.status === "open" ? "aberta" : "encerrada"}</Pill>
                        </p>
                        <p className="pl-4 text-sm text-ink-500">
                          {[formatPeriod(e.startsOn, e.endsOn), MODALITIES[e.modality], e.city, e.instructors && `com ${e.instructors}`]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                        <p className="pl-4 text-xs text-ink-500">
                          Concluintes {i?.certificates ?? e.certificates}
                          {e.goal ? ` / meta ${e.goal}` : ""}
                          {e.enrolledCount !== null && ` · ${e.enrolledCount} inscritos`}
                          {i?.completionRate !== null && i?.completionRate !== undefined && ` → conclusão ${percent(i.completionRate)}`}
                          {i && i.byStatus.signed > 0 && ` · ${i.byStatus.signed} assinado(s) · ${formatHours(i.signedHours)}`}
                          {i && i.byStatus.pending > 0 && ` · ${i.byStatus.pending} pendente(s)`}
                        </p>
                      </button>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          variant="ghost"
                          loading={bulk.busy}
                          disabled={!i || i.byStatus.signed === 0}
                          onClick={() => void bulk.start({ edition: e.id, label: `“${e.name}”` })}
                        >
                          Baixar assinados
                        </Button>
                        <Button variant="ghost" loading={reportBusy === e.id} onClick={() => void report(e.id)}>
                          Relatório (PDF)
                        </Button>
                        <ExportButtons kind="certificates" filters={{ edition: e.id }} label="Lista" />
                        <Button variant="ghost" onClick={() => setEditing(e)}>
                          Editar
                        </Button>
                        <Button variant="ghost" onClick={() => void toggleStatus(e)} loading={busyId === e.id}>
                          {e.status === "open" ? "Encerrar" : "Reabrir"}
                        </Button>
                        {me.role === "owner" && (
                          <Button variant="ghost" onClick={() => setDeleting({ kind: "edition", edition: e })}>
                            Excluir
                          </Button>
                        )}
                      </div>
                    </div>
                    {expanded && (
                      <div className="mt-3 rounded-xl border border-ink-100 bg-ink-50/40 p-3">
                        <EditionCertificates editionId={e.id} refresh={refresh} onChanged={changed} />
                      </div>
                    )}
                  </li>
                );
              })}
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

      {deleting?.kind === "course" && (
        <ConfirmDialog
          title="Excluir curso"
          confirmLabel="Excluir curso"
          typeToConfirm={course.name}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await deleteItem("course", course.id);
            router.push("/cursos");
          }}
        >
          <p>
            <strong>{course.name}</strong>, suas {course.editions} edição(ões) e {course.certificates} certificado(s) somem das
            listas, da busca, dos dashboards e da importação. O nome fica livre para outro curso.
          </p>
          <p>Dá para restaurar em Configurações › Itens excluídos.</p>
        </ConfirmDialog>
      )}
      {deleting?.kind === "edition" && (
        <ConfirmDialog
          title="Excluir edição"
          confirmLabel="Excluir edição"
          typeToConfirm={deleting.edition.name}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await deleteItem("edition", deleting.edition.id);
            setDeleting(null);
            changed();
          }}
        >
          <p>
            <strong>{deleting.edition.name}</strong> e seus {deleting.edition.certificates} certificado(s) somem das listas e dos
            indicadores. O nome fica livre para outra edição deste curso.
          </p>
          <p>Dá para restaurar em Configurações › Itens excluídos.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function EditionCertificates({ editionId, refresh, onChanged }: { editionId: string; refresh: number; onChanged: () => void }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CertificatePage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    listCertificates({ edition: editionId, page, pageSize: 25, order: "name" })
      .then((d) => alive && (setData(d), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [editionId, page, refresh]);

  if (error) return <Alert kind="error">{error}</Alert>;
  if (!data) return <LoadingBlock />;
  if (data.total === 0) {
    return <p className="py-2 text-sm text-ink-500">Nenhum certificado nesta edição. Eles entram pela importação.</p>;
  }
  return (
    <>
      <CertificateTable items={data.items} showCourse={false} onChanged={onChanged} />
      <Pager page={data} onPage={setPage} />
    </>
  );
}
