"use client";

// Templates (docs/navegacao.md §3): name, courses that use each one, last
// publication and actions (⋯ menu) — open the editor, duplicate, archive,
// delete for good.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DuplicateDialog } from "@/components/template-editor/dialogs";
import { LogoLibrary } from "@/components/template-editor/LogoLibrary";
import { Alert, Button, Card, EmptyState, FormField, LoadingBlock, Modal, Pill, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { listCourses, type Course } from "@/lib/catalog";
import { createTemplate, deleteTemplate, formatDate, listTemplates, setArchived, type TemplateSummary } from "@/lib/templates";

export default function TemplatesPage() {
  const [creating, setCreating] = useState(false);
  const [logos, setLogos] = useState(false);
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          title="Templates"
          description="Modelos dos certificados. Editar mexe só no rascunho; os cursos emitem com a última versão publicada do template deles."
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => setLogos(true)}>
                Ver logos
              </Button>
              <Button onClick={() => setCreating(true)}>+ Novo template</Button>
            </div>
          }
        />
        <PageBody>
          <TemplateList />
        </PageBody>
        {creating && <NewTemplateDialog onClose={() => setCreating(false)} />}
        {logos && <LogoLibrary onClose={() => setLogos(false)} />}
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
  const [deleting, setDeleting] = useState<TemplateSummary | null>(null);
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
                  <td className="px-5 py-3 text-right">
                    <RowMenu
                      template={t}
                      onDuplicate={() => setDuplicating(t)}
                      onArchive={() => (t.archived ? void toggleArchive(t) : setArchiving(t))}
                      onDelete={() => setDeleting(t)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {duplicating && <DuplicateDialog template={duplicating} onClose={() => setDuplicating(null)} />}
      {deleting && (
        <ConfirmDialog
          title={`Excluir “${deleting.name}”?`}
          confirmLabel="Excluir de vez"
          typeToConfirm={deleting.name}
          onConfirm={async () => {
            await deleteTemplate(deleting.id);
            setDeleting(null);
            setItems(null);
            setReload((n) => n + 1);
          }}
          onClose={() => setDeleting(null)}
        >
          <p>
            Apaga o template, o rascunho
            {deleting.currentVersion
              ? ` e ${deleting.currentVersion.number === 1 ? "a versão publicada" : `as ${deleting.currentVersion.number} versões publicadas`}`
              : ""}
            . Não dá para desfazer. Certificados já emitidos continuam como estão.
          </p>
          {(deleting.courses.length > 0 || deleting.editions > 0) && (
            <Alert kind="warning">
              {deleting.courses.length > 0 && <>Usado por {deleting.courses.map((c) => c.name).join(", ")}. </>}
              {deleting.editions > 0 && <>{deleting.editions} edição(ões) têm este template próprio. </>}
              Eles ficam sem template e não emitem certificados até você escolher outro.
            </Alert>
          )}
        </ConfirmDialog>
      )}
      {archiving && (
        <ConfirmDialog
          title={`Arquivar “${archiving.name}”?`}
          confirmLabel="Arquivar"
          onConfirm={() => toggleArchive(archiving)}
          onClose={() => setArchiving(null)}
        >
          <p>
            Arquivado, o template sai da lista, não pode ser editado nem escolhido para outros cursos, e dá para desarquivar depois. Para
            apagar de vez, use “Excluir”.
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

/** The ⋯ menu of a row: Editar, Duplicar, Arquivar/Desarquivar, Excluir.
 *  Fixed-positioned so the table's horizontal scroll doesn't clip it. */
function RowMenu({
  template,
  onDuplicate,
  onArchive,
  onDelete,
}: {
  template: TemplateSummary;
  onDuplicate: () => void;
  onArchive: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const ref = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const width = 208;
    const left = Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    // opens upward when there's no room below
    setStyle(window.innerHeight - r.bottom < 220 ? { left, bottom: window.innerHeight - r.top + 4, width } : { left, top: r.bottom + 4, width });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const item = "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-ink-700 transition-colors hover:bg-ink-100/70";
  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };
  const icon = (d: string) => (
    <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 shrink-0 text-ink-400" fill="none" stroke="currentColor" strokeWidth={1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
  );

  return (
    <div ref={ref} className="inline-block">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Ações de ${template.name}`}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-500 transition-colors hover:bg-ink-100 hover:text-ink-800 ${open ? "bg-ink-100 text-ink-800" : ""}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={3}>
          <path strokeLinecap="round" d="M12 6.5h.01M12 12h.01M12 17.5h.01" />
        </svg>
      </button>
      {open && (
        <div role="menu" style={style} className="fixed z-50 rounded-xl border border-ink-200 bg-white p-1.5 text-left shadow-lg">
          <Link role="menuitem" href={`/templates/${template.id}`} className={item} onClick={() => setOpen(false)}>
            {icon("m4 20 4-1 11-11a2.1 2.1 0 0 0-3-3L5 16l-1 4ZM14 7l3 3")} Editar
          </Link>
          <button role="menuitem" type="button" className={item} onClick={pick(onDuplicate)}>
            {icon("M9 9h10v10H9zM5 15V5h10")} Duplicar
          </button>
          <button role="menuitem" type="button" className={item} onClick={pick(onArchive)}>
            {icon("M4 7h16v3H4zM5 10v9h14v-9M10 14h4")} {template.archived ? "Desarquivar" : "Arquivar"}
          </button>
          <div className="my-1 border-t border-ink-100" />
          <button role="menuitem" type="button" className={`${item} text-red-700 hover:bg-red-50`} onClick={pick(onDelete)}>
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.8}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
            </svg>
            Excluir
          </button>
        </div>
      )}
    </div>
  );
}
