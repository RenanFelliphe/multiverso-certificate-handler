"use client";

// Editing a text in place (docs/templates/design.md §5.1, T6): TipTap laid
// over the box, with the same fonts (FontFace from the same files). While
// typing the browser lays the text out, so a line may break a little
// differently; leaving the edit (Esc or a click outside) goes back to the
// engine's drawing. Every change is committed (one undo step per burst of
// typing) so nothing is lost if the page closes.
//
// Formatting: the format bar (FormatBar.tsx) formats the selected stretch;
// the properties panel does the same through `textEditing` in the store
// (with nothing selected, the panel works on the whole text). A change
// that comes from outside (the panel, undo) replaces the editor's content,
// so a stale copy never overwrites it and the bar and the panel agree.

import { useEffect, useRef } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import type { Matrix, TemplateDocument, TextBoxOptions, TextContent, TextStyle } from "@certificados/template-engine";
import { readTextClipboard, rebaseContent, selectionContent } from "./clipboard";
import { EditorFormatBar, barPosition } from "./FormatBar";
import { cssFamily, resources } from "./resources";
import { TEXT_EXTENSIONS, fromTipTap, toTipTap } from "./richText";
import type { EditorStore, TextEditing } from "./store";

export function TextEditor({
  store,
  elementId,
  content,
  matrix,
  width,
  height,
  zoom,
  doc,
  templateColors,
  boxOptions = { box: "fixed", wrap: "word", breakLongWords: true },
  scale = 1,
  onChange,
  onDone,
}: {
  store: EditorStore;
  /** Element (or table) being edited. */
  elementId: string;
  content: TextContent;
  /** Box → page (points). */
  matrix: Matrix;
  width: number;
  height: number;
  zoom: number;
  doc: TemplateDocument;
  templateColors: string[];
  /** How the engine breaks this text's lines; the browser follows it while typing. Default: a table cell. */
  boxOptions?: TextBoxOptions;
  /** Variable size: the engine's scale of the text in its box; the editor shows the same. */
  scale?: number;
  /** `pasted`: the change came from pasting (the box may limit its width). */
  onChange: (content: TextContent, pasted?: boolean) => void;
  onDone: () => void;
}) {
  // the content the conversions are relative to (base style), and what the
  // editor knows it has: anything else arriving is an outside change
  const baseRef = useRef(content);
  const knownRef = useRef(contentKey(content));
  const changeRef = useRef(onChange);
  const pastedRef = useRef(false);
  const doneRef = useRef(onDone);
  const editorRef = useRef<Editor | null>(null);
  useEffect(() => {
    changeRef.current = onChange;
    doneRef.current = onDone;
  });

  const editor = useEditor({
    immediatelyRender: false,
    extensions: TEXT_EXTENSIONS,
    content: toTipTap(content),
    autofocus: "end",
    editorProps: {
      attributes: { class: "tpl-text-editor outline-none", spellcheck: "false" },
      handlePaste: (_view, event) => {
        pastedRef.current = true;
        // a stretch copied from a text of this editor keeps the look it had
        const copied = readTextClipboard(event.clipboardData);
        if (!copied) return false; // TipTap pastes it; onUpdate reports it as pasted
        const json = toTipTap(rebaseContent(copied, baseRef.current.style)).content ?? [];
        // one paragraph goes into the current one; more split it
        const insert = json.length === 1 ? (json[0].content ?? []) : json;
        if (!editorRef.current) return false;
        editorRef.current.commands.insertContent(insert);
        return true;
      },
      handleKeyDown: (_view, event) => {
        if (event.key === "Escape") {
          doneRef.current();
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: e }) => {
      const next = fromTipTap(e.getJSON(), baseRef.current);
      knownRef.current = contentKey(next);
      const pasted = pastedRef.current;
      pastedRef.current = false;
      changeRef.current(next, pasted);
    },
  });
  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // an outside change (panel, undo): the editor takes the new content
  useEffect(() => {
    if (!editor) return;
    const key = contentKey(content);
    if (key === knownRef.current) return;
    knownRef.current = key;
    baseRef.current = content;
    const { from, to } = editor.state.selection;
    editor.commands.setContent(toTipTap(content), { emitUpdate: false });
    const max = editor.state.doc.content.size;
    editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
    publish(store, elementId, editor, baseRef.current.style, () => baseRef.current);
  }, [content, editor, store, elementId]);

  // the selection, for the properties panel
  useEffect(() => {
    if (!editor) return;
    const update = () => publish(store, elementId, editor, baseRef.current.style, () => baseRef.current);
    update();
    editor.on("transaction", update);
    return () => {
      editor.off("transaction", update);
      if (store.getState().textEditing?.elementId === elementId) store.set({ textEditing: null });
    };
  }, [editor, store, elementId]);

  useEffect(() => {
    void resources.ensureFamily(content.style.fontFamily);
  }, [content.style.fontFamily]);

  const [a, b, c, d, e, f] = matrix;
  const auto = boxOptions.box === "auto";
  // the same line breaks as the engine: none (variable box), by word, or by character
  const wrapStyle = auto
    ? { whiteSpace: "pre" as const }
    : boxOptions.wrap === "char"
      ? { whiteSpace: "pre-wrap" as const, wordBreak: "break-all" as const, overflowWrap: "anywhere" as const }
      : { whiteSpace: "pre-wrap" as const, overflowWrap: boxOptions.breakLongWords ? ("anywhere" as const) : ("normal" as const) };
  const justify = { top: "flex-start", middle: "center", bottom: "flex-end" }[content.verticalAlign];

  return (
    <>
      <div
        className="absolute top-0 left-0 z-20"
        style={{
          transformOrigin: "0 0",
          // variable size: laid out at 1/scale of the box, then scaled, as the engine does
          transform: `scale(${zoom}) matrix(${a},${b},${c},${d},${e},${f}) scale(${scale})`,
          // a variable box grows with the text (the frame follows on each change)
          ...(auto ? { width: "max-content", minWidth: width } : { width: width / scale }),
          minHeight: height / scale,
        }}
        onPointerDown={(ev) => ev.stopPropagation()}
      >
        <div
          className="flex h-full flex-col bg-white/70 outline outline-1 outline-brand-500"
          style={{
            minHeight: height / scale,
            justifyContent: justify,
            fontFamily: `"${cssFamily(content.style.fontFamily)}"`,
            fontSize: `${content.style.fontSize}px`,
            color: content.style.color,
            fontKerning: "none",
            ...wrapStyle,
          }}
        >
          <EditorContent editor={editor} />
        </div>
      </div>
      {editor && (
        <EditorFormatBar
          editor={editor}
          base={content}
          doc={doc}
          templateColors={templateColors}
          applyToSelection={(patch) => applyToSelection(editor, baseRef.current.style, patch)}
          {...barPosition(matrix, width, height, zoom)}
        />
      )}
    </>
  );
}

/** Compared by value: a table cell without content gets a new default object on every render. */
const contentKey = (c: TextContent) => JSON.stringify([c.style, c.verticalAlign, c.paragraphs]);

/** The selection's effective style and the commands, for the panel. */
function publish(store: EditorStore, elementId: string, editor: Editor, base: TextStyle, baseContent: () => TextContent) {
  const marks = (editor.getAttributes("tplStyle") ?? {}) as { fontFamily?: string | null; fontSize?: number | null; color?: string | null };
  const style: TextStyle = {
    fontFamily: marks.fontFamily || base.fontFamily,
    fontSize: Number(marks.fontSize) || base.fontSize,
    color: marks.color || base.color,
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
    underline: editor.isActive("underline"),
    strike: editor.isActive("strike"),
  };
  const textEditing: TextEditing = {
    elementId,
    empty: editor.state.selection.empty,
    style,
    apply: (patch) => applyToSelection(editor, base, patch),
    copy: () => selectionContent(editor, baseContent()),
  };
  store.set({ textEditing });
}

const TOGGLES = ["bold", "italic", "underline", "strike"] as const;

/** A style on the selected stretch: marks for the toggles, `tplStyle` for font, size and color (null = the base's). */
function applyToSelection(editor: Editor, base: TextStyle, patch: Partial<TextStyle>) {
  let chain = editor.chain();
  for (const name of TOGGLES) {
    if (patch[name] === undefined) continue;
    chain = patch[name] ? chain.setMark(name) : chain.unsetMark(name);
  }
  if (patch.fontFamily !== undefined || patch.fontSize !== undefined || patch.color !== undefined) {
    const current = editor.getAttributes("tplStyle");
    const next = { fontFamily: null, fontSize: null, color: null, ...current, ...patch } as Record<string, unknown>;
    if (next.fontFamily === base.fontFamily) next.fontFamily = null;
    if (Number(next.fontSize) === base.fontSize) next.fontSize = null;
    if (next.color === base.color) next.color = null;
    const attrs = { fontFamily: next.fontFamily ?? null, fontSize: next.fontSize ?? null, color: next.color ?? null };
    chain = !attrs.fontFamily && !attrs.fontSize && !attrs.color ? chain.unsetMark("tplStyle") : chain.setMark("tplStyle", attrs);
  }
  chain.run();
}
