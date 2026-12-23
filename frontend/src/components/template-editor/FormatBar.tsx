"use client";

// The format bar over a text (design §15): font, size, color, bold, italic,
// underline, strike (a variant the font doesn't have is disabled — the PDF
// never fakes a style), paragraph alignment and variables.
//
// It shows as soon as a text is selected, and works on:
// - the whole text, while the text is only selected (ElementFormatBar) —
//   like the properties panel with nothing selected inside the text;
// - the selected stretch, while the text is being edited (EditorFormatBar).
//
// It stays in the visible part of the canvas: above the text, or below it
// when there's no room above (stuck to the top edge if neither fits);
// shifted sideways rather than cut, and on two rows when the canvas is
// narrower than it. Its color picker and variable menu are Popovers, over
// everything.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import { variantOf, type TemplateDocument, type TextContent, type TextStyle } from "@certificados/template-engine";
import { ColorPicker } from "./ColorPicker";
import { FontUploadDialog } from "./dialogs";
import { cssFamily, resources } from "./resources";
import { DEFAULT_PARAGRAPH, appendVariable, applyWholeStyle, type ParagraphProps } from "./richText";
import { VariableMenu } from "./VariableMenu";

type Align = ParagraphProps["align"];

interface BarState {
  family: string;
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  align: Align;
}

interface BarActions {
  setStyle: (patch: Partial<TextStyle>) => void;
  setAlign: (align: Align) => void;
  insertVariable: (name: string) => void;
  /** After the font dialog closes (gives the focus back to the text being edited). */
  refocus?: () => void;
}

const btn = (active: boolean) =>
  `h-7 min-w-7 rounded-md px-1.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
    active ? "bg-brand-600 text-white" : "text-ink-700 hover:bg-ink-100"
  }`;

const ALIGN_LABEL = { left: "Alinhar à esquerda", center: "Centralizar", right: "Alinhar à direita", justify: "Justificar" } as const;

/** The box's extent on the page, in screen pixels (the bar goes above it, or below). */
export interface BarBox {
  left: number;
  top: number;
  bottom: number;
}

/** Box corners → where the bar goes (in screen pixels). */
export function barPosition(matrix: readonly number[], width: number, height: number, zoom: number): BarBox {
  const [a, b, c, d, e, f] = matrix;
  const ys = [f, f + b * width, f + d * height, f + b * width + d * height];
  return {
    left: Math.min(e, e + a * width, e + c * height, e + a * width + c * height) * zoom,
    top: Math.min(...ys) * zoom,
    bottom: Math.max(...ys) * zoom,
  };
}

/** Space between the bar and the box, and the edges of the visible canvas (px). */
const BAR_GAP = 8;
const BAR_EDGE = 8;

/**
 * Places the bar (a child of the page) in the visible part of the canvas
 * (the element marked data-canvas-scroll), as the top of this file says.
 */
function placeBar(el: HTMLElement | null, box: BarBox) {
  const page = el?.offsetParent;
  const scroller = el?.closest<HTMLElement>("[data-canvas-scroll]");
  if (!el || !(page instanceof HTMLElement) || !scroller) return;
  const p = page.getBoundingClientRect();
  const s = scroller.getBoundingClientRect();
  // the visible canvas, in the page's coordinates (scroll bars left out)
  const view = { left: s.left - p.left, top: s.top - p.top, right: s.left + scroller.clientWidth - p.left, bottom: s.top + scroller.clientHeight - p.top };
  el.style.maxWidth = `${Math.max(160, view.right - view.left - 2 * BAR_EDGE)}px`;
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const minY = view.top + 2;
  const maxY = view.bottom - BAR_EDGE;
  const above = box.top - BAR_GAP - h;
  const below = box.bottom + BAR_GAP;
  const y = above >= minY ? above : below + h <= maxY ? below : minY;
  const x = Math.max(view.left + BAR_EDGE, Math.min(box.left, view.right - BAR_EDGE - w));
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
}

