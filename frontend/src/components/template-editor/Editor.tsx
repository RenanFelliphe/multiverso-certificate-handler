"use client";

// The template editor screen (docs/templates/design.md §15):
//
//   ← Templates  Nome ▾   Rascunho salvo ✓   Mostrar ▾  Prévia  Versões  Duplicar  Publicar
//   [+ Texto  Imagem  Forma ▾  Tabela | desfazer refazer | zoom]
//   páginas · camadas · variáveis  |  página  |  propriedades
//
// Shortcuts (§15) work while the focus isn't in a field or in a text
// being edited.

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { pageDimensions } from "@certificados/template-engine";
import { Alert, Pill } from "@/components/ui";
import { getTemplate, renameTemplate, type TemplateDetail } from "@/lib/templates";
import {
  addElement,
  copyPayload,
  deleteSelection,
  duplicateSelection,
  groupSelection,
  makeEllipse,
  makeImage,
  makeLine,
  makePolygon,
  makeTable,
  makeText,
  nudgeSelection,
  pastePayload,
  ungroupSelection,
} from "./actions";
import { Canvas } from "./Canvas";
import { AssetPicker, ConflictDialog, DuplicateDialog, PreviewDialog, PublishDialog, TableDialog, VersionsDialog } from "./dialogs";
import { LayersPanel, PagesPanel, VariablesPanel, ICONS, icon } from "./panels";
import { PropertiesPanel } from "./Properties";
import { resources } from "./resources";
import { EditorStore, useEditor, type ShowValues } from "./store";
import { useLayout } from "./useLayout";

type Dialog = "image" | "table" | "publish" | "versions" | "duplicate" | "preview" | null;

