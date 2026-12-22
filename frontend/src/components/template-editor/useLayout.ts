// The document laid out by the engine, with the values the editor shows:
// example data (the preview's), long names (to see what doesn't fit) or
// the variable tags themselves.

import { useEffect, useMemo, useSyncExternalStore } from "react";
import {
  assetsUsed,
  exampleSystemValues,
  fontsUsed,
  layoutDocument,
  longSystemValues,
  placedVariables,
  resolveVariables,
  usedVariables,
  type DocumentLayout,
  type TemplateDocument,
} from "@certificados/template-engine";
import { resources } from "./resources";
import type { ShowValues } from "./store";

export function useResourcesVersion(): number {
  return useSyncExternalStore(
    (fn) => resources.subscribe(fn),
    () => resources.version,
    () => 0
  );
}

/** Example spreadsheet row for column variables: the label (or "Exemplo de …"). */
export function sampleRow(doc: TemplateDocument): Record<string, string> {
  const row: Record<string, string> = {};
  const custom = new Map(doc.variables.map((v) => [v.name, v]));
  for (const name of usedVariables(doc)) {
    const v = custom.get(name);
    if (v?.source.kind === "column") row[v.source.column] = v.label || `Exemplo de ${v.name}`;
  }
  return row;
}

export function displayValues(doc: TemplateDocument, show: ShowValues): Record<string, string> {
  if (show === "tags") return Object.fromEntries([...placedVariables(doc)].map((name) => [name, `{${name}}`]));
  const system = show === "long" ? longSystemValues() : exampleSystemValues();
  const { values, problems } = resolveVariables(doc, { system, row: sampleRow(doc) });
  // a variable that can't be resolved shows as its tag
  for (const p of problems) values[p.variable] ??= `{${p.variable}}`;
  return values;
}

export function useLayout(doc: TemplateDocument, show: ShowValues): DocumentLayout {
  const version = useResourcesVersion();

  useEffect(() => {
    void resources.ensureFonts(fontsUsed(doc));
    resources.ensureAssets(assetsUsed(doc));
  }, [doc]);

  return useMemo(
    () => layoutDocument(doc, { fonts: resources.provider, values: displayValues(doc, show), assets: resources.assetInfo }),
    // `version` changes when a font or image arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, show, version]
  );
}
