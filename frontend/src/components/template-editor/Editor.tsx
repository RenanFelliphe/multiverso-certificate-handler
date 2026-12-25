"use client";

// The template editor screen (docs/templates/design.md §15):
//
//   logo  Nome · status | Arquivo Editar Inserir | ↶ ↷ | salvo  avisos  zoom  Prévia  Publicar
//   (one bar, after Office's: see EditorHeader)
//   camadas · variáveis  |  página                 |  propriedades
//                        |  páginas (faixa embaixo) |
//
// The four panels (properties, layers, variables, pages) are resized by
// dragging their inner edge; dragged well past the minimum they hide, and
// come back from the Exibir menu (resizable.tsx).
//
// Shortcuts (§15) work while the focus isn't in a field or in a text
// being edited; in a text being edited, undo/redo, save and zoom still
// do (the rest is the text's: copy, paste, bold…). Text pasted on the
// page becomes a new text element (clipboard.ts).

import { useEffect, useRef, useState } from "react";
import { fitTextBoxes } from "@certificados/template-engine";
import { getTemplate, type TemplateDetail } from "@/lib/templates";
import {
  addElement,
  addImages,
  copyPayload,
  deleteSelection,
  duplicateSelection,
  groupSelection,
  makeImage,
  makeTable,
  DEFAULT_STYLE,
  nudgeSelection,
  pastePayload,
  pasteText,
  pickPageBackground,
  ungroupSelection,
} from "./actions";
import { Canvas } from "./Canvas";
import { TEXT_CLIPBOARD, clipboardText } from "./clipboard";
import { AssetPicker, ConflictDialog, DuplicateDialog, PreviewDialog, PublishDialog, TableDialog, VersionsDialog } from "./dialogs";
import { LogoLibrary } from "./LogoLibrary";
import { LayersPanel, PAGES_CHROME, PagesPanel, VariablesPanel } from "./panels";
import { EditorHeader, type Dialog } from "./EditorHeader";
import { PropertiesPanel } from "./Properties";
import { COLLAPSE_SLACK, ResizeHandle, readPanels, setPanels, useColumnWidth, type ColumnSize } from "./resizable";
import { resources } from "./resources";
import { SIGNATURE_PREF } from "./signature";
import { pageWarnings } from "./warnings";
import { EditorStore, useEditor } from "./store";
import { displayValues, useLayout, useResourcesVersion } from "./useLayout";

/** Side columns: default, minimum and maximum widths (px). */
const LEFT_COLUMN: ColumnSize = { key: "editor.leftWidth", initial: 256, min: 200, max: 420 };
const RIGHT_COLUMN: ColumnSize = { key: "editor.rightWidth", initial: 288, min: 248, max: 480 };
/** Height of the variables section, under the layers (px); the layers keep at least LAYERS_MIN. */
const VARIABLES_SECTION: ColumnSize = { key: "editor.variablesHeight", initial: 320, min: 120, max: 1200 };
const LAYERS_MIN = 120;
/** Height of the pages strip under the page (px): thumbnails from 48 to 192 px. */
const PAGES_STRIP: ColumnSize = { key: "editor.pagesHeight", initial: 104, min: PAGES_CHROME + 48, max: PAGES_CHROME + 192 };


export function TemplateEditor({ template }: { template: TemplateDetail }) {
  const [store] = useState(() => {
    const s = new EditorStore(template);
    // variable text boxes take the size of their text with the example data
    s.normalize = (doc) => fitTextBoxes(doc, { fonts: resources.provider, values: displayValues(doc) });
    return s;
  });
  useEffect(() => {
    void resources.loadFamilies();
    return () => store.dispose();
  }, [store]);
  // a font arrived: the variable boxes that use it can be measured now
  const resourcesVersion = useResourcesVersion();
  useEffect(() => store.refit(), [store, resourcesVersion]);
  return <EditorView store={store} />;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return el.isContentEditable || isField(el);
}

/** A form field (not the text being edited): keeps its own shortcuts, as Ctrl+Z. */
function isField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