function FormatBarView({
  state,
  actions,
  doc,
  templateColors,
  left,
  top,
  bottom,
}: {
  state: BarState;
  actions: BarActions;
  doc: TemplateDocument;
  templateColors: string[];
} & BarBox) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const [uploading, setUploading] = useState(false);
  const family = resources.familyOf(state.family);
  const has = (bold: boolean, italic: boolean) => Boolean(family?.variants[variantOf(bold, italic)]);
  const { setStyle } = actions;
  const bar = useRef<HTMLDivElement>(null);
  const box = useRef<BarBox>({ left, top, bottom });

  // placed before each paint (the box or the bar's content changed)…
  useLayoutEffect(() => {
    box.current = { left, top, bottom };
    placeBar(bar.current, box.current);
  });
  // …and when the canvas scrolls or changes size
  useEffect(() => {
    const scroller = bar.current?.closest<HTMLElement>("[data-canvas-scroll]");
    if (!scroller) return;
    const place = () => placeBar(bar.current, box.current);
    const resized = new ResizeObserver(place);
    resized.observe(scroller);
    scroller.addEventListener("scroll", place, { passive: true });
    return () => {
      resized.disconnect();
      scroller.removeEventListener("scroll", place);
    };
  }, []);

  return (
    <div
      ref={bar}
      className="absolute z-30 flex flex-wrap items-center gap-1 rounded-xl border border-ink-200 bg-white px-2 py-1 shadow-lg"
      style={{ left: Math.max(0, left), top: Math.max(-44, top - 46) }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => {
        // keep the editor's selection when clicking the bar (except in fields)
        const tag = (e.target as HTMLElement).tagName;
        if (tag !== "SELECT" && tag !== "INPUT") e.preventDefault();
      }}
    >
      <select
        aria-label="Fonte"
        className="h-7 max-w-36 rounded-md border border-ink-200 px-1 text-xs"
        value={family?.family ?? state.family}
        onFocus={() => resources.fontFamilies.forEach((f) => void resources.ensureFonts([{ family: f.family, variant: "regular" }]))}
        onChange={(e) => {
          if (e.target.value === "__upload") return setUploading(true);
          const name = e.target.value;
          void resources.ensureFamily(name);
          const f = resources.familyOf(name);
          // keep only the styles the new family has
          const bold = state.bold && Boolean(f?.variants[variantOf(true, state.italic)]);
          const italic = state.italic && Boolean(f?.variants[variantOf(bold, true)]);
          setStyle({ fontFamily: name, ...(bold !== state.bold ? { bold } : {}), ...(italic !== state.italic ? { italic } : {}) });
        }}
      >
        {!family && <option value={state.family}>{state.family} (não cadastrada)</option>}
        {resources.fontFamilies
          .filter((f) => f.active || f.family === family?.family)
          .map((f) => (
            <option key={f.id} value={f.family} style={{ fontFamily: `"${cssFamily(f.family)}"` }}>
              {f.family}
            </option>
          ))}
        <option value="__upload">+ Adicionar fonte…</option>
      </select>
      {uploading && (
        <FontUploadDialog
          onClose={() => {
            setUploading(false);
            actions.refocus?.();
          }}
          onDone={(name) => {
            setUploading(false);
            void resources.ensureFamily(name);
            setStyle({ fontFamily: name });
          }}
        />
      )}
      <input
        aria-label="Tamanho"
        type="number"
        min={1}
        max={400}
        step={0.5}
        className="h-7 w-14 rounded-md border border-ink-200 px-1 text-xs"
        key={state.size}
        defaultValue={state.size}
        onBlur={(e) => {
          const n = Number(e.target.value);
          if (n >= 1 && n <= 400 && n !== state.size) setStyle({ fontSize: n });
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
      />
      <ColorPicker label="Cor do texto" size="h-7 shrink-0" color={state.color} onChange={(color) => color && setStyle({ color })} templateColors={templateColors} />
      <span className="mx-0.5 h-5 w-px bg-ink-200" />
      <button type="button" title="Negrito (Ctrl+B)" className={btn(state.bold)} disabled={!state.bold && !has(true, state.italic)} onClick={() => setStyle({ bold: !state.bold })}>
        B
      </button>
      <button type="button" title="Itálico (Ctrl+I)" className={`${btn(state.italic)} italic`} disabled={!state.italic && !has(state.bold, true)} onClick={() => setStyle({ italic: !state.italic })}>
        I
      </button>
      <button type="button" title="Sublinhado (Ctrl+U)" className={`${btn(state.underline)} underline`} onClick={() => setStyle({ underline: !state.underline })}>
        U
      </button>
      <button type="button" title="Tachado" className={`${btn(state.strike)} line-through`} onClick={() => setStyle({ strike: !state.strike })}>
        S
      </button>
      <span className="mx-0.5 h-5 w-px bg-ink-200" />
      {(["left", "center", "right", "justify"] as const).map((align) => (
        <button key={align} type="button" title={ALIGN_LABEL[align]} className={btn(state.align === align)} onClick={() => actions.setAlign(align)}>
          <AlignIcon align={align} />
        </button>
      ))}
      <span className="mx-0.5 h-5 w-px bg-ink-200" />
      <VariableMenu doc={doc} onPick={actions.insertVariable} />
    </div>
  );
}

// ---------------------------------------------------------------------
// Selected text (not being edited): the whole text
// ---------------------------------------------------------------------

export function ElementFormatBar({
  content,
  doc,
  templateColors,
  left,
  top,
  bottom,
  onChange,
}: {
  content: TextContent;
  doc: TemplateDocument;
  templateColors: string[];
  /** Commits a whole-text change (`key` coalesces bursts, like the panel's). */
  onChange: (fn: (content: TextContent) => TextContent, key?: string) => void;
} & BarBox) {
  const { style } = content;
  const state: BarState = {
    family: style.fontFamily,
    size: style.fontSize,
    color: style.color,
    bold: style.bold,
    italic: style.italic,
    underline: style.underline,
    strike: style.strike,
    align: content.paragraphs[0]?.align ?? "left",
  };
  const actions: BarActions = {
    setStyle: (patch) => onChange((c) => applyWholeStyle(c, patch), patch.color !== undefined ? "color" : undefined),
    setAlign: (align) => onChange((c) => ({ ...c, paragraphs: c.paragraphs.map((p) => ({ ...p, align })) })),
    insertVariable: (name) => onChange((c) => appendVariable(c, name)),
  };
  return <FormatBarView state={state} actions={actions} doc={doc} templateColors={templateColors} left={left} top={top} bottom={bottom} />;
}

// ---------------------------------------------------------------------
// Text being edited: the selected stretch
// ---------------------------------------------------------------------

export function EditorFormatBar({
  editor,
  base,
  doc,
  templateColors,
  left,
  top,
  bottom,
  applyToSelection,
}: {
  editor: Editor;
  /** The current content: its base style is the one the conversions use. */
  base: TextContent;
  doc: TemplateDocument;
  templateColors: string[];
  applyToSelection: (patch: Partial<TextStyle>) => void;
} & BarBox) {
  const state = useEditorState({
    editor,
    selector: ({ editor: e }): BarState => {
      const style = (e.getAttributes("tplStyle") ?? {}) as { fontFamily?: string | null; fontSize?: number | null; color?: string | null };
      const para = (e.getAttributes("paragraph").tpl as ParagraphProps | null) ?? base.paragraphs[0] ?? DEFAULT_PARAGRAPH;
      return {
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        underline: e.isActive("underline"),
        strike: e.isActive("strike"),
        family: style.fontFamily || base.style.fontFamily,
        size: Number(style.fontSize) || base.style.fontSize,
        color: style.color || base.style.color,
        align: para.align,
      };
    },
  });
  if (!state) return null;

  const actions: BarActions = {
    setStyle: (patch) => {
      applyToSelection(patch);
      editor.commands.focus();
    },
    // alignment of the paragraphs the selection touches
    setAlign: (align) => {
      const { from, to } = editor.state.selection;
      const tr = editor.state.tr;
      editor.state.doc.nodesBetween(from, to, (node, pos) => {
        if (node.type.name !== "paragraph") return;
        const tpl = { ...DEFAULT_PARAGRAPH, ...((node.attrs.tpl as ParagraphProps | null) ?? base.paragraphs[0] ?? {}) };
        const props = Object.fromEntries(Object.entries(tpl).filter(([k]) => k !== "runs"));
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, tpl: { ...props, align } });
      });
      editor.view.dispatch(tr);
      editor.commands.focus();
    },
    insertVariable: (name) => editor.chain().focus().insertContent({ type: "variable", attrs: { name } }).run(),
    refocus: () => editor.commands.focus(),
  };
  return <FormatBarView state={state} actions={actions} doc={doc} templateColors={templateColors} left={left} top={top} bottom={bottom} />;
}

export function AlignIcon({ align }: { align: "left" | "center" | "right" | "justify" }) {
  const lines = {
    left: ["M3 6h18", "M3 10h12", "M3 14h18", "M3 18h10"],
    center: ["M3 6h18", "M6 10h12", "M3 14h18", "M7 18h10"],
    right: ["M3 6h18", "M9 10h12", "M3 14h18", "M11 18h10"],
    justify: ["M3 6h18", "M3 10h18", "M3 14h18", "M3 18h18"],
  }[align];
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="mx-auto h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
      {lines.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
