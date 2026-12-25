"use client";

// Dialogs of the template editor: images/backgrounds (T6), table size
// (T7), font upload (T6), publish summary, versions, duplicate and preview
// (T9), and the save conflict (design §11).

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { FONT_VARIANTS, type FontVariant, type TemplateDocument } from "@certificados/template-engine";
import { Alert, Button, FileDrop, FormField, LoadingBlock, Modal, Pill, fieldClass } from "@/components/ui";
import { PdfPreviewModal } from "@/components/PdfPreviewModal";
import { formatBytes } from "@/lib/api";
import { listCourses, type Course } from "@/lib/catalog";
import { listCertificates, type CertificateSummary } from "@/lib/certificates";
import {
  checkTemplate,
  duplicateTemplate,
  formatDate,
  listAssets,
  listVersions,
  previewDocument,
  publishTemplate,
  restoreVersion,
  uploadAsset,
  uploadFont,
  type AssetView,
  type FontView,
  type PublishCheck,
  type TemplateDetail,
  type VersionView,
} from "@/lib/templates";
import { GoogleFontSearch } from "./GoogleFontSearch";
import { resources } from "./resources";
import type { EditorStore } from "./store";
import { useResourcesVersion } from "./useLayout";

// ---------------------------------------------------------------------
// Images and backgrounds
// ---------------------------------------------------------------------