export function TemplateEditor({ template }: { template: TemplateDetail }) {
  const [store] = useState(() => new EditorStore(template));
  useEffect(() => {
    void resources.loadFamilies();
    return () => store.dispose();
  }, [store]);
  return <EditorView store={store} />;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

function EditorView({ store }: { store: EditorStore }) {
  const doc = useEditor(store, (s) => s.doc);
  const template = useEditor(store, (s) => s.template);
  const save = useEditor(store, (s) => s.save);
  const show = useEditor(store, (s) => s.showValues);
  const zoom = useEditor(store, (s) => s.zoom);
  const canUndo = useEditor(store, (s) => s.canUndo);
  const canRedo = useEditor(store, (s) => s.canRedo);
  const notice = useEditor(store, (s) => s.notice);
  const pageIndex = useEditor(store, (s) => s.pageIndex);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [duplicateFrom, setDuplicateFrom] = useState<string | null>(null);
  const layout = useLayout(doc, show);

  // fit the page once the canvas exists
  useEffect(() => {
    store.set({ zoom: 0 });
  }, [store]);

  // warn before leaving with unsaved changes
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (store.dirty) {
        void store.saveNow();
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, [store]);

  // Shortcuts -----------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || store.getState().editingId) return;
      if (document.querySelector('[role="dialog"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (mod && key === "z" && !e.shiftKey) return run(() => store.undo());
      if (mod && ((key === "z" && e.shiftKey) || key === "y")) return run(() => store.redo());
      if (mod && key === "d") return run(() => duplicateSelection(store));
      if (mod && key === "g" && e.shiftKey) return run(() => ungroupSelection(store));
      if (mod && key === "g") return run(() => groupSelection(store));
      if (mod && key === "a") return run(() => store.select(store.page.elements.filter((el) => !el.hidden).map((el) => el.id)));
      if (mod && key === "0") return run(() => store.set({ zoom: 0 }));
      if (mod && key === "1") return run(() => store.set({ zoom: 1 }));
      if (mod && (key === "=" || key === "+")) return run(() => store.set({ zoom: Math.min(6, store.getState().zoom * 1.2) }));
      if (mod && key === "-") return run(() => store.set({ zoom: Math.max(0.1, store.getState().zoom / 1.2) }));
      if (mod && key === "s") return run(() => void store.saveNow());
      if (key === "delete" || key === "backspace") return run(() => deleteSelection(store));
      if (key === "escape") return run(() => store.select([]));
      const step = e.shiftKey ? 10 : 1;
      if (key === "arrowleft") return run(() => nudgeSelection(store, -step, 0));
      if (key === "arrowright") return run(() => nudgeSelection(store, step, 0));
      if (key === "arrowup") return run(() => nudgeSelection(store, 0, -step));
      if (key === "arrowdown") return run(() => nudgeSelection(store, 0, step));
    };
    // copy/paste through the clipboard events: works between templates and tabs
    const onCopy = (e: ClipboardEvent) => {
      if (isTyping(e.target) || store.getState().editingId) return;
      const payload = copyPayload(store);
      if (!payload) return;
      e.clipboardData?.setData("text/plain", payload);
      e.preventDefault();
    };
    const onCut = (e: ClipboardEvent) => {
      onCopy(e);
      if (e.defaultPrevented) deleteSelection(store);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || store.getState().editingId) return;
      const text = e.clipboardData?.getData("text/plain");
      if (text && pastePayload(store, text)) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, [store]);

  const warnings = layout.warnings;
  const { width, height } = pageDimensions(doc);
  const pageWarnings = warnings.filter((w) => w.pageIndex === pageIndex);

  return (
    <div className="flex h-screen min-h-0 flex-col bg-white">
      <Header store={store} template={template} save={save} onDialog={setDialog} show={show} />
      {template.archived && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Este template está arquivado: dá para ver, mas não para salvar nem publicar. Desarquive na lista de templates.
        </div>
      )}
      <Toolbar
        store={store}
        canUndo={canUndo}
        canRedo={canRedo}
        zoom={zoom}
        onDialog={setDialog}
        size={`${doc.pageSize === "A4_LANDSCAPE" ? "A4 paisagem" : "A4 retrato"} · ${Math.round((width * 25.4) / 72)} × ${Math.round((height * 25.4) / 72)} mm`}
        warnings={pageWarnings.map((w) => `${w.elementName}: ${w.message}`)}
      />
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-64 shrink-0 flex-col border-r border-ink-200 bg-white">
          <PagesPanel store={store} layout={layout} />
          <div className="flex min-h-0 flex-1 flex-col border-t border-ink-100">
            <LayersPanel store={store} />
          </div>
          <div className="border-t border-ink-100">
            <VariablesPanel store={store} />
          </div>
        </aside>
        <div className="relative flex min-w-0 flex-1 flex-col">
          <Canvas store={store} layout={layout} />
          {notice && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2">
              <div className="pointer-events-auto rounded-xl bg-ink-900 px-4 py-2 text-sm text-white shadow-lg">{notice}</div>
            </div>
          )}
        </div>
        <aside className="w-72 shrink-0 overflow-y-auto border-l border-ink-200 bg-white">
          <PropertiesPanel store={store} />
        </aside>
      </div>

      {dialog === "image" && (
        <AssetPicker
          title="Inserir imagem"
          allowPdf={false}
          onClose={() => setDialog(null)}
          onPick={(asset) => {
            addElement(store, makeImage(asset));
            setDialog(null);
          }}
        />
      )}
      {dialog === "table" && (
        <TableDialog
          onClose={() => setDialog(null)}
          onCreate={(rows, cols) => {
            addElement(store, makeTable(rows, cols));
            setDialog(null);
          }}
        />
      )}
      {dialog === "publish" && <PublishDialog store={store} onClose={() => setDialog(null)} />}
      {dialog === "versions" && (
        <VersionsDialog
          store={store}
          onClose={() => setDialog(null)}
          onDuplicate={(versionId) => {
            setDuplicateFrom(versionId);
            setDialog("duplicate");
          }}
        />
      )}
      {dialog === "duplicate" && (
        <DuplicateDialog
          template={template}
          versionId={duplicateFrom}
          beforeDuplicate={() => store.saveNow()}
          onClose={() => {
            setDialog(null);
            setDuplicateFrom(null);
          }}
        />
      )}
      {dialog === "preview" && <PreviewDialog doc={doc} onClose={() => setDialog(null)} />}
      {save.state === "conflict" && (
        <ConflictDialog
          onReload={async () => store.reset(await getTemplate(template.id))}
          onOverwrite={() => store.saveNow(true)}
        />
      )}
    </div>
  );
}