function EditorView({ store }: { store: EditorStore }) {
  const doc = useEditor(store, (s) => s.doc);
  const template = useEditor(store, (s) => s.template);
  const save = useEditor(store, (s) => s.save);
  const notice = useEditor(store, (s) => s.notice);
  const pageIndex = useEditor(store, (s) => s.pageIndex);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [leftWidth, setLeftWidth] = useColumnWidth(LEFT_COLUMN);
  const [rightWidth, setRightWidth] = useColumnWidth(RIGHT_COLUMN);
  const [variablesHeight, setVariablesHeight] = useColumnWidth(VARIABLES_SECTION);
  const [pagesHeight, setPagesHeight] = useColumnWidth(PAGES_STRIP);
  const panels = useEditor(store, (s) => s.panels);
  const leftColumn = useRef<HTMLElement>(null);
  const leftShown = panels.layers || panels.variables;
  // dragged well past the minimum, an area hides (back from the Exibir menu)
  const tooSmall = (size: ColumnSize, asked: number) => asked < size.min - COLLAPSE_SLACK;
  const resizeLeft = (w: number) => (tooSmall(LEFT_COLUMN, w) ? setPanels(store, { layers: false, variables: false }) : setLeftWidth(w));
  const resizeRight = (w: number) => (tooSmall(RIGHT_COLUMN, w) ? setPanels(store, { properties: false }) : setRightWidth(w));
  const resizePages = (h: number) => (tooSmall(PAGES_STRIP, h) ? setPanels(store, { pages: false }) : setPagesHeight(h));
  // the line between layers and variables: up shrinks the layers, down the variables
  const resizeVariables = (h: number) => {
    const column = leftColumn.current?.clientHeight ?? Infinity;
    if (tooSmall(VARIABLES_SECTION, h)) return setPanels(store, { variables: false });
    if (column - h < LAYERS_MIN - COLLAPSE_SLACK) return setPanels(store, { layers: false });
    setVariablesHeight(Math.min(h, column - LAYERS_MIN));
  };
  const [duplicateFrom, setDuplicateFrom] = useState<string | null>(null);
  const layout = useLayout(doc);

  // fit the page once the canvas exists; the signature area as left last time
  useEffect(() => {
    store.set({ zoom: 0, showSignature: localStorage.getItem(SIGNATURE_PREF) !== "off", panels: readPanels() });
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
      if (document.querySelector('[role="dialog"]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      // saving works from anywhere (never the browser's "save page")
      if (mod && key === "s") return run(() => void store.saveNow());
      const zoom = () => {
        if (mod && key === "0") return run(() => store.set({ zoom: 0 }));
        if (mod && (key === "=" || key === "+")) return run(() => store.set({ zoom: Math.min(6, store.getState().zoom * 1.2) }));
        if (mod && key === "-") return run(() => store.set({ zoom: Math.max(0.1, store.getState().zoom / 1.2) }));
      };
      // a text being edited: the text editor has no history of its own —
      // each change is a step of the editor's (the content follows undo)
      if (store.getState().editingId && !isField(e.target)) {
        if (mod && key === "z" && !e.shiftKey) return run(() => store.undo());
        if (mod && ((key === "z" && e.shiftKey) || key === "y")) return run(() => store.redo());
        return zoom();
      }
      if (isTyping(e.target) || store.getState().editingId) return;
      // the top bar's menus use the arrows, Enter and Escape themselves
      if (e.defaultPrevented || (e.target instanceof Element && e.target.closest('[role="menubar"]'))) return;
      if (mod && key === "z" && !e.shiftKey) return run(() => store.undo());
      if (mod && ((key === "z" && e.shiftKey) || key === "y")) return run(() => store.redo());
      if (mod && key === "d") return run(() => duplicateSelection(store));
      if (mod && key === "g" && e.shiftKey) return run(() => ungroupSelection(store));
      if (mod && key === "g") return run(() => groupSelection(store));
      // locked items are left out, as in a drag selection
      if (mod && key === "a") return run(() => store.select(store.page.elements.filter((el) => !el.hidden && !el.locked).map((el) => el.id)));
      if (mod && (key === "0" || key === "=" || key === "+" || key === "-")) return zoom();
      if (key === "delete" || key === "backspace") return run(() => deleteSelection(store));
      if (key === "escape") return run(() => store.select([]));
      const step = e.shiftKey ? 10 : 1;
      if (key === "arrowleft") return run(() => nudgeSelection(store, -step, 0));
      if (key === "arrowright") return run(() => nudgeSelection(store, step, 0));
      if (key === "arrowup") return run(() => nudgeSelection(store, 0, -step));
      if (key === "arrowdown") return run(() => nudgeSelection(store, 0, step));
    };
    // Copy/paste through the clipboard events: works between templates and tabs.
    // A text being edited copies the stretch itself (HTML and plain text);
    // here it also goes with its look (clipboard.ts). It is read before the
    // text editor handles the event (a cut empties the selection) and
    // written after it (the text editor clears the clipboard data first).
    let stretch: string | null = null;
    const readStretch = (e: ClipboardEvent) => {
      const { editingId, textEditing } = store.getState();
      // (the stretch may start at a variable tag, which isn't editable itself)
      const inText = e.target instanceof Element && e.target.closest(".tpl-text-editor");
      const content = editingId && textEditing && inText ? textEditing.copy() : null;
      stretch = content ? JSON.stringify(content) : null;
    };
    // Otherwise the selected elements are copied.
    const copyElements = (e: ClipboardEvent): boolean => {
      if (store.getState().editingId) {
        if (stretch) e.clipboardData?.setData(TEXT_CLIPBOARD, stretch);
        stretch = null;
        return false;
      }
      if (isTyping(e.target)) return false;
      const payload = copyPayload(store);
      if (!payload) return false;
      e.clipboardData?.setData("text/plain", payload);
      e.preventDefault();
      return true;
    };
    const onCopy = (e: ClipboardEvent) => void copyElements(e);
    // only elements copied here are removed (a stretch cut in a text is the text editor's)
    const onCut = (e: ClipboardEvent) => {
      if (copyElements(e)) deleteSelection(store);
    };
    const onPaste = (e: ClipboardEvent) => {
      if (isTyping(e.target) || store.getState().editingId) return;
      if (document.querySelector('[role="dialog"]')) return;
      const text = e.clipboardData?.getData("text/plain");
      if (text && pastePayload(store, text)) {
        e.preventDefault();
        return;
      }
      // any other text becomes a new text element
      const content = clipboardText(e.clipboardData, DEFAULT_STYLE);
      if (!content) return;
      e.preventDefault();
      pasteText(store, content);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("copy", readStretch, true);
    document.addEventListener("cut", readStretch, true);
    document.addEventListener("copy", onCopy);
    document.addEventListener("cut", onCut);
    document.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("copy", readStretch, true);
      document.removeEventListener("cut", readStretch, true);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("cut", onCut);
      document.removeEventListener("paste", onPaste);
    };
  }, [store]);

  const warnings = pageWarnings(doc, layout, pageIndex);

  return (
    <div className="flex h-screen min-h-0 flex-col bg-white">
      <EditorHeader
        store={store}
        onDialog={setDialog}
        warnings={warnings}
        pageLabel={doc.pages.length > 1 ? `Página ${pageIndex + 1}${doc.pages[pageIndex]?.name ? ` (${doc.pages[pageIndex].name})` : ""}` : null}
      />
      {template.archived && (
        <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900">
          Este template está arquivado: dá para ver, mas não para salvar nem publicar. Desarquive na lista de templates.
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {leftShown && (
          <aside ref={leftColumn} className="relative flex shrink-0 flex-col border-r border-ink-200 bg-white" style={{ width: leftWidth }}>
            <ResizeHandle side="right" width={leftWidth} size={LEFT_COLUMN} onResize={resizeLeft} label="Largura da coluna de camadas e variáveis" />
            {/* layers above, variables below: the line between them is dragged; alone, either fills the column */}
            {panels.layers && (
              <div className="flex flex-1 flex-col" style={{ minHeight: LAYERS_MIN }}>
                <LayersPanel store={store} />
              </div>
            )}
            {panels.variables && (
              <div
                className={`relative flex flex-col ${panels.layers ? "shrink-0 border-t border-ink-200" : "min-h-0 flex-1"}`}
                style={panels.layers ? { height: variablesHeight, maxHeight: `calc(100% - ${LAYERS_MIN}px)` } : undefined}
              >
                {panels.layers && <ResizeHandle side="top" width={variablesHeight} size={VARIABLES_SECTION} onResize={resizeVariables} label="Altura das seções Camadas e Variáveis" />}
                <VariablesPanel store={store} />
              </div>
            )}
          </aside>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="relative flex min-h-0 flex-1 flex-col">
            <Canvas store={store} layout={layout} />
            {notice && (
              <div className="pointer-events-none absolute bottom-4 left-1/2 z-30 -translate-x-1/2">
                <div className="pointer-events-auto rounded-xl bg-ink-900 px-4 py-2 text-sm text-white shadow-lg">{notice}</div>
              </div>
            )}
          </div>
          {/* pages, fixed under the page (like Canva's) */}
          {panels.pages && (
            <div className="relative shrink-0 border-t border-ink-200" style={{ height: pagesHeight }}>
              <ResizeHandle side="top" width={pagesHeight} size={PAGES_STRIP} onResize={resizePages} label="Altura da faixa de páginas" />
              <PagesPanel store={store} layout={layout} height={pagesHeight} />
            </div>
          )}
        </div>
        {panels.properties && (
          // data-popover-side: its color and paragraph panels open beside the column, over the page (Popover.tsx)
          <aside data-popover-side="left" className="relative shrink-0 border-l border-ink-200 bg-white" style={{ width: rightWidth }}>
            <ResizeHandle side="left" width={rightWidth} size={RIGHT_COLUMN} onResize={resizeRight} label="Largura da coluna de propriedades" />
            <div className="h-full overflow-y-auto">
              <PropertiesPanel store={store} />
            </div>
          </aside>
        )}
      </div>

      {dialog === "background" && (
        <AssetPicker
          title="Fundo da página"
          allowPdf
          onClose={() => setDialog(null)}
          onPick={(asset) => {
            pickPageBackground(store, asset);
            setDialog(null);
          }}
        />
      )}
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
      {dialog === "logo" && (
        <LogoLibrary
          onClose={() => setDialog(null)}
          onPick={(asset) => {
            // the library only loaded its thumbnail: the page needs the file
            resources.remember(asset);
            addElement(store, makeImage(asset));
            setDialog(null);
          }}
          onPickMany={(logos) => {
            // the page draws them from the cache: make sure each one is loading
            logos.forEach((logo) => resources.remember(logo.asset));
            addImages(store, logos.map((logo) => ({ asset: logo.asset, name: logo.name })));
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

