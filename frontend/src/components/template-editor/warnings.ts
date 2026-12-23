// The warnings of the page being edited (docs/templates/design.md §15.1):
// the engine's (text that doesn't fit, missing font, …) and the editor's
// own (items under the digital signature, §6.3), in one list.
//
// Some can be ignored, for one element: the code goes into the element's
// `ignoredWarnings` (saved with the template, so everyone editing it stops
// seeing it) and the warning moves to the "Ignorados" section, where it can
// be restored. The ones that stop a certificate from being issued can't
// be ignored: they need fixing.

import { locate, pageDimensions, updateElements, type DocumentLayout, type TemplateDocument } from "@certificados/template-engine";
import { elementLabel } from "./panels";
import { SIGNATURE_WARNING, signatureConflicts, signatureMessage } from "./signature";
import type { EditorStore } from "./store";

/** Codes that only advise: ignoring them changes nothing in the certificates. */
const IGNORABLE = new Set([SIGNATURE_WARNING, "missing_font_variant"]);

export interface EditorWarning {
  key: string;
  /** Element it is about; null for the page itself (its background). */
  elementId: string | null;
  code: string;
  /** The element's name, as the layers list shows it. */
  name: string;
  message: string;
  /** "high": the item will come out wrong (or covered); "medium": it may. */
  severity: "high" | "medium";
  ignorable: boolean;
  ignored: boolean;
}

export function pageWarnings(doc: TemplateDocument, layout: DocumentLayout, pageIndex: number): EditorWarning[] {
  const page = doc.pages[pageIndex] ?? doc.pages[0];
  const { width, height } = pageDimensions(doc);
  const out: EditorWarning[] = [];
  const seen = new Set<string>();

  for (const w of layout.warnings) {
    if (w.pageIndex !== pageIndex) continue;
    const key = `${w.elementId}:${w.code}:${w.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const el = locate(page.elements, w.elementId)?.element ?? null;
    const ignorable = Boolean(el) && IGNORABLE.has(w.code);
    out.push({
      key,
      elementId: el ? el.id : null,
      code: w.code,
      name: el ? elementLabel(el) : w.elementName,
      message: w.message,
      severity: ignorable ? "medium" : "high",
      ignorable,
      ignored: ignorable && Boolean(el?.ignoredWarnings?.includes(w.code)),
    });
  }

  for (const c of signatureConflicts(page, width, height)) {
    out.push({
      key: `${c.element.id}:${SIGNATURE_WARNING}`,
      elementId: c.element.id,
      code: SIGNATURE_WARNING,
      name: elementLabel(c.element),
      message: signatureMessage(c),
      severity: c.onStamp ? "high" : "medium",
      ignorable: true,
      ignored: c.ignored,
    });
  }
  return out;
}

/** Ignores (or restores) one warning of one element. One undo step. */
export function setWarningIgnored(store: EditorStore, elementId: string, code: string, ignored: boolean) {
  store.commitPage((page) =>
    updateElements(page, [elementId], (el) => {
      const rest = (el.ignoredWarnings ?? []).filter((c) => c !== code);
      const next = ignored ? [...rest, code] : rest;
      // none left: the field goes away (the document stays as it was before any)
      const { ignoredWarnings: _old, ...plain } = el;
      void _old;
      return (next.length > 0 ? { ...plain, ignoredWarnings: next } : plain) as typeof el;
    })
  );
}
