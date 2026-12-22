"use client";

// Templates (docs/navegacao.md §3): name, courses that use each one, last
// publication and actions — open the editor, duplicate, archive.

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DuplicateDialog } from "@/components/template-editor/dialogs";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Modal, Pill, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { listCourses, type Course } from "@/lib/catalog";
import { createTemplate, formatDate, listTemplates, setArchived, type TemplateSummary } from "@/lib/templates";

export default function TemplatesPage() {
  const [creating, setCreating] = useState(false);
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          title="Templates"
          description="Modelos dos certificados. Editar mexe só no rascunho; os cursos emitem com a última versão publicada do template deles."
          actions={<Button onClick={() => setCreating(true)}>+ Novo template</Button>}
        />
        <PageBody>
          <TemplateList />
        </PageBody>
        {creating && <NewTemplateDialog onClose={() => setCreating(false)} />}
      </AppShell>
    </RequireAuth>
  );
}

function StatusPill({ t }: { t: TemplateSummary }) {
  if (t.archived) return <Pill tone="muted">arquivado</Pill>;
  if (!t.currentVersion) return <Pill tone="warn">nunca publicado</Pill>;
  if (t.unpublishedChanges) return <Pill tone="neutral">alterações não publicadas</Pill>;
  return <Pill tone="good">publicado</Pill>;
}

function TemplateList() {
  const [archived, setShowArchived] = useState(false);
  const [items, setItems] = useState<TemplateSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState<TemplateSummary | null>(null);
  const [archiving, setArchiving] = useState<TemplateSummary | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    listTemplates(archived).then(
      (list) => alive && setItems(list),
      (err: Error) => alive && setError(err.message)
    );
    return () => {
      alive = false;
    };
  }, [archived, reload]);

  const toggleArchive = async (t: TemplateSummary) => {
    await setArchived(t.id, !t.archived);
    setArchiving(null);
    setItems(null);
    setReload((n) => n + 1);
  };

  return (
    <>
      <div className="flex gap-2">
        <Button variant={archived ? "secondary" : "primary"} onClick={() => { setItems(null); setShowArchived(false); }}>
          Em uso
        </Button>
        <Button variant={archived ? "primary" : "secondary"} onClick={() => { setItems(null); setShowArchived(true); }}>
          Arquivados
        </Button>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      {!items ? (
        !error && <LoadingBlock />
      ) : items.length === 0 ? (
        <EmptyState title={archived ? "Nenhum template arquivado." : "Nenhum template."}>
          {!archived && "Crie o primeiro com “+ Novo template” ou rode a carga do template padrão (pnpm --filter backend seed:templates)."}
        </EmptyState>
      ) : (
        <Card className="overflow-x-auto !p-0">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-ink-200 bg-ink-50/70 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
              <tr>
                <th className="px-5 py-3">Template</th>
                <th className="px-3 py-3">Cursos que usam</th>
                <th className="px-3 py-3">Última publicação</th>
                <th className="px-3 py-3">Situação</th>
                <th className="px-5 py-3 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {items.map((t) => (
                <tr key={t.id} className="hover:bg-brand-50/40">
                  <td className="px-5 py-3">
                    <Link href={`/templates/${t.id}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">
                      {t.name}
                    </Link>
                    {t.description && <p className="mt-0.5 line-clamp-1 text-xs text-ink-500">{t.description}</p>}
                  </td>
                  <td className="px-3 py-3 text-ink-600">
                    {t.courses.length === 0 ? (
                      <span className="text-ink-400">nenhum</span>
                    ) : (
                      <span title={t.courses.map((c) => c.name).join(", ")}>
                        {t.courses.slice(0, 2).map((c, i) => (
                          <span key={c.id}>
                            {i > 0 && ", "}
                            <Link href={`/cursos/${c.id}`} className="hover:underline">
                              {c.name}
                            </Link>
                          </span>
                        ))}
                        {t.courses.length > 2 && ` e mais ${t.courses.length - 2}`}
                      </span>
                    )}
                    {t.editions > 0 && <span className="block text-xs text-ink-400">{t.editions} edição(ões) com este template próprio</span>}
                  </td>
                  <td className="px-3 py-3 text-ink-600">
                    {t.currentVersion ? (
                      <>
                        v{t.currentVersion.number} · {formatDate(t.currentVersion.publishedAt)}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <StatusPill t={t} />
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    <Link href={`/templates/${t.id}`} className="rounded-lg px-2 py-1 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                      Editar
                    </Link>
                    <button type="button" onClick={() => setDuplicating(t)} className="rounded-lg px-2 py-1 text-sm font-semibold text-brand-700 hover:bg-brand-50">
                      Duplicar
                    </button>
                    <button type="button" onClick={() => (t.archived ? void toggleArchive(t) : setArchiving(t))} className="rounded-lg px-2 py-1 text-sm font-semibold text-ink-600 hover:bg-ink-100">
                      {t.archived ? "Desarquivar" : "Arquivar"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {duplicating && <DuplicateDialog template={duplicating} onClose={() => setDuplicating(null)} />}
      {archiving && (
        <ConfirmDialog
          title={`Arquivar “${archiving.name}”?`}
          confirmLabel="Arquivar"
          onConfirm={() => toggleArchive(archiving)}
          onClose={() => setArchiving(null)}
        >
          <p>
            Template não é apagado (pode ter certificados emitidos com ele): arquivado, ele sai da lista, não pode ser editado nem escolhido
            para outros cursos.
          </p>
          {archiving.courses.length > 0 && (
            <Alert kind="warning">
              Usado por {archiving.courses.map((c) => c.name).join(", ")}. Esses cursos continuam emitindo com a última versão publicada até
              você escolher outro template para eles.
            </Alert>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

function NewTemplateDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [courseId, setCourseId] = useState("");
  const [courses, setCourses] = useState<Course[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listCourses().then(setCourses, () => setCourses([]));
  }, []);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const t = await createTemplate({ name: name.trim(), description: description.trim() || null, ...(courseId ? { courseId } : {}) });
      router.push(`/templates/${t.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title="Novo template" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-ink-600">Começa com uma página A4 paisagem em branco. Para partir de um existente, use “Duplicar” na lista.</p>
        <FormField label="Nome">
          <input className={`${fieldClass} w-full`} autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label="Descrição (opcional)">
          <input className={`${fieldClass} w-full`} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </FormField>
        <FormField label="Usar no curso (opcional)" hint="O curso só emite com o template depois que ele for publicado.">
          <select className={`${fieldClass} w-full`} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">Nenhum por enquanto</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.template ? ` (hoje: ${c.template.name})` : ""}
              </option>
            ))}
          </select>
        </FormField>
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          <Button onClick={() => void create()} loading={busy} disabled={!name.trim()}>
            Criar e abrir o editor
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </div>
    </Modal>
  );
}
