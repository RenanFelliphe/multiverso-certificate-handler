"use client";

// Course form (create and edit). Attributes don't go on the certificate;
// they feed the analyses (docs/cursos-alunos-dashboards/design.md §3).
// The owner can add an item to a list without leaving the form; only the
// owner changes the default hours of an existing course.

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, FormField, LoadingBlock, fieldClass } from "@/components/ui";
import { useMe } from "@/lib/auth";
import {
  LEVELS,
  LIST_KINDS,
  MODALITIES,
  createCourse,
  createListItem,
  formatHours,
  getLists,
  updateCourse,
  type Course,
  type CourseInput,
  type ListKind,
  type Lists,
} from "@/lib/catalog";

interface FormState {
  name: string;
  defaultHours: string;
  sourceId: string;
  programId: string;
  areaId: string;
  level: string;
  defaultModality: string;
  annualGoal: string;
  description: string;
  link: string;
  tags: string;
  active: boolean;
}

function initialState(course?: Course): FormState {
  return {
    name: course?.name ?? "",
    defaultHours: course ? String(course.defaultHours).replace(".", ",") : "",
    sourceId: course?.source?.id ?? "",
    programId: course?.program?.id ?? "",
    areaId: course?.area?.id ?? "",
    level: course?.level ?? "",
    defaultModality: course?.defaultModality ?? "",
    annualGoal: course?.annualGoal ? String(course.annualGoal) : "",
    description: course?.description ?? "",
    link: course?.link ?? "",
    tags: course?.tags.join(", ") ?? "",
    active: course?.active ?? true,
  };
}

const LIST_FIELDS: { kind: ListKind; field: "sourceId" | "programId" | "areaId"; label: string }[] = [
  { kind: "sources", field: "sourceId", label: "Origem / provedor" },
  { kind: "programs", field: "programId", label: "Programa / iniciativa" },
  { kind: "areas", field: "areaId", label: "Área temática" },
];

