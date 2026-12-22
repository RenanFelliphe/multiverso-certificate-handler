"use client";

// Editing a text in place (docs/templates/design.md §5.1, T6): TipTap laid
// over the box, with the same fonts (FontFace from the same files). While
// typing the browser lays the text out, so a line may break a little
// differently; leaving the edit (Esc or a click outside) goes back to the
// engine's drawing. Every change is committed (one undo step per burst of
// typing) so nothing is lost if the page closes.
//
// The floating bar formats the selected stretch: font, size, color, bold,
// italic, underline, strike (a variant the font doesn't have is disabled —
// the PDF never fakes a style), alignment of the paragraph and variables.

import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import Document from "@tiptap/extension-document";
import Text from "@tiptap/extension-text";
import Bold from "@tiptap/extension-bold";
import Italic from "@tiptap/extension-italic";
import Underline from "@tiptap/extension-underline";
import Strike from "@tiptap/extension-strike";
import HardBreak from "@tiptap/extension-hard-break";
import { variantOf, type Matrix, type TextContent } from "@certificados/template-engine";
import { ColorPicker } from "./ColorPicker";
import { cssFamily, resources } from "./resources";
import { DEFAULT_PARAGRAPH, TplParagraph, TplStyle, VariableNode, fromTipTap, toTipTap, type ParagraphProps } from "./richText";
import { VariableMenu } from "./VariableMenu";
import type { TemplateDocument } from "@certificados/template-engine";

