// Text through the clipboard (docs/templates/design.md §15):
//
//   - a stretch copied from a text being edited also goes as
//     TEXT_CLIPBOARD: its content with the base style it had, so it keeps
//     its look wherever it is pasted (another text, or the page);
//   - pasted on the page (no text being edited), text becomes a new text
//     element: from this editor exactly as copied; from elsewhere (a page,
//     Word) with what the template can have — a registered font, size,
//     color, bold/italic the font has —, the rest in the default style.
//     Nothing is invented: an unknown font gives the default font.

import { generateJSON, type Editor, type JSONContent } from "@tiptap/core";
import { variantOf, type Run, type TextContent, type TextStyle, type TextStyleOverride } from "@certificados/template-engine";
import { resources } from "./resources";
import { DEFAULT_PARAGRAPH, TEXT_EXTENSIONS, fromTipTap } from "./richText";

/** Clipboard type of a stretch copied from a text being edited (JSON TextContent). */
export const TEXT_CLIPBOARD = "application/x-certificados-text";

/** The selected stretch of a text being edited, with the content's base style; null when nothing is selected. */
export function selectionContent(editor: Editor, base: TextContent): TextContent | null {
  const { selection } = editor.state;
  if (selection.empty) return null;
  const nodes = selection.content().content.toJSON() as JSONContent[] | null;
  if (!nodes?.length) return null;
  // a variable tag selected alone comes as an inline node
  const blocks = nodes[0].type === "paragraph" ? nodes : [{ type: "paragraph", content: nodes }];
  return fromTipTap({ type: "doc", content: blocks }, base);
}

const STYLE_KEYS = ["fontFamily", "fontSize", "color", "bold", "italic", "underline", "strike"] as const;

/**
 * The content on the base style `style`: each run keeps its effective look
 * (passed through `fix`), stored as what differs from the new base.
 */
function restyle(content: TextContent, style: TextStyle, fix: (s: TextStyle) => TextStyle = (s) => s): TextContent {
  const paragraphs = content.paragraphs.map((p) => ({
    ...p,
    runs: p.runs.map((run): Run => {
      const effective = fix({ ...content.style, ...definedOnly(run.style) });
      const override: TextStyleOverride = {};
      for (const key of STYLE_KEYS) if (effective[key] !== style[key]) (override as Record<string, unknown>)[key] = effective[key];
      const { style: _old, ...rest } = run;
      return (Object.keys(override).length ? { ...rest, style: override } : rest) as Run;
    }),
  }));
  return { ...content, style, paragraphs };
}

/** The same text on another base style: each run keeps its effective look. */
export const rebaseContent = (content: TextContent, style: TextStyle) => restyle(content, style);

function definedOnly<T extends object>(value: T | undefined): Partial<T> {
  if (!value) return {};
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** Reads TEXT_CLIPBOARD; null when absent or not a text. */
export function readTextClipboard(data: DataTransfer | null): TextContent | null {
  const raw = data?.getData(TEXT_CLIPBOARD);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as TextContent;
    return parsed && parsed.style && Array.isArray(parsed.paragraphs) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * What the clipboard holds as a text, for a new element: this editor's
 * stretch as it was; HTML from elsewhere with the styles it can keep;
 * plain text in `style`. Null when there's no text.
 */
export function clipboardText(data: DataTransfer | null, style: TextStyle): TextContent | null {
  const own = readTextClipboard(data);
  if (own) return withAvailableVariants(own);
  const base: TextContent = { style, verticalAlign: "top", paragraphs: [{ ...DEFAULT_PARAGRAPH, runs: [] }] };
  const html = data?.getData("text/html");
  if (html) {
    const parsed = fromTipTap(generateJSON(html, TEXT_EXTENSIONS), base);
    if (hasText(parsed)) return withAvailableVariants(parsed);
  }
  const text = data?.getData("text/plain")?.replace(/\r\n?/g, "\n");
  if (!text?.trim()) return null;
  return {
    ...base,
    paragraphs: text
      .replace(/\n+$/, "")
      .split("\n")
      .map((line) => ({ ...DEFAULT_PARAGRAPH, runs: line ? [{ text: line }] : [] })),
  };
}

const hasText = (c: TextContent) => c.paragraphs.some((p) => p.runs.some((r) => ("variable" in r ? true : r.text.trim() !== "")));

/** Bold/italic only where the run's font has that variant (the PDF never fakes a style). */
function withAvailableVariants(content: TextContent): TextContent {
  const fits = (s: TextStyle) => {
    const family = resources.familyOf(s.fontFamily);
    return !family || Boolean(family.variants[variantOf(s.bold, s.italic)]);
  };
  const plain = (s: TextStyle): TextStyle => {
    if (fits(s)) return s;
    if (fits({ ...s, italic: false })) return { ...s, italic: false };
    if (fits({ ...s, bold: false })) return { ...s, bold: false };
    return { ...s, bold: false, italic: false };
  };
  return restyle(content, plain(content.style), plain);
}
