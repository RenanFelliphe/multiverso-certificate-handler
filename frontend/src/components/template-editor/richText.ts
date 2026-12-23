// Text content of the template ↔ TipTap document, for editing in place
// (docs/templates/design.md §5.2, T6).
//
// In TipTap a mark means the *effective* style (bold mark = the text is
// bold); in the template a run only stores what differs from the
// element's base style. Converting back keeps only the differences, so
// changing the base style later still reaches every run that didn't
// override it.
//
// Variables are inline atom nodes ("etiquetas"); they carry marks like
// text, so {nome} can be bold in the middle of a sentence. Line breaks
// (Shift+Enter) are "\n" inside a text run, as the engine reads them.

import { Mark, Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import Paragraph from "@tiptap/extension-paragraph";
import type { Paragraph as TemplateParagraph, Run, TextContent, TextStyle, TextStyleOverride } from "@certificados/template-engine";
import { cssFamily } from "./resources";

export type ParagraphProps = Omit<TemplateParagraph, "runs">;

export const DEFAULT_PARAGRAPH: ParagraphProps = { align: "left", indentFirstLine: 0, indentLeft: 0, lineHeight: 1.2, spaceAfter: 0 };

/** Paragraph with the template's paragraph properties (kept when Enter splits it). */
export const TplParagraph = Paragraph.extend({
  addAttributes() {
    return {
      tpl: {
        default: null,
        keepOnSplit: true,
        renderHTML: (attrs: { tpl?: ParagraphProps | null }) => {
          const p = { ...DEFAULT_PARAGRAPH, ...(attrs.tpl ?? {}) };
          return {
            style: [
              `text-align:${p.align}`,
              `text-indent:${p.indentFirstLine}px`,
              `padding-left:${p.indentLeft}px`,
              `line-height:${p.lineHeight}`,
              `margin:0 0 ${p.spaceAfter}px 0`,
              `letter-spacing:${p.letterSpacing ?? 0}px`,
              `word-spacing:${p.wordSpacing ?? 0}px`,
            ].join(";"),
          };
        },
      },
    };
  },
});

/** Font family, size and color of a stretch of text (null = the base style's). */
export const TplStyle = Mark.create({
  name: "tplStyle",
  addAttributes() {
    return { fontFamily: { default: null }, fontSize: { default: null }, color: { default: null } };
  },
  parseHTML() {
    return [{ tag: "span[data-tpl-style]" }];
  },
  renderHTML({ HTMLAttributes }) {
    const { fontFamily, fontSize, color, ...rest } = HTMLAttributes as Record<string, string | number | null>;
    const style = [
      fontFamily ? `font-family:"${cssFamily(String(fontFamily))}"` : "",
      fontSize ? `font-size:${fontSize}px` : "",
      color ? `color:${color}` : "",
    ]
      .filter(Boolean)
      .join(";");
    return ["span", mergeAttributes(rest, { "data-tpl-style": "", style }), 0];
  },
});

/** A variable tag: atom inline node with the variable name. */
export const VariableNode = Node.create({
  name: "variable",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { name: { default: "" } };
  },
  parseHTML() {
    return [{ tag: "span[data-variable]", getAttrs: (el) => ({ name: (el as HTMLElement).dataset.variable }) }];
  },
  renderHTML({ node }) {
    return ["span", { "data-variable": node.attrs.name, class: "tpl-variable", contenteditable: "false" }, `{${node.attrs.name}}`];
  },
  renderText({ node }) {
    return `{${node.attrs.name}}`;
  },
});

// ---------------------------------------------------------------------
// Conversion
// ---------------------------------------------------------------------

function marksOf(base: TextStyle, override: TextStyleOverride | undefined): JSONContent["marks"] {
  const s = { ...base, ...stripUndefined(override) };
  const marks: NonNullable<JSONContent["marks"]> = [];
  if (s.bold) marks.push({ type: "bold" });
  if (s.italic) marks.push({ type: "italic" });
  if (s.underline) marks.push({ type: "underline" });
  if (s.strike) marks.push({ type: "strike" });
  const attrs = {
    fontFamily: override?.fontFamily && override.fontFamily !== base.fontFamily ? override.fontFamily : null,
    fontSize: override?.fontSize && override.fontSize !== base.fontSize ? override.fontSize : null,
    color: override?.color && override.color !== base.color ? override.color : null,
  };
  if (attrs.fontFamily || attrs.fontSize || attrs.color) marks.push({ type: "tplStyle", attrs });
  return marks.length ? marks : undefined;
}