export function TextEditor({
  content,
  matrix,
  width,
  height,
  zoom,
  doc,
  templateColors,
  onChange,
  onDone,
}: {
  content: TextContent;
  /** Box → page (points). */
  matrix: Matrix;
  width: number;
  height: number;
  zoom: number;
  doc: TemplateDocument;
  templateColors: string[];
  onChange: (content: TextContent) => void;
  onDone: () => void;
}) {
  // the base style can't change while editing: keep the one we started with
  const [base] = useState(content);
  const changeRef = useRef(onChange);
  const doneRef = useRef(onDone);
  useEffect(() => {
    changeRef.current = onChange;
    doneRef.current = onDone;
  });

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [Document, TplParagraph, Text, Bold, Italic, Underline, Strike, HardBreak, TplStyle, VariableNode],
    content: toTipTap(base),
    autofocus: "end",
    editorProps: {
      attributes: { class: "tpl-text-editor outline-none", spellcheck: "false" },
      handleKeyDown: (_view, event) => {
        if (event.key === "Escape") {
          doneRef.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: e }) => changeRef.current(fromTipTap(e.getJSON(), base)),
  });

  useEffect(() => {
    void resources.ensureFamily(base.style.fontFamily);
  }, [base.style.fontFamily]);

  const [a, b, c, d, e, f] = matrix;
  const justify = { top: "flex-start", middle: "center", bottom: "flex-end" }[base.verticalAlign];

  return (
    <>
      <div
        className="absolute top-0 left-0 z-20"
        style={{ transformOrigin: "0 0", transform: `scale(${zoom}) matrix(${a},${b},${c},${d},${e},${f})`, width, minHeight: height }}
        onPointerDown={(ev) => ev.stopPropagation()}
      >
        <div
          className="flex h-full flex-col bg-white/70 outline outline-1 outline-brand-500"
          style={{
            minHeight: height,
            justifyContent: justify,
            fontFamily: `"${cssFamily(base.style.fontFamily)}"`,
            fontSize: `${base.style.fontSize}px`,
            color: base.style.color,
            fontKerning: "none",
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          <EditorContent editor={editor} />
        </div>
      </div>
      {editor && (
        <FormatBar
          editor={editor}
          base={base}
          doc={doc}
          templateColors={templateColors}
          // above the box, in screen pixels
          left={Math.min(e, e + a * width, e + c * height, e + a * width + c * height) * zoom}
          top={Math.min(f, f + b * width, f + d * height, f + b * width + d * height) * zoom}
        />
      )}
    </>
  );
}

const btn = (active: boolean) =>
  `h-7 min-w-7 rounded-md px-1.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
    active ? "bg-brand-600 text-white" : "text-ink-700 hover:bg-ink-100"
  }`;

function FormatBar({
  editor,
  base,
  doc,
  templateColors,
  left,
  top,
}: {
  editor: Editor;
  base: TextContent;
  doc: TemplateDocument;
  templateColors: string[];
  left: number;
  top: number;
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const style = (e.getAttributes("tplStyle") ?? {}) as { fontFamily?: string | null; fontSize?: number | null; color?: string | null };
      const para = (e.getAttributes("paragraph").tpl as ParagraphProps | null) ?? base.paragraphs[0] ?? DEFAULT_PARAGRAPH;
      return {
        bold: e.isActive("bold"),
        italic: e.isActive("italic"),
        underline: e.isActive("underline"),
        strike: e.isActive("strike"),
        family: style.fontFamily || base.style.fontFamily,
        size: style.fontSize || base.style.fontSize,
        color: style.color || base.style.color,
        align: para.align,
      };
    },
  });
  if (!state) return null;

  const family = resources.familyOf(state.family);
  const has = (bold: boolean, italic: boolean) => Boolean(family?.variants[variantOf(bold, italic)]);
  const setStyle = (attrs: Record<string, unknown>) => {
    const current = editor.getAttributes("tplStyle");
    const next = { fontFamily: null, fontSize: null, color: null, ...current, ...attrs };
    // the base value is "no override"
    if (next.fontFamily === base.style.fontFamily) next.fontFamily = null;
    if (Number(next.fontSize) === base.style.fontSize) next.fontSize = null;
    if (next.color === base.style.color) next.color = null;
    const chain = editor.chain().focus();
    if (!next.fontFamily && !next.fontSize && !next.color) chain.unsetMark("tplStyle").run();
    else chain.setMark("tplStyle", next).run();
  };
  const setAlign = (align: ParagraphProps["align"]) => {
    const { from, to } = editor.state.selection;
    const tr = editor.state.tr;
    editor.state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name !== "paragraph") return;
      const tpl = { ...DEFAULT_PARAGRAPH, ...((node.attrs.tpl as ParagraphProps | null) ?? base.paragraphs[0] ?? {}) };
      const { runs: _r, ...props } = tpl as ParagraphProps & { runs?: unknown };
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, tpl: { ...props, align } });
    });
    editor.view.dispatch(tr);
    editor.commands.focus();
  };

  return (
    <div
      className="absolute z-30 flex items-center gap-1 rounded-xl border border-ink-200 bg-white px-2 py-1 shadow-lg"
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
        onChange={(e) => {
          void resources.ensureFamily(e.target.value);
          setStyle({ fontFamily: e.target.value });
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
      </select>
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
      <ColorPicker label="Cor do texto" color={state.color} onChange={(color) => color && setStyle({ color })} templateColors={templateColors} />
      <span className="mx-0.5 h-5 w-px bg-ink-200" />
      <button type="button" title="Negrito (Ctrl+B)" className={btn(state.bold)} disabled={!state.bold && !has(true, state.italic)} onClick={() => editor.chain().focus().toggleBold().run()}>
        B
      </button>
      <button type="button" title="Itálico (Ctrl+I)" className={`${btn(state.italic)} italic`} disabled={!state.italic && !has(state.bold, true)} onClick={() => editor.chain().focus().toggleItalic().run()}>
        I
      </button>
      <button type="button" title="Sublinhado (Ctrl+U)" className={`${btn(state.underline)} underline`} onClick={() => editor.chain().focus().toggleUnderline().run()}>
        U
      </button>
      <button type="button" title="Tachado" className={`${btn(state.strike)} line-through`} onClick={() => editor.chain().focus().toggleStrike().run()}>
        S
      </button>
      <span className="mx-0.5 h-5 w-px bg-ink-200" />
      {(["left", "center", "right", "justify"] as const).map((align) => (
        <button key={align} type="button" title={ALIGN_LABEL[align]} className={btn(state.align === align)} onClick={() => setAlign(align)}>
          <AlignIcon align={align} />
        </button>
      ))}
      <span className="mx-0.5 h-5 w-px bg-ink-200" />
      <VariableMenu doc={doc} onPick={(name) => editor.chain().focus().insertContent({ type: "variable", attrs: { name } }).run()} />
    </div>
  );
}

const ALIGN_LABEL = { left: "Alinhar à esquerda", center: "Centralizar", right: "Alinhar à direita", justify: "Justificar" } as const;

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
