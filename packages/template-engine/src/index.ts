// @certificados/template-engine
// Layout engine for certificate templates (docs/templates/design.md §5.1).
// Pure TypeScript, no DOM and no pdf-lib: it runs in the API (to draw the
// PDF) and in the browser (template editor), and both draw the same draw
// list — so line breaks never differ between screen and PDF.
//
//   parseDocument(json)            → validated document (zod, §7)
//   resolveVariables(doc, input)   → printed values + problems (§9)
//   layoutDocument(doc, options)   → per page draw operations + warnings

export * from './schema';
export * from './variables';
export * from './fonts';
export * from './geometry';
export * from './drawList';
export { layoutText, firstBaselineOffset, lineBox, type TextBoxOptions, type TextContext, type TextIssue, type TextLayout } from './text';
export { layoutTable, type TableLayout } from './table';
export * from './editing';
export {
  layoutDocument,
  assetsUsed,
  fitTextFrame,
  fitTextBoxes,
  groupFrame,
  layoutTextElement,
  wrapContent,
  type AssetInfo,
  type LayoutOptions,
} from './layout';
export { cleanName, courseKey, formatPersonName, nameKey } from './names';
