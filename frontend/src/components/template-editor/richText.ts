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
import Bold from "@tiptap/extension-bold";
import Document from "@tiptap/extension-document";
import HardBreak from "@tiptap/extension-hard-break";
import Italic from "@tiptap/extension-italic";
import Paragraph from "@tiptap/extension-paragraph";
import Strike from "@tiptap/extension-strike";
import Text from "@tiptap/extension-text";
import Underline from "@tiptap/extension-underline";
import type { Paragraph as TemplateParagraph, Run, TextContent, TextStyle, TextStyleOverride } from "@certificados/template-engine";
import { cssFamily, resources } from "./resources";

export type ParagraphProps = Omit<TemplateParagraph, "runs">;

export const DEFAULT_PARAGRAPH: ParagraphProps = { align: "left", indentFirstLine: 0, indentLeft: 0, lineHeight: 1.2, spaceAfter: 0 };

/** Paragraph with the template's paragraph properties (kept when Enter splits it). */
export const TplParagraph = Paragraph.extend({
  addAttributes() {
    return {
      tpl: {
        default: null,
        keepOnSplit: true,
        // copied and pasted (between texts, other tabs): read back from data-tpl
        parseHTML: (el: HTMLElement) => {
          try {
            return el.dataset.tpl ? (JSON.parse(el.dataset.tpl) as ParagraphProps) : null;
          } catch {
            return null;
          }
        },
        renderHTML: (attrs: { tpl?: ParagraphProps | null }) => {
          const p = { ...DEFAULT_PARAGRAPH, ...(attrs.tpl ?? {}) };
          return {
            ...(attrs.tpl ? { "data-tpl": JSON.stringify(attrs.tpl) } : {}),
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
//
// Copied, it carries its values in data-* attributes, read back when pasted
// in another text. Text pasted from elsewhere (a page, Word) keeps what the
// template can have: a registered font, the size and the color; a font the
// system doesn't have is left out (the text takes the base font).
export const TplStyle = Mark.create({
  name: "tplStyle",
  addAttributes() {
    return {
      fontFamily: { default: null, parseHTML: (el: HTMLElement) => el.dataset.fontFamily || externalFamily(el.style.fontFamily) },
      fontSize: { default: null, parseHTML: (el: HTMLElement) => (el.dataset.fontSize ? Number(el.dataset.fontSize) : externalSize(el.style.fontSize)) },
      color: { default: null, parseHTML: (el: HTMLElement) => el.dataset.color || externalColor(el.style.color) },
    };
  },
  parseHTML() {
    return [
      { tag: "span[data-tpl-style]" },
      {
        tag: "span[style]",
        // from elsewhere: only when it brings something the template can keep
        getAttrs: (el) => {
          const s = (el as HTMLElement).style;
          return externalFamily(s.fontFamily) || externalSize(s.fontSize) || externalColor(s.color) ? null : false;
        },
      },
    ];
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
    const data = {
      ...(fontFamily ? { "data-font-family": String(fontFamily) } : {}),
      ...(fontSize ? { "data-font-size": String(fontSize) } : {}),
      ...(color ? { "data-color": String(color) } : {}),
    };
    return ["span", mergeAttributes(rest, { "data-tpl-style": "", ...data, style }), 0];
  },
});

/** A CSS font-family list → the first registered family (canonical name), or null. */
export function externalFamily(css: string): string | null {
  if (!css) return null;
  for (const raw of css.split(",")) {
    const name = raw.trim().replace(/^["']|["']$/g, "").replace(/^tpl /, "");
    const known = name && resources.familyOf(name);
    if (known) return known.family;
  }
  return null;
}

/** A CSS size in pt or px → points (the template's unit), or null (em, %, keywords). */
export function externalSize(css: string): number | null {
  const m = /^([\d.]+)(pt|px)$/.exec(css.trim());
  if (!m) return null;
  const pt = m[2] === "pt" ? Number(m[1]) : Number(m[1]) * 0.75;
  const rounded = Math.round(pt * 2) / 2;
  return rounded >= 1 && rounded <= 400 ? rounded : null;
}

/** A CSS color (the browser gives rgb()/rgba()) → #rrggbb, or null (transparent, unknown). */
export function externalColor(css: string): string | null {
  if (!css) return null;
  if (/^#[0-9a-f]{6}$/i.test(css)) return css.toLowerCase();
  const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(css.trim());
  if (!m) return null;
  if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
  return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
}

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

/** The text editor's schema (also reads pasted HTML: clipboard.ts). */
export const TEXT_EXTENSIONS = [Document, TplParagraph, Text, Bold, Italic, Underline, Strike, HardBreak, TplStyle, VariableNode];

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
