"use client";

// Student profile (docs/cursos-alunos-dashboards/design.md §5): data,
// former names, certificates with their actions, timeline, the form to
// correct the data and, for the owner, merge and reversible deletion.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { CertificateActions } from "@/components/CertificateActions";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Timeline } from "@/components/Timeline";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Modal, Pill, Stat, fieldClass } from "@/components/ui";
import { RequireAuth, useMe } from "@/lib/auth";
import {
  CERTIFICATE_STATUS,
  EDUCATION_LEVELS,
  GENDERS,
  STATES,
  formatDate,
  formatHours,
  getStudent,
  listStudents,
  updateStudent,
  type Student,
  type StudentInput,
  type StudentSummary,
} from "@/lib/catalog";
import {
  deleteItem,
  mergePreview,
  mergeStudents,
  statusTone,
  studentTimeline,
  type MergePreview,
  type TimelineEvent,
} from "@/lib/certificates";

export default function StudentPage() {
  return (
    <RequireAuth>
      <AppShell>
        <StudentDetail />
      </AppShell>
    </RequireAuth>
  );
}

function StudentDetail() {
  const { id } = useParams<{ id: string }>();
  const [student, setStudent] = useState<Student | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [dialog, setDialog] = useState<"merge" | "delete" | null>(null);
  const [timelineKey, setTimelineKey] = useState(0);
  const me = useMe();
  const router = useRouter();

  const load = useCallback(() => {
    getStudent(id).then(setStudent, (err: Error) => setError(err.message));
  }, [id]);

  useEffect(load, [load]);

  if (!student) {
    return (
      <>
        <PageHeader crumbs={[{ href: "/alunos", label: "Alunos" }]} title="Aluno" />
        <PageBody>{error ? <Alert kind="error">{error}</Alert> : <LoadingBlock />}</PageBody>
      </>
    );
  }

  const hours = student.certificateList.filter((c) => c.status === "signed").reduce((sum, c) => sum + c.hours, 0);
  const details = [
    student.email,
    [student.city, student.state].filter(Boolean).join(" / "),
    `no sistema desde ${formatDate(student.createdAt)}`,
  ].filter(Boolean);

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/alunos", label: "Alunos" }]}
        title={
          <>
            {student.name} {student.homonyms > 0 && <Pill tone="warn">homônimo {student.homonymSeq}</Pill>}
          </>
        }
        description={
          <>
            <p>{details.join(" · ")}</p>
            {student.aliases.length > 0 && (
              <p className="mt-1 text-ink-500">Também conhecido(a) como {student.aliases.map((a) => `“${a}”`).join(", ")}</p>
            )}
          </>
        }
        actions={
          !editing && (
            <>
              <Button variant="secondary" onClick={() => setEditing(true)}>
                Editar dados
              </Button>
              {me.role === "owner" && (
                <>
                  <Button variant="secondary" onClick={() => setDialog("merge")}>
                    Mesclar…
                  </Button>
                  <Button variant="ghost" onClick={() => setDialog("delete")}>
                    Excluir
                  </Button>
                </>
              )}
            </>
          )
        }
      />
      <PageBody>
        {warnings.map((w) => (
          <Alert key={w} kind="warning">
            {w.charAt(0).toUpperCase() + w.slice(1)}.
          </Alert>
        ))}

        {editing ? (
          <StudentForm
            student={student}
            onCancel={() => setEditing(false)}
            onSaved={(saved, w) => {
              setStudent(saved);
              setWarnings(w);
              setEditing(false);
            }}
          />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Certificados" value={student.certificates} />
              <Stat label="Cursos" value={student.courses} />
              <Stat label="Horas certificadas" value={formatHours(hours)} />
            </div>
            <Card>
              <h2 className="mb-3 text-lg font-bold text-ink-900">Dados</h2>
              <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
                {[
                  ["Telefone", student.phone],
                  ["Nascimento", student.birthDate && formatDate(student.birthDate)],
                  ["Gênero", student.gender && GENDERS[student.gender]],
                  ["Escolaridade", student.educationLevel && EDUCATION_LEVELS[student.educationLevel]],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[11px] font-semibold tracking-wider text-ink-400 uppercase">{label}</dt>
                    <dd className="text-ink-800">{value || "não informado"}</dd>
                  </div>
                ))}
              </dl>
            </Card>
          </>
        )}

        <Card>
          <h2 className="mb-3 text-lg font-bold text-ink-900">Certificados</h2>
          {student.certificateList.length === 0 ? (
            <EmptyState title="Nenhum certificado." />
          ) : (
            <ul className="divide-y divide-ink-100 text-sm">
              {student.certificateList.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    <Link href={`/cursos/${c.courseId}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">
                      {c.courseName}
                    </Link>
                    <span className="text-ink-500"> · {c.editionName} · {formatDate(c.completionDate)}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Pill tone={statusTone(c.status)}>{CERTIFICATE_STATUS[c.status]}</Pill>
                    <Link href={`/certificados/${c.id}`} className="font-mono text-xs text-ink-500 hover:text-brand-700 hover:underline">
                      {c.verificationCode}
                    </Link>
                    <CertificateActions
                      compact
                      certificate={{ ...c, studentName: student.name }}
                      onChanged={() => {
                        load();
                        setTimelineKey((k) => k + 1);
                      }}
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <h2 className="mb-3 text-lg font-bold text-ink-900">Linha do tempo</h2>
          <StudentTimeline id={student.id} refresh={timelineKey} />
        </Card>
      </PageBody>

      {dialog === "merge" && (
        <MergeDialog
          student={student}
          onClose={() => setDialog(null)}
          onMerged={(merged) => {
            setDialog(null);
            setStudent(merged);
            setTimelineKey((k) => k + 1);
          }}
        />
      )}
      {dialog === "delete" && (
        <ConfirmDialog
          title="Excluir aluno"
          confirmLabel="Excluir"
          typeToConfirm={student.name}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await deleteItem("student", student.id);
            router.push("/alunos");
          }}
        >
          <p>
            <strong>{student.name}</strong> some das listas, da busca, dos dashboards e das importações, e os{" "}
            {student.certificates} certificado(s) dele ficam ocultos. É o atendimento a um pedido de exclusão de dados (LGPD).
          </p>
          <p>Dá para restaurar em Configurações › Itens excluídos.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

function StudentTimeline({ id, refresh }: { id: string; refresh: number }) {
  const [events, setEvents] = useState<TimelineEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    studentTimeline(id).then(setEvents, (err: Error) => setError(err.message));
  }, [id, refresh]);
  if (error) return <Alert kind="error">{error}</Alert>;
  if (!events) return <LoadingBlock />;
  return <Timeline events={events} showCourse />;
}

/** Owner: find the duplicate, see what will happen, confirm by typing the name. */
function MergeDialog({ student, onClose, onMerged }: { student: Student; onClose: () => void; onMerged: (s: Student) => void }) {
  const [q, setQ] = useState(student.name);
  const [found, setFound] = useState<StudentSummary[] | null>(null);
  const [other, setOther] = useState<StudentSummary | null>(null);
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (other) return;
    const text = q.trim();
    if (text.length < 2) return;
    const timer = setTimeout(() => {
      listStudents({ q: text, pageSize: 10 }).then(
        (page) => setFound(page.items.filter((s) => s.id !== student.id)),
        (err: Error) => setError(err.message)
      );
    }, 250);
    return () => clearTimeout(timer);
  }, [q, other, student.id]);

  useEffect(() => {
    if (!other) return;
    mergePreview(student.id, other.id).then(
      (p) => (setPreview(p), setError(null)),
      (err: Error) => setError(err.message)
    );
  }, [other, student.id]);

  if (confirming && preview && other) {
    return (
      <ConfirmDialog
        title="Confirmar mesclagem"
        confirmLabel="Mesclar"
        typeToConfirm={other.name}
        onClose={() => setConfirming(false)}
        onConfirm={async () => onMerged(await mergeStudents(student.id, other.id))}
      >
        <p>
          O cadastro de <strong>{other.name}</strong> será apagado e seus {preview.moving} certificado(s) passam para{" "}
          <strong>{student.name}</strong>. Não há desfazer automático.
        </p>
      </ConfirmDialog>
    );
  }

  return (
    <Modal title={`Mesclar com ${student.name}`} onClose={onClose}>
      <div className="space-y-4 text-sm text-ink-700">
        <p>
          Use quando a mesma pessoa tem dois cadastros. <strong>{student.name}</strong> fica; o outro aluno é removido e o
          nome dele vira apelido, para que as próximas importações caiam neste cadastro.
        </p>
        {!other ? (
          <>
            <FormField label="Buscar o cadastro duplicado">
              <input className={`${fieldClass} w-full`} value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
            </FormField>
            {found && found.length === 0 && <p className="text-ink-500">Nenhum outro aluno encontrado.</p>}
            <ul className="divide-y divide-ink-100">
              {found?.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-3 py-2">
                  <span>
                    <span className="font-semibold text-ink-900">{s.name}</span>
                    <span className="block text-xs text-ink-500">
                      {[s.email, s.city, `${s.certificates} certificado(s)`].filter(Boolean).join(" · ")}
                    </span>
                  </span>
                  <Button variant="secondary" onClick={() => setOther(s)}>
                    Escolher
                  </Button>
                </li>
              ))}
            </ul>
          </>
        ) : !preview ? (
          error ? null : <LoadingBlock />
        ) : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { title: "Fica", s: preview.kept },
                { title: "É removido", s: preview.removed },
              ].map(({ title, s }) => (
                <div key={s.id} className="rounded-xl border border-ink-200 p-3">
                  <p className="text-[11px] font-semibold tracking-wider text-ink-400 uppercase">{title}</p>
                  <p className="font-semibold text-ink-900">{s.name}</p>
                  <p className="text-xs text-ink-500">{[s.email, s.city].filter(Boolean).join(" · ") || "sem e-mail nem cidade"}</p>
                  <ul className="mt-2 space-y-0.5 text-xs">
                    {s.certificateList.map((c) => (
                      <li key={c.id}>
                        {c.courseName} · {c.editionName} · {CERTIFICATE_STATUS[c.status]}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {preview.conflicts.length > 0 ? (
              <Alert kind="error">
                Os dois têm certificado ativo na mesma edição:{" "}
                {preview.conflicts.map((c) => `${c.courseName} · ${c.editionName}`).join("; ")}. Cancele um deles antes de mesclar.
              </Alert>
            ) : (
              <Alert kind="info">
                <ul className="list-disc space-y-0.5 pl-5">
                  <li>{preview.moving} certificado(s) passam para {preview.kept.name} (os assinados também; o texto assinado não muda).</li>
                  {preview.newAliases.length > 0 && <li>Viram apelidos: {preview.newAliases.map((a) => `“${a}”`).join(", ")}.</li>}
                  {preview.aliasSkipped && <li>{preview.aliasSkipped.charAt(0).toUpperCase() + preview.aliasSkipped.slice(1)}.</li>}
                  {preview.filled.length > 0 && <li>Dados que faltavam e serão completados: {preview.filled.join(", ")}.</li>}
                </ul>
              </Alert>
            )}
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          {preview && (
            <Button onClick={() => setConfirming(true)} disabled={preview.conflicts.length > 0}>
              Continuar
            </Button>
          )}
          {other && (
            <Button
              variant="secondary"
              onClick={() => {
                setOther(null);
                setPreview(null);
                setError(null);
              }}
            >
              Escolher outro
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Fechar
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function StudentForm({
  student,
  onSaved,
  onCancel,
}: {
  student: Student;
  onSaved: (student: Student, warnings: string[]) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState({
    name: student.name,
    email: student.email ?? "",
    city: student.city ?? "",
    state: student.state ?? "",
    phone: student.phone ?? "",
    birthDate: student.birthDate ?? "",
    gender: student.gender ?? "",
    educationLevel: student.educationLevel ?? "",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form, value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const input: StudentInput = {
      name: form.name,
      email: form.email || null,
      city: form.city || null,
      state: form.state || null,
      phone: form.phone || null,
      birthDate: form.birthDate || null,
      gender: (form.gender || null) as StudentInput["gender"],
      educationLevel: (form.educationLevel || null) as StudentInput["educationLevel"],
    };
    try {
      const { student: saved, warnings } = await updateStudent(student.id, input);
      onSaved(saved, warnings);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Card>
      <form onSubmit={submit} className="space-y-4">
        <h2 className="text-lg font-bold text-ink-900">Editar dados</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField label="Nome" hint="Padronizado ao salvar (maiúsculas, acentos mantidos). É a identidade do aluno nas importações.">
            <input className={`${fieldClass} w-full`} value={form.name} onChange={(e) => set("name", e.target.value)} required maxLength={200} />
          </FormField>
          <FormField label="E-mail">
            <input className={`${fieldClass} w-full`} type="email" value={form.email} onChange={(e) => set("email", e.target.value)} />
          </FormField>
        </div>
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem_1fr]">
          <FormField label="Cidade">
            <input className={`${fieldClass} w-full`} value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={120} />
          </FormField>
          <FormField label="UF">
            <select className={`${fieldClass} w-full`} value={form.state} onChange={(e) => set("state", e.target.value)}>
              <option value="">—</option>
              {STATES.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Telefone">
            <input className={`${fieldClass} w-full`} inputMode="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} />
          </FormField>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField label="Nascimento">
            <input className={`${fieldClass} w-full`} type="date" value={form.birthDate} onChange={(e) => set("birthDate", e.target.value)} />
          </FormField>
          <FormField label="Gênero">
            <select className={`${fieldClass} w-full`} value={form.gender} onChange={(e) => set("gender", e.target.value)}>
              <option value="">não informado</option>
              {Object.entries(GENDERS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Escolaridade">
            <select className={`${fieldClass} w-full`} value={form.educationLevel} onChange={(e) => set("educationLevel", e.target.value)}>
              <option value="">não informado</option>
              {Object.entries(EDUCATION_LEVELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
        </div>
        <p className="text-xs text-ink-400">
          Dados pessoais são opcionais e usados só em indicadores agregados. Telefone e nascimento não aparecem em
          exportações de dashboard.
        </p>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          <Button type="submit" loading={busy}>
            Salvar
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            Cancelar
          </Button>
        </div>
      </form>
    </Card>
  );
}