export function AssetPicker({
  title,
  allowPdf,
  onPick,
  onClose,
}: {
  title: string;
  /** Backgrounds accept the first page of a PDF (design §6.2). */
  allowPdf: boolean;
  onPick: (asset: AssetView) => void;
  onClose: () => void;
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  useResourcesVersion();
  const [assets, setAssets] = useState<AssetView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    listAssets().then(
      (list) => {
        const shown = list.filter((a) => allowPdf || a.kind === "image");
        shown.forEach((a) => resources.remember(a));
        setAssets(shown);
      },
      (err: Error) => setError(err.message)
    );
  }, [allowPdf]);

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const asset = await uploadAsset(file);
      if (!allowPdf && asset.kind !== "image") throw new Error("Para imagem, envie PNG, JPG, WEBP, AVIF ou SVG. PDF só como fundo da página.");
      resources.remember(asset);
      onPick(asset);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <Modal title={title} onClose={onClose}>
      <div className="space-y-4">
        <FileDrop
          accept={allowPdf ? ".png,.jpg,.jpeg,.webp,.avif,.svg,.pdf" : ".png,.jpg,.jpeg,.webp,.avif,.svg"}
          label={uploading ? "Enviando…" : "Enviar arquivo"}
          hint={`${allowPdf ? "PNG, JPG, WEBP, AVIF, SVG ou PDF (só a 1ª página)" : "PNG, JPG, WEBP, AVIF ou SVG"}, até 15 MB. Para fundo, use pelo menos 300 dpi (A4 = 3508 × 2480 px).`}
          disabled={uploading}
          onFiles={([file]) => void upload(file)}
        />
        {error && <Alert kind="error">{error}</Alert>}
        {!assets ? (
          <LoadingBlock />
        ) : assets.length === 0 ? (
          <p className="text-sm text-ink-500">Nenhum arquivo enviado ainda.</p>
        ) : (
          <div className="grid max-h-80 grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4">
            {assets.map((a) => {
              const url = resources.asset(a.id)?.url;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onPick(a)}
                  className="group rounded-xl border border-ink-200 p-2 text-left hover:border-brand-400 hover:bg-brand-50/40"
                >
                  <span className="flex h-20 items-center justify-center overflow-hidden rounded-lg bg-ink-50">
                    {url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={url} alt="" className="max-h-full max-w-full object-contain" />
                    ) : (
                      <span className="text-xs text-ink-400">…</span>
                    )}
                  </span>
                  <span className="mt-1 block truncate text-xs font-medium text-ink-700">{a.originalName ?? a.id}</span>
                  <span className="block text-[10px] text-ink-400">
                    {a.kind === "pdf_background" ? "PDF" : `${a.width}×${a.height}px`} · {formatBytes(a.sizeBytes)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Table size
// ---------------------------------------------------------------------

export function TableDialog({ onCreate, onClose }: { onCreate: (rows: number, cols: number) => void; onClose: () => void }) {
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  return (
    <Modal title="Nova tabela" onClose={onClose}>
      <div className="space-y-4">
        <div className="flex gap-4">
          <FormField label="Linhas">
            <input type="number" min={1} max={50} className={`${fieldClass} w-24`} value={rows} onChange={(e) => setRows(Math.max(1, Math.min(50, Number(e.target.value) || 1)))} />
          </FormField>
          <FormField label="Colunas">
            <input type="number" min={1} max={20} className={`${fieldClass} w-24`} value={cols} onChange={(e) => setCols(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} />
          </FormField>
        </div>
        <div className="flex gap-3">
          <Button onClick={() => onCreate(rows, cols)}>Criar tabela</Button>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------

const VARIANT_LABELS: Record<FontVariant, string> = { regular: "Regular (obrigatória)", bold: "Negrito", italic: "Itálico", boldItalic: "Negrito itálico" };

/** Tab last used: the Google search starts open unless the API has no key. */
let googleOff = false;

export function FontUploadDialog({ query = "", onDone, onClose }: { query?: string; onDone: (family: string) => void; onClose: () => void }) {
  const [tab, setTab] = useState<"google" | "file">(googleOff ? "file" : "google");
  const [googleEnabled, setGoogleEnabled] = useState(!googleOff);
  const [family, setFamily] = useState("");
  const [files, setFiles] = useState<Partial<Record<FontVariant, File>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const font = await uploadFont(family.trim(), files);
      await resources.loadFamilies(true);
      onDone(font.family);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const imported = async (font: FontView) => {
    await resources.loadFamilies(true);
    onDone(font.family);
  };

  const tabClass = (on: boolean) =>
    `rounded-md px-3 py-1 text-sm font-medium transition-colors ${on ? "bg-white text-ink-900 shadow-sm" : "text-ink-600 hover:text-ink-900"}`;

  // the Modal is a portal (no ancestor traps it); React events still bubble
  // through the opener, so a click here does not end the text edit
  return (
    <Modal title="Adicionar fonte" onClose={onClose}>
      {googleEnabled && (
        <div className="mb-4 flex w-fit gap-1 rounded-lg bg-ink-100 p-1" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "google"} className={tabClass(tab === "google")} onClick={() => setTab("google")}>
            Pesquisar no Google Fonts
          </button>
          <button type="button" role="tab" aria-selected={tab === "file"} className={tabClass(tab === "file")} onClick={() => setTab("file")}>
            Enviar arquivo
          </button>
        </div>
      )}
      {googleEnabled && tab === "google" ? (
        <GoogleFontSearch
          query={query}
          onDone={(font) => void imported(font)}
          onDisabled={() => {
            googleOff = true;
            setGoogleEnabled(false);
            setTab("file");
          }}
        />
      ) : (
        <div className="space-y-4 text-sm">
          <FormField label="Nome da família">
            <input className={`${fieldClass} w-full`} value={family} maxLength={80} onChange={(e) => setFamily(e.target.value)} placeholder="Ex.: Minha Fonte" />
          </FormField>
          <div className="grid gap-3 sm:grid-cols-2">
            {FONT_VARIANTS.map((v) => (
              <FormField key={v} label={VARIANT_LABELS[v]}>
                <input
                  type="file"
                  accept=".ttf,.otf"
                  className="block w-full text-xs"
                  onChange={(e) => setFiles((f) => ({ ...f, [v]: e.target.files?.[0] }))}
                />
              </FormField>
            ))}
          </div>
          <Alert kind="info">
            Arquivos .ttf ou .otf. Variação que faltar fica desativada no editor (o PDF nunca simula negrito ou itálico). Envie só fontes
            que vocês têm licença para usar e embutir em PDF — o envio fica registrado.
          </Alert>
          {error && <Alert kind="error">{error}</Alert>}
          <div className="flex gap-3">
            <Button onClick={() => void send()} loading={busy} disabled={family.trim().length < 2 || !files.regular}>
              Adicionar fonte
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Publish (design §9.4, §11)
// ---------------------------------------------------------------------

export function PublishDialog({ store, onClose }: { store: EditorStore; onClose: () => void }) {
  const [check, setCheck] = useState<PublishCheck | null>(null);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ number: number; warnings: string[] } | null>(null);
  const templateId = store.getState().template.id;

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await store.saveNow();
        const state = store.getState().save.state;
        if (state === "conflict" || state === "error") throw new Error("Salve o rascunho antes de publicar (veja o aviso no topo).");
        const result = await checkTemplate(templateId);
        if (alive) setCheck(result);
      } catch (err) {
        if (alive) setError((err as Error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [store, templateId]);

  const publish = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await publishTemplate(templateId, { notes: notes.trim() || undefined, revision: store.getState().save.revision });
      const template = store.getState().template;
      store.set({
        template: { ...template, unpublishedChanges: false, currentVersion: { id: result.version.id, number: result.version.number, publishedAt: result.version.createdAt }, versions: template.versions + 1 },
      });
      setDone({ number: result.version.number, warnings: result.warnings });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Publicar template" onClose={onClose}>
      <div className="space-y-4 text-sm text-ink-700">
        {done ? (
          <>
            <Alert kind="success">Versão {done.number} publicada. Os próximos lotes dos cursos que usam este template já saem com ela.</Alert>
            <Button onClick={onClose}>Fechar</Button>
          </>
        ) : !check && !error ? (
          <LoadingBlock />
        ) : (
          <>
            {check && check.errors.length > 0 && (
              <Alert kind="error">
                <p className="mb-1 font-semibold">Não dá para publicar ainda:</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {check.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {check && check.warnings.length > 0 && (
              <Alert kind="warning">
                <p className="mb-1 font-semibold">Avisos (testado com dados de exemplo e com nome e curso longos):</p>
                <ul className="list-disc space-y-0.5 pl-5">
                  {check.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {check && (
              <p>
                {check.courses.length === 0 ? (
                  "Nenhum curso usa este template ainda."
                ) : (
                  <>
                    Usado por <strong>{check.courses.length} curso(s)</strong>: {check.courses.map((c) => c.name).join(", ")}. A nova versão
                    vale para os próximos lotes de todos eles; certificados já em lote ou assinados não mudam.
                  </>
                )}
              </p>
            )}
            {check && check.errors.length === 0 && (
              <FormField label="Nota da versão (opcional)" hint="Ex.: assinatura nova, logo do parceiro.">
                <input className={`${fieldClass} w-full`} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </FormField>
            )}
            {error && <Alert kind="error">{error}</Alert>}
            <div className="flex gap-3">
              <Button onClick={() => void publish()} loading={busy} disabled={!check || check.errors.length > 0}>
                Publicar versão {(store.getState().template.currentVersion?.number ?? 0) + 1}
              </Button>
              <Button variant="secondary" onClick={onClose}>
                Voltar
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Versions (restore, duplicate from one)
// ---------------------------------------------------------------------

export function VersionsDialog({ store, onDuplicate, onClose }: { store: EditorStore; onDuplicate: (versionId: string) => void; onClose: () => void }) {
  const template = store.getState().template;
  const [versions, setVersions] = useState<VersionView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<VersionView | null>(null);

  useEffect(() => {
    listVersions(template.id).then(setVersions, (err: Error) => setError(err.message));
  }, [template.id]);

  const restore = async (v: VersionView) => {
    setBusy(v.id);
    setError(null);
    try {
      await store.saveNow();
      const detail = await restoreVersion(template.id, v.id);
      store.reset(detail);
      store.notify(`Versão ${v.number} copiada para o rascunho. Publique para que ela volte a valer.`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };

  return (
    <Modal title="Histórico de versões" onClose={onClose}>
      <div className="space-y-3 text-sm">
        {error && <Alert kind="error">{error}</Alert>}
        {!versions ? (
          <LoadingBlock />
        ) : versions.length === 0 ? (
          <p className="text-ink-500">Nenhuma versão publicada ainda.</p>
        ) : (
          <ul className="divide-y divide-ink-100 rounded-xl border border-ink-200">
            {versions.map((v) => (
              <li key={v.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <p className="font-semibold text-ink-900">
                    Versão {v.number} {v.current && <Pill tone="good">em uso</Pill>}
                  </p>
                  <p className="text-xs text-ink-500">
                    {formatDate(v.createdAt)}
                    {v.createdBy ? ` · ${v.createdBy}` : ""} · {v.pageCount} página(s)
                  </p>
                  {v.notes && <p className="mt-0.5 text-xs text-ink-600">{v.notes}</p>}
                </div>
                <div className="flex gap-1">
                  <Button variant="ghost" onClick={() => setConfirm(v)} disabled={busy !== null || template.archived}>
                    Restaurar
                  </Button>
                  <Button variant="ghost" onClick={() => onDuplicate(v.id)}>
                    Duplicar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        {confirm && (
          <Alert kind="warning">
            <p>
              Restaurar a versão {confirm.number} troca o rascunho atual por ela (as alterações não publicadas se perdem; o desfazer
              recomeça). Nada é publicado até você publicar.
            </p>
            <div className="mt-2 flex gap-2">
              <Button onClick={() => void restore(confirm)} loading={busy === confirm.id}>
                Restaurar versão {confirm.number}
              </Button>
              <Button variant="secondary" onClick={() => setConfirm(null)}>
                Cancelar
              </Button>
            </div>
          </Alert>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Duplicate (design §11): from the draft or a version, optionally linked to a course
// ---------------------------------------------------------------------

export function DuplicateDialog({
  template,
  versionId = null,
  courseId = null,
  beforeDuplicate,
  onClose,
}: {
  template: Pick<TemplateDetail, "id" | "name" | "currentVersion">;
  versionId?: string | null;
  courseId?: string | null;
  /** Saves the editor's draft first (duplicating copies the saved draft). */
  beforeDuplicate?: () => Promise<void>;
  onClose: () => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(`${template.name} (cópia)`);
  const [source, setSource] = useState<string>(versionId ?? "draft");
  const [versions, setVersions] = useState<VersionView[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [course, setCourse] = useState<string>(courseId ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listVersions(template.id).then(setVersions, () => setVersions([]));
    listCourses().then(setCourses, () => setCourses([]));
  }, [template.id]);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await beforeDuplicate?.();
      const created = await duplicateTemplate(template.id, {
        name: name.trim(),
        versionId: source === "draft" ? null : source,
        courseId: course || null,
      });
      router.push(`/templates/${created.id}`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const linked = courses.find((c) => c.id === course);
  return (
    <Modal title="Duplicar template" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-ink-600">A cópia é um template novo e independente: mudar um não muda o outro.</p>
        <FormField label="Nome da cópia">
          <input className={`${fieldClass} w-full`} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </FormField>
        <FormField label="Copiar a partir de">
          <select className={`${fieldClass} w-full`} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="draft">Rascunho atual</option>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                Versão {v.number} ({formatDate(v.createdAt)})
              </option>
            ))}
          </select>
        </FormField>
        <FormField label="Usar a cópia no curso (opcional)" hint="O curso passa a emitir com a cópia depois que ela for publicada.">
          <select className={`${fieldClass} w-full`} value={course} onChange={(e) => setCourse(e.target.value)}>
            <option value="">Nenhum por enquanto</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.template ? ` (hoje: ${c.template.name})` : ""}
              </option>
            ))}
          </select>
        </FormField>
        {linked?.template && (
          <Alert kind="warning">
            {linked.name} deixa de usar “{linked.template.name}”. Até a cópia ser publicada, o curso não consegue importar nem gerar lotes.
          </Alert>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          <Button onClick={() => void run()} loading={busy} disabled={name.trim().length === 0}>
            Duplicar
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Preview with a real student or example data (T9)
// ---------------------------------------------------------------------

export function PreviewDialog({ doc, onClose }: { doc: TemplateDocument; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<CertificateSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdf, setPdf] = useState<{ url: string; title: string; problems: string[] } | null>(null);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let alive = true;
    const timer = setTimeout(() => {
      listCertificates({ q: term, pageSize: 10 }).then(
        (page) => alive && setResults(page.items),
        (err: Error) => alive && setError(err.message)
      );
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [q]);

  useEffect(() => () => {
    if (pdf) URL.revokeObjectURL(pdf.url);
  }, [pdf]);

  const open = async (certificate: CertificateSummary | null) => {
    setBusy(true);
    setError(null);
    try {
      const result = await previewDocument({ document: doc, ...(certificate ? { certificateId: certificate.id } : {}) });
      setPdf({ url: result.url, problems: result.problems, title: certificate ? `${certificate.studentName} — ${certificate.courseName}` : "Dados de exemplo" });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (pdf) {
    return (
      <>
        <PdfPreviewModal url={pdf.url} title={pdf.title} onClose={() => setPdf(null)} />
        {pdf.problems.length > 0 && (
          <div className="fixed right-6 bottom-6 z-[60] max-w-md">
            <Alert kind="warning">
              <p className="mb-1 font-semibold">Este certificado teria problema:</p>
              <ul className="list-disc pl-5">
                {pdf.problems.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
            </Alert>
          </div>
        )}
      </>
    );
  }

  return (
    <Modal title="Prévia em PDF" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p className="text-ink-600">A prévia usa o rascunho como está agora, desenhado pela API — o mesmo PDF que sai no lote.</p>
        <Button variant="secondary" onClick={() => void open(null)} loading={busy && !q}>
          Com dados de exemplo
        </Button>
        <FormField label="Ou com um aluno real" hint="Busque pelo nome do aluno ou pelo código do certificado.">
          <input className={`${fieldClass} w-full`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome do aluno…" />
        </FormField>
        {q.trim().length >= 2 && results && (
          <ul className="max-h-64 divide-y divide-ink-100 overflow-y-auto rounded-xl border border-ink-200">
            {results.length === 0 && <li className="px-4 py-3 text-ink-500">Nenhum certificado encontrado.</li>}
            {results.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => void open(c)} disabled={busy} className="w-full px-4 py-2.5 text-left hover:bg-brand-50/50">
                  <span className="block font-semibold text-ink-900">{c.studentName}</span>
                  <span className="block text-xs text-ink-500">
                    {c.courseName} · {c.editionName} · {c.verificationCode}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {busy && <LoadingBlock />}
        {error && <Alert kind="error">{error}</Alert>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------
// Save conflict (design §11)
// ---------------------------------------------------------------------

export function ConflictDialog({ onReload, onOverwrite }: { onReload: () => Promise<void>; onOverwrite: () => Promise<void> }) {
  const [busy, setBusy] = useState<"reload" | "overwrite" | null>(null);
  return (
    <Modal title="Outra pessoa salvou este rascunho" onClose={() => {}}>
      <div className="space-y-4 text-sm text-ink-700">
        <p>
          O rascunho foi alterado por outra pessoa depois que você abriu. Suas alterações estão só nesta tela e não foram salvas.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Recarregar</strong>: descarta o que você fez e abre o rascunho como está salvo.
          </li>
          <li>
            <strong>Salvar por cima</strong>: grava o seu rascunho e apaga o que a outra pessoa salvou.
          </li>
        </ul>
        <div className="flex gap-3">
          <Button
            variant="secondary"
            loading={busy === "reload"}
            onClick={() => {
              setBusy("reload");
              void onReload().finally(() => setBusy(null));
            }}
          >
            Recarregar
          </Button>
          <Button
            loading={busy === "overwrite"}
            onClick={() => {
              setBusy("overwrite");
              void onOverwrite().finally(() => setBusy(null));
            }}
          >
            Salvar por cima
          </Button>
        </div>
      </div>
    </Modal>
  );
}