export function CourseForm({ course }: { course?: Course }) {
  const me = useMe();
  const router = useRouter();
  const isOwner = me.role === "owner";
  const [form, setForm] = useState<FormState>(() => initialState(course));
  const [lists, setLists] = useState<Lists | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState<ListKind | null>(null);
  const [newItem, setNewItem] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  useEffect(() => {
    getLists().then(setLists, (err: Error) => setError(err.message));
  }, []);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const hoursLocked = !!course && !isOwner;

  const addItem = async (kind: ListKind, field: (typeof LIST_FIELDS)[number]["field"]) => {
    setAddError(null);
    try {
      const item = await createListItem(kind, newItem);
      setLists((l) => (l ? { ...l, [kind]: [...l[kind], item] } : l));
      set(field, item.id);
      setAdding(null);
      setNewItem("");
    } catch (err) {
      setAddError((err as Error).message);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const input: CourseInput = {
      name: form.name,
      defaultHours: form.defaultHours,
      sourceId: form.sourceId || null,
      programId: form.programId || null,
      areaId: form.areaId || null,
      level: (form.level || null) as CourseInput["level"],
      defaultModality: (form.defaultModality || null) as CourseInput["defaultModality"],
      annualGoal: form.annualGoal || null,
      description: form.description || null,
      link: form.link || null,
      tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
    };
    try {
      if (course) {
        const { defaultHours, ...rest } = input;
        const saved = await updateCourse(course.id, { ...rest, active: form.active, ...(hoursLocked ? {} : { defaultHours }) });
        router.push(`/cursos/${saved.id}`);
      } else {
        const saved = await createCourse(input);
        router.push(`/cursos/${saved.id}`);
      }
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  if (!lists && !error) return <LoadingBlock />;

  return (
    <form onSubmit={submit} className="space-y-6">
      <Card>
        <h2 className="mb-4 text-lg font-bold text-ink-900">Curso</h2>
        <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
          <FormField label="Nome" hint="Como aparece no certificado e na planilha de importação.">
            <input className={`${fieldClass} w-full`} value={form.name} onChange={(e) => set("name", e.target.value)} required maxLength={200} />
          </FormField>
          {hoursLocked ? (
            <FormField label="Carga horária padrão" hint="Só o owner altera a carga padrão.">
              <p className="rounded-xl border border-ink-200 bg-ink-50 px-3 py-2 text-sm text-ink-600">{formatHours(course!.defaultHours)}</p>
            </FormField>
          ) : (
            <FormField label="Carga horária padrão (h)" hint={course ? "Alteração registrada no histórico." : undefined}>
              <input
                className={`${fieldClass} w-full`}
                inputMode="decimal"
                value={form.defaultHours}
                onChange={(e) => set("defaultHours", e.target.value)}
                required
                placeholder="8"
              />
            </FormField>
          )}
        </div>
        {course && (
          <label className="mt-4 flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} className="h-4 w-4 accent-brand-600" />
            Curso ativo <span className="text-ink-400">(inativo não recebe novas importações nem edições)</span>
          </label>
        )}
      </Card>

      <Card>
        <h2 className="text-lg font-bold text-ink-900">Atributos para análise</h2>
        <p className="mb-4 text-sm text-ink-500">Não aparecem no certificado; agrupam os cursos nos dashboards.</p>
        <div className="grid gap-4 sm:grid-cols-3">
          {LIST_FIELDS.map(({ kind, field, label }) => {
            const items = (lists?.[kind] ?? []).filter((i) => i.active || i.id === form[field]);
            return (
              <div key={kind}>
                <FormField label={label}>
                  <select className={`${fieldClass} w-full`} value={form[field]} onChange={(e) => set(field, e.target.value)}>
                    <option value="">—</option>
                    {items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.active ? i.name : `${i.name} (desativado)`}
                      </option>
                    ))}
                  </select>
                </FormField>
                {isOwner &&
                  (adding === kind ? (
                    <div className="mt-2 space-y-1">
                      <div className="flex gap-1">
                        <input
                          autoFocus
                          className={`${fieldClass} min-w-0 flex-1 py-1.5`}
                          placeholder={`Nova ${LIST_KINDS[kind].singular}`}
                          value={newItem}
                          onChange={(e) => setNewItem(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void addItem(kind, field);
                            }
                            if (e.key === "Escape") setAdding(null);
                          }}
                        />
                        <Button variant="ghost" onClick={() => void addItem(kind, field)} disabled={!newItem.trim()}>
                          Criar
                        </Button>
                      </div>
                      {addError && <p className="text-xs text-red-700">{addError}</p>}
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="mt-1 text-xs font-semibold text-brand-700 hover:underline"
                      onClick={() => {
                        setAdding(kind);
                        setNewItem("");
                        setAddError(null);
                      }}
                    >
                      + {kind === "programs" ? "novo" : "nova"} {LIST_KINDS[kind].singular}
                    </button>
                  ))}
              </div>
            );
          })}
          <FormField label="Nível">
            <select className={`${fieldClass} w-full`} value={form.level} onChange={(e) => set("level", e.target.value)}>
              <option value="">—</option>
              {Object.entries(LEVELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Modalidade padrão" hint="Sugerida ao criar edições.">
            <select className={`${fieldClass} w-full`} value={form.defaultModality} onChange={(e) => set("defaultModality", e.target.value)}>
              <option value="">—</option>
              {Object.entries(MODALITIES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Meta anual de concluintes">
            <input
              className={`${fieldClass} w-full`}
              inputMode="numeric"
              value={form.annualGoal}
              onChange={(e) => set("annualGoal", e.target.value)}
              placeholder="400"
            />
          </FormField>
        </div>
        <div className="mt-4 grid gap-4">
          <FormField label="Descrição">
            <textarea className={`${fieldClass} min-h-20 w-full`} value={form.description} onChange={(e) => set("description", e.target.value)} maxLength={4000} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Link">
              <input className={`${fieldClass} w-full`} type="url" value={form.link} onChange={(e) => set("link", e.target.value)} placeholder="https://…" />
            </FormField>
            <FormField label="Tags" hint="Separadas por vírgula.">
              <input className={`${fieldClass} w-full`} value={form.tags} onChange={(e) => set("tags", e.target.value)} placeholder="jovens, presencial" />
            </FormField>
          </div>
        </div>
      </Card>

      {error && <Alert kind="error">{error}</Alert>}
      <div className="flex gap-3">
        <Button type="submit" loading={busy}>
          {course ? "Salvar alterações" : "Cadastrar curso"}
        </Button>
        <Button variant="secondary" onClick={() => router.back()}>
          Cancelar
        </Button>
      </div>
    </form>
  );
}
