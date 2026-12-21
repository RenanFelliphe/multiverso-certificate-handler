"use client";

// Student profile (M4 version): data, former names, certificates and the
// form to correct the data. Timeline, merge and the certificate actions
// arrive with M8.

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Pill, Stat, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import {
  CERTIFICATE_STATUS,
  EDUCATION_LEVELS,
  GENDERS,
  STATES,
  formatDate,
  formatHours,
  getStudent,
  updateStudent,
  type Student,
  type StudentInput,
} from "@/lib/catalog";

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
            <Button variant="secondary" onClick={() => setEditing(true)}>
              Editar dados
            </Button>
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
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                  <span>
                    <Link href={`/cursos/${c.courseId}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">
                      {c.courseName}
                    </Link>
                    <span className="text-ink-500"> · {c.editionName} · {formatDate(c.completionDate)}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Pill tone={c.status === "signed" ? "good" : c.status === "canceled" ? "muted" : "neutral"}>
                      {CERTIFICATE_STATUS[c.status]}
                    </Pill>
                    <code className="text-xs text-ink-500">{c.verificationCode}</code>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </PageBody>
    </>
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
