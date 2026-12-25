// Editor state (docs/templates/design.md §5.2): one store for the document,
// the selection and the current page, with history (undo/redo, 50 steps)
// and automatic saving ~2 s after the last change.
//
// History: `commit` pushes a step; consecutive commits with the same
// `coalesce` key within 1.2 s become one step (typing a number, nudging
// with the arrows). A drag is a gesture: `beginGesture` keeps the state
// before it, `preview` changes the document without history, `endGesture`
// records one step if anything changed.
//
// Saving: the draft carries the revision it was based on; a 409 from the
// API means someone else saved first — the editor asks to reload or to
// overwrite (design §11).

import { useSyncExternalStore } from "react";
import type { CellRange, Page, TemplateDocument, TextContent, TextStyle } from "@certificados/template-engine";
import { ApiError } from "@/lib/api";
import { saveDraft, type TemplateDetail } from "@/lib/templates";

export const HISTORY_LIMIT = 50;
const SAVE_DELAY_MS = 2000;
const COALESCE_MS = 1200;

/** The editor's side panels, shown or hidden from the Exibir menu. */
export type PanelKey = "properties" | "layers" | "variables" | "pages";
export type Panels = Record<PanelKey, boolean>;

export type SaveState = "saved" | "pending" | "saving" | "error" | "conflict";

export interface TableSelection {
  tableId: string;
  range: CellRange;
}

/**
 * The text being edited in place, as the properties panel sees it: the
 * selected stretch and how to change it. Null when no text is being edited.
 */
export interface TextEditing {
  /** Element (or table) being edited. */
  elementId: string;
  /** Nothing selected (just the cursor): the panel works on the whole text. */
  empty: boolean;
  /** Effective style of the selection (where it varies, the style at its start). */
  style: TextStyle;
  /** Applies a style to the selected stretch. */
  apply: (patch: Partial<TextStyle>) => void;
  /** The selected stretch with its look (clipboard.ts); null when nothing is selected. */
  copy: () => TextContent | null;
}

export interface EditorState {
  template: TemplateDetail;
  doc: TemplateDocument;
  pageIndex: number;
  /** Selected element ids (on the current page). */
  selection: string[];
  /** Text element (or table, with `tableCell`) being edited in place. */
  editingId: string | null;
  tableCell: TableSelection | null;
  canUndo: boolean;
  canRedo: boolean;
  save: { state: SaveState; revision: number; error: string | null; savedAt: string | null };
  zoom: number;
  /** Last notice of an action ("2 itens bloqueados não se moveram"). */
  notice: string | null;
  textEditing: TextEditing | null;
  /** An element is being moved, resized or rotated (from its first change until release): overlays such as the format bar hide. */
  dragging: boolean;
  /** Draws the digital signature area on the page (design §6.3); remembered in the browser. */
  showSignature: boolean;
  /** Which side panels are shown; remembered in the browser. */
  panels: Panels;
}

type Listener = () => void;

export class EditorStore {
  private state: EditorState;
  private readonly listeners = new Set<Listener>();
  private past: TemplateDocument[] = [];
  private future: TemplateDocument[] = [];
  private lastCoalesce: { key: string; at: number } | null = null;
  private gestureStart: TemplateDocument | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saving = false;
  private savedDoc: TemplateDocument;
  private noticeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(template: TemplateDetail) {
    this.savedDoc = template.draft;
    this.state = {
      template,
      doc: template.draft,
      pageIndex: 0,
      selection: [],
      editingId: null,
      tableCell: null,
      canUndo: false,
      canRedo: false,
      save: { state: "saved", revision: template.draftRevision, error: null, savedAt: template.draftUpdatedAt },
      zoom: 1,
      notice: null,
      textEditing: null,
      dragging: false,
      showSignature: true,
      panels: { properties: true, layers: true, variables: true, pages: true },
    };
  }

  /**
   * Applied to every document committed or previewed: the editor fits the
   * variable text boxes to their text here (design §9.3), so the fitted
   * size is part of the same undo step as the change that caused it.
   */
  normalize: (doc: TemplateDocument) => TemplateDocument = (doc) => doc;

  /** Normalizes the current document again (a font arrived), with no undo step. */
  refit() {
    const next = this.normalize(this.state.doc);
    if (next !== this.state.doc) this.applyDoc(next, undefined, !this.gestureStart);
  }

  getState = (): EditorState => this.state;

  subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  set(patch: Partial<EditorState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  get page(): Page {
    return this.state.doc.pages[this.state.pageIndex] ?? this.state.doc.pages[0];
  }

  // History ----------------------------------------------------------

  private flags() {
    return { canUndo: this.past.length > 0, canRedo: this.future.length > 0 };
  }

  commit(input: TemplateDocument, options: { coalesce?: string; selection?: string[] } = {}) {
    if (input === this.state.doc) return;
    const doc = this.normalize(input);
    if (doc === this.state.doc) return;
    const now = Date.now();
    const merge = options.coalesce && this.lastCoalesce?.key === options.coalesce && now - this.lastCoalesce.at < COALESCE_MS;
    if (!merge) {
      this.past.push(this.state.doc);
      if (this.past.length > HISTORY_LIMIT) this.past.shift();
    }
    this.lastCoalesce = options.coalesce ? { key: options.coalesce, at: now } : null;
    this.future = [];
    this.applyDoc(doc, options.selection);
  }

  /** Changes the current page through `fn`. */
  commitPage(fn: (page: Page) => Page, options: { coalesce?: string; selection?: string[] } = {}) {
    const { doc, pageIndex } = this.state;
    const page = doc.pages[pageIndex];
    const next = fn(page);
    if (next === page) return;
    this.commit({ ...doc, pages: doc.pages.map((p, i) => (i === pageIndex ? next : p)) }, options);
  }

  beginGesture() {
    this.gestureStart = this.state.doc;
    this.lastCoalesce = null;
  }

  preview(doc: TemplateDocument) {
    this.applyDoc(this.normalize(doc), undefined, false);
    if (this.gestureStart && !this.state.dragging) this.set({ dragging: true });
  }

  previewPage(fn: (page: Page) => Page) {
    const { doc, pageIndex } = this.state;
    this.preview({ ...doc, pages: doc.pages.map((p, i) => (i === pageIndex ? fn(p) : p)) });
  }

  endGesture() {
    const start = this.gestureStart;
    this.gestureStart = null;
    if (this.state.dragging) this.set({ dragging: false });
    if (!start || start === this.state.doc) return;
    this.past.push(start);
    if (this.past.length > HISTORY_LIMIT) this.past.shift();
    this.future = [];
    this.set(this.flags());
    this.scheduleSave();
  }

  /** The gesture start (to compute a drag from the original state). */
  get gestureBase(): TemplateDocument | null {
    return this.gestureStart;
  }

  undo() {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.state.doc);
    this.lastCoalesce = null;
    this.applyDoc(prev);
  }

  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.state.doc);
    this.lastCoalesce = null;
    this.applyDoc(next);
  }

  private applyDoc(doc: TemplateDocument, selection?: string[], save = true) {
    const pageIndex = Math.min(this.state.pageIndex, doc.pages.length - 1);
    const ids = new Set<string>();
    const walk = (els: Page["elements"]) => {
      for (const el of els) {
        ids.add(el.id);
        if (el.type === "group") walk(el.children);
      }
    };
    walk(doc.pages[pageIndex].elements);
    const sel = (selection ?? this.state.selection).filter((id) => ids.has(id));
    this.set({
      doc,
      pageIndex,
      selection: sel,
      editingId: this.state.editingId && ids.has(this.state.editingId) ? this.state.editingId : null,
      tableCell: this.state.tableCell && ids.has(this.state.tableCell.tableId) ? this.state.tableCell : null,
      ...this.flags(),
    });
    if (save) this.scheduleSave();
  }

  // Selection and page -----------------------------------------------

  select(ids: string[]) {
    const same = ids.length === this.state.selection.length && ids.every((id, i) => id === this.state.selection[i]);
    if (same && !this.state.editingId) return;
    this.set({ selection: ids, editingId: null, tableCell: ids.length === 1 && this.state.tableCell?.tableId === ids[0] ? this.state.tableCell : null });
  }

  goToPage(index: number) {
    if (index === this.state.pageIndex) return;
    this.set({ pageIndex: index, selection: [], editingId: null, tableCell: null });
  }

  notify(message: string | null) {
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
    this.set({ notice: message });
    if (message) this.noticeTimer = setTimeout(() => this.set({ notice: null }), 5000);
  }

  // Saving -----------------------------------------------------------

  get dirty(): boolean {
    return this.state.doc !== this.savedDoc;
  }

  private scheduleSave() {
    if (this.state.save.state === "conflict") return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (!this.dirty) return;
    this.set({ save: { ...this.state.save, state: this.saving ? "saving" : "pending" } });
    this.saveTimer = setTimeout(() => void this.saveNow(), SAVE_DELAY_MS);
  }

  async saveNow(force = false): Promise<void> {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.saving || (!this.dirty && !force)) return;
    this.saving = true;
    const doc = this.state.doc;
    this.set({ save: { ...this.state.save, state: "saving", error: null } });
    try {
      const saved = await saveDraft(this.state.template.id, doc, this.state.save.revision, force);
      this.savedDoc = doc;
      this.set({
        template: { ...saved, draft: doc },
        save: { state: "saved", revision: saved.draftRevision, error: null, savedAt: saved.draftUpdatedAt },
      });
    } catch (err) {
      if (err instanceof ApiError && err.code === "draft_conflict") {
        this.set({ save: { ...this.state.save, state: "conflict", error: err.message } });
      } else {
        this.set({ save: { ...this.state.save, state: "error", error: (err as Error).message } });
      }
    } finally {
      this.saving = false;
    }
    // changes made while saving
    if (this.state.save.state === "saved" && this.dirty) this.scheduleSave();
  }

  /** Replaces everything with what the server has (reload after a conflict, restore a version). */
  reset(template: TemplateDetail) {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.past = [];
    this.future = [];
    this.savedDoc = template.draft;
    this.set({
      template,
      doc: template.draft,
      pageIndex: Math.min(this.state.pageIndex, template.draft.pages.length - 1),
      selection: [],
      editingId: null,
      tableCell: null,
      canUndo: false,
      canRedo: false,
      save: { state: "saved", revision: template.draftRevision, error: null, savedAt: template.draftUpdatedAt },
    });
  }

  dispose() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    if (this.noticeTimer) clearTimeout(this.noticeTimer);
  }
}

export function useEditor<T>(store: EditorStore, select: (state: EditorState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => select(store.getState()),
    () => select(store.getState())
  );
}

/** Short random id for new elements and pages. */
export function newId(prefix = "el"): string {
  const random = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}