function SaveIndicator({ save, onRetry }: { save: { state: string; error: string | null }; onRetry: () => void }) {
  if (save.state === "saved") return <span className="text-xs font-medium text-leaf-700">Rascunho salvo ✓</span>;
  if (save.state === "pending" || save.state === "saving") return <span className="text-xs font-medium text-ink-500">Salvando…</span>;
  if (save.state === "conflict") return <span className="text-xs font-semibold text-amber-700">Conflito ao salvar</span>;
  return (
    <span className="flex items-center gap-2 text-xs font-semibold text-red-700" title={save.error ?? undefined}>
      Erro ao salvar
      <button type="button" className="underline" onClick={onRetry}>
        tentar de novo
      </button>
    </span>
  );
}

function Header({
  store,
  template,
  save,
  show,
  onDialog,
}: {
  store: EditorStore;
  template: TemplateDetail;
  save: { state: string; error: string | null };
  show: ShowValues;
  onDialog: (d: Dialog) => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const status = template.currentVersion
    ? template.unpublishedChanges || store.dirty
      ? `v${template.currentVersion.number} publicada · rascunho com alterações`
      : `v${template.currentVersion.number} publicada`
    : "nunca publicado";

  const rename = async (name: string) => {
    setRenaming(false);
    if (!name || name === template.name) return;
    try {
      const updated = await renameTemplate(template.id, { name });
      store.set({ template: { ...store.getState().template, name: updated.name } });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const btn = "rounded-lg px-3 py-1.5 text-sm font-semibold text-ink-700 hover:bg-ink-100 disabled:opacity-40";
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-ink-200 px-4 py-2">
      <Link href="/templates" className="text-sm font-semibold text-brand-700 hover:underline">
        ← Templates
      </Link>
      <div className="min-w-0">
        {renaming ? (
          <input
            autoFocus
            defaultValue={template.name}
            maxLength={120}
            className="rounded-lg border border-ink-200 px-2 py-1 text-base font-bold"
            onBlur={(e) => void rename(e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        ) : (
          <button type="button" onClick={() => setRenaming(true)} className="truncate text-left text-base font-bold text-ink-900 hover:underline" title="Renomear">
            {template.name}
          </button>
        )}
        <p className="text-[11px] text-ink-500">
          {status}
          {template.courses.length > 0 && ` · usado por ${template.courses.length} curso(s)`}
        </p>
      </div>
      <SaveIndicator save={save} onRetry={() => void store.saveNow()} />
      {error && <span className="text-xs text-red-700">{error}</span>}
      <div className="ml-auto flex items-center gap-1">
        <label className="mr-2 flex items-center gap-1 text-xs text-ink-500">
          Mostrar
          <select className="rounded-lg border border-ink-200 px-1 py-1 text-xs" value={show} onChange={(e) => store.set({ showValues: e.target.value as ShowValues })}>
            <option value="example">dados de exemplo</option>
            <option value="long">nome e curso longos</option>
            <option value="tags">etiquetas {"{variável}"}</option>
          </select>
        </label>
        <button type="button" className={btn} onClick={() => onDialog("preview")}>
          Prévia
        </button>
        <button type="button" className={btn} onClick={() => onDialog("versions")}>
          Versões
        </button>
        <button type="button" className={btn} onClick={() => onDialog("duplicate")}>
          Duplicar
        </button>
        <button
          type="button"
          disabled={template.archived}
          onClick={() => onDialog("publish")}
          className="rounded-xl bg-brand-600 px-4 py-1.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:bg-ink-200"
        >
          Publicar
        </button>
      </div>
    </header>
  );
}

function Toolbar({
  store,
  canUndo,
  canRedo,
  zoom,
  size,
  warnings,
  onDialog,
}: {
  store: EditorStore;
  canUndo: boolean;
  canRedo: boolean;
  zoom: number;
  size: string;
  warnings: string[];
  onDialog: (d: Dialog) => void;
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const [shapes, setShapes] = useState(false);
  const [sides, setSides] = useState(6);
  const [showWarnings, setShowWarnings] = useState(false);
  const shapesRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shapes) return;
    const close = (e: MouseEvent) => {
      if (shapesRef.current && !shapesRef.current.contains(e.target as Node)) setShapes(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [shapes]);

  const tool = "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-semibold text-ink-700 hover:bg-ink-100 disabled:opacity-30";
  const zoomLabel = useMemo(() => `${Math.round(zoom * 100)}%`, [zoom]);
  const shape = (label: string, make: Parameters<typeof addElement>[1]) => (
    <button
      type="button"
      className="block w-full rounded-lg px-3 py-1.5 text-left text-sm hover:bg-brand-50"
      onClick={() => {
        addElement(store, make);
        setShapes(false);
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-ink-200 bg-ink-50/60 px-3 py-1">
      <button type="button" className={tool} onClick={() => addElement(store, makeText)}>
        {icon(ICONS.plus)} Texto
      </button>
      <button type="button" className={tool} onClick={() => onDialog("image")}>
        {icon("M4 5h16v14H4zM4 15l4-4 5 5 3-3 4 4M15 9h.01")} Imagem
      </button>
      <div className="relative" ref={shapesRef}>
        <button type="button" className={tool} onClick={() => setShapes((s) => !s)}>
          {icon("M12 3l9 16H3z")} Forma ▾
        </button>
        {shapes && (
          <div className="absolute top-full left-0 z-40 mt-1 w-56 rounded-xl border border-ink-200 bg-white p-1.5 shadow-xl">
            {shape("Linha", makeLine)}
            {shape("Círculo", makeEllipse(true))}
            {shape("Elipse", makeEllipse(false))}
            {shape("Triângulo", makePolygon(3))}
            <div className="flex items-center gap-2 px-3 py-1.5">
              <button type="button" className="text-sm hover:underline" onClick={() => { addElement(store, makePolygon(sides)); setShapes(false); }}>
                Polígono com
              </button>
              <input type="number" min={3} max={12} value={sides} onChange={(e) => setSides(Math.max(3, Math.min(12, Number(e.target.value) || 3)))} className="w-14 rounded border border-ink-200 px-1 text-sm" />
              <span className="text-sm text-ink-500">lados</span>
            </div>
          </div>
        )}
      </div>
      <button type="button" className={tool} onClick={() => onDialog("table")}>
        {icon("M3 5h18v14H3zM3 10h18M3 15h18M9 5v14M15 5v14")} Tabela
      </button>
      <span className="mx-1 h-6 w-px bg-ink-200" />
      <button type="button" className={tool} disabled={!canUndo} onClick={() => store.undo()} title="Desfazer (Ctrl+Z)">
        {icon("M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3")}
      </button>
      <button type="button" className={tool} disabled={!canRedo} onClick={() => store.redo()} title="Refazer (Ctrl+Shift+Z)">
        {icon("m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3")}
      </button>
      <span className="mx-1 h-6 w-px bg-ink-200" />
      <button type="button" className={tool} onClick={() => store.set({ zoom: Math.max(0.1, zoom / 1.2) })} title="Diminuir (Ctrl −)">
        −
      </button>
      <span className="w-12 text-center text-xs font-semibold tabular-nums text-ink-600">{zoomLabel}</span>
      <button type="button" className={tool} onClick={() => store.set({ zoom: Math.min(6, zoom * 1.2) })} title="Aumentar (Ctrl +)">
        +
      </button>
      <button type="button" className={tool} onClick={() => store.set({ zoom: 0 })} title="Caber (Ctrl+0)">
        Caber
      </button>
      <button type="button" className={tool} onClick={() => store.set({ zoom: 1 })} title="Tamanho real (Ctrl+1)">
        100%
      </button>
      <span className="ml-2 text-xs text-ink-400">{size}</span>
      {resources.loadingFonts && <span className="ml-2 text-xs text-ink-400">carregando fontes…</span>}
      <div className="relative ml-auto">
        {warnings.length > 0 ? (
          <button type="button" onClick={() => setShowWarnings((s) => !s)}>
            <Pill tone="warn">{warnings.length} aviso(s) nesta página</Pill>
          </button>
        ) : (
          <Pill tone="good">sem avisos</Pill>
        )}
        {showWarnings && warnings.length > 0 && (
          <div className="absolute top-full right-0 z-40 mt-1 w-96">
            <Alert kind="warning">
              <ul className="list-disc space-y-0.5 pl-5">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </Alert>
          </div>
        )}
      </div>
    </div>
  );
}