function stripUndefined<T extends object>(value: T | undefined): Partial<T> {
  if (!value) return {};
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function toTipTap(content: TextContent): JSONContent {
  return {
    type: "doc",
    content: content.paragraphs.map((p) => {
      const { runs, ...props } = p;
      const children: JSONContent[] = [];
      for (const run of runs) {
        const marks = marksOf(content.style, run.style);
        if ("variable" in run) {
          children.push({ type: "variable", attrs: { name: run.variable }, ...(marks ? { marks } : {}) });
          continue;
        }
        run.text.split("\n").forEach((piece, i) => {
          if (i > 0) children.push({ type: "hardBreak" });
          if (piece) children.push({ type: "text", text: piece, ...(marks ? { marks } : {}) });
        });
      }
      return { type: "paragraph", attrs: { tpl: props }, ...(children.length ? { content: children } : {}) };
    }),
  };
}

function overrideOf(base: TextStyle, marks: JSONContent["marks"]): TextStyleOverride | undefined {
  const has = (type: string) => Boolean(marks?.some((m) => m.type === type));
  const style = marks?.find((m) => m.type === "tplStyle")?.attrs as { fontFamily?: string | null; fontSize?: number | null; color?: string | null } | undefined;
  const out: TextStyleOverride = {};
  if (has("bold") !== base.bold) out.bold = has("bold");
  if (has("italic") !== base.italic) out.italic = has("italic");
  if (has("underline") !== base.underline) out.underline = has("underline");
  if (has("strike") !== base.strike) out.strike = has("strike");
  if (style?.fontFamily && style.fontFamily !== base.fontFamily) out.fontFamily = style.fontFamily;
  if (style?.fontSize && Number(style.fontSize) !== base.fontSize) out.fontSize = Number(style.fontSize);
  if (style?.color && style.color !== base.color) out.color = String(style.color).toLowerCase();
  return Object.keys(out).length ? out : undefined;
}

const sameStyle = (a?: TextStyleOverride, b?: TextStyleOverride) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

export function fromTipTap(json: JSONContent, base: TextContent): TextContent {
  const paragraphs = (json.content ?? []).map((node): TemplateParagraph => {
    const props: ParagraphProps = { ...DEFAULT_PARAGRAPH, ...((node.attrs?.tpl as ParagraphProps | null) ?? base.paragraphs[0] ?? {}) };
    const { runs: _ignored, ...cleanProps } = props as ParagraphProps & { runs?: unknown };
    const runs: Run[] = [];
    let lastStyle: TextStyleOverride | undefined;
    const pushText = (text: string, style: TextStyleOverride | undefined) => {
      const prev = runs[runs.length - 1];
      if (prev && "text" in prev && sameStyle(prev.style, style)) {
        prev.text += text;
        return;
      }
      runs.push(style ? { text, style } : { text });
    };
    for (const child of node.content ?? []) {
      if (child.type === "text") {
        lastStyle = overrideOf(base.style, child.marks);
        pushText(child.text ?? "", lastStyle);
      } else if (child.type === "hardBreak") {
        pushText("\n", lastStyle);
      } else if (child.type === "variable") {
        lastStyle = overrideOf(base.style, child.marks);
        runs.push(lastStyle ? { variable: String(child.attrs?.name), style: lastStyle } : { variable: String(child.attrs?.name) });
      }
    }
    return { ...cleanProps, runs };
  });
  return { ...base, paragraphs: paragraphs.length ? paragraphs : [{ ...DEFAULT_PARAGRAPH, ...stripRuns(base.paragraphs[0]), runs: [] }] };
}

function stripRuns(p: TemplateParagraph | undefined): Partial<ParagraphProps> {
  if (!p) return {};
  const { runs: _runs, ...props } = p;
  return props;
}

/** Plain text of a content (layers panel names, table cells). */
export function plainText(content: TextContent): string {
  return content.paragraphs
    .map((p) => p.runs.map((r) => ("variable" in r ? `{${r.variable}}` : r.text)).join(""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

// ---------------------------------------------------------------------
// Whole-text changes (properties panel, format bar of a selected text)
// ---------------------------------------------------------------------

/**
 * A style applied to the whole text: the base style changes and the runs
 * lose their own value for what changed, so the change shows everywhere
 * (a stretch colored before would otherwise keep its color).
 */
export function applyWholeStyle<T extends TextContent>(content: T, patch: Partial<TextStyle>): T {
  const changed = (Object.keys(patch) as (keyof TextStyle)[]).filter((k) => patch[k] !== content.style[k]);
  if (changed.length === 0) return content;
  const paragraphs = content.paragraphs.map((p) => ({
    ...p,
    runs: p.runs.map((run) => {
      if (!run.style) return run;
      const style = { ...run.style };
      for (const k of changed) delete style[k];
      if (Object.keys(style).length) return { ...run, style };
      // nothing of its own left: the run follows the base style
      return Object.fromEntries(Object.entries(run).filter(([k]) => k !== "style")) as typeof run;
    }),
  }));
  return { ...content, style: { ...content.style, ...patch }, paragraphs };
}

/** Appends a variable at the end of the text (when it isn't being edited). */
export function appendVariable<T extends TextContent>(content: T, name: string): T {
  const paragraphs = [...content.paragraphs];
  const last = paragraphs[paragraphs.length - 1];
  const needsSpace = last.runs.length > 0 && !("text" in last.runs[last.runs.length - 1] && /\s$/.test((last.runs[last.runs.length - 1] as { text: string }).text));
  paragraphs[paragraphs.length - 1] = { ...last, runs: [...last.runs, ...(needsSpace ? [{ text: " " }] : []), { variable: name }] };
  return { ...content, paragraphs };
}


// ---------------------------------------------------------------------
// Quick case changes (properties panel, Texto)
// ---------------------------------------------------------------------

export type CaseMode = "lower" | "upper" | "words" | "sentence";

const LOCALE = "pt-BR";

/**
 * Changes the case of the typed text of every paragraph: all lower, all
 * upper, the first letter of every word upper ("words") or only the first
 * letter of each paragraph ("sentence"); the last two lower the rest.
 * Variables are values filled in later: they keep their own format (the
 * variable's "Formato" option), but count as a word, so the text after
 * {nome} doesn't start a new one.
 */
export function changeCase<T extends TextContent>(content: T, mode: CaseMode): T {
  const paragraphs = content.paragraphs.map((p) => {
    let wordStart = true; // the next letter starts a word
    let paragraphStart = true; // no letter (or variable) yet in the paragraph
    const runs = p.runs.map((run): Run => {
      if ("variable" in run) {
        wordStart = false;
        paragraphStart = false;
        return run;
      }
      if (mode === "lower") return { ...run, text: run.text.toLocaleLowerCase(LOCALE) };
      if (mode === "upper") return { ...run, text: run.text.toLocaleUpperCase(LOCALE) };
      let text = "";
      for (const ch of Array.from(run.text.toLocaleLowerCase(LOCALE))) {
        if (/\s/.test(ch)) {
          wordStart = true;
          text += ch;
          continue;
        }
        const isLetter = ch.toLocaleUpperCase(LOCALE) !== ch.toLocaleLowerCase(LOCALE);
        const upper = mode === "words" ? wordStart : paragraphStart;
        text += upper && isLetter ? ch.toLocaleUpperCase(LOCALE) : ch;
        // punctuation before the first letter ("(ana") doesn't use the capital
        if (isLetter || /\p{N}/u.test(ch)) {
          wordStart = false;
          paragraphStart = false;
        }
      }
      return { ...run, text };
    });
    return { ...p, runs };
  });
  return { ...content, paragraphs };
}
