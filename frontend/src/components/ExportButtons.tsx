"use client";

// "Exportar CSV / Excel" of a list, with the filters on screen (plan C8,
// docs/navegacao.md §5). The file comes straight from the API.

import { useState } from "react";
import { downloadExport, type ExportFormat, type ExportKind } from "@/lib/tools";
import { Spinner } from "./ui";

export function ExportButtons({
  kind,
  filters = {},
  label = "Exportar",
}: {
  kind: ExportKind;
  filters?: Record<string, string | number | undefined | null>;
  label?: string;
}) {
  const [busy, setBusy] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (format: ExportFormat) => {
    setBusy(format);
    setError(null);
    try {
      await downloadExport(kind, format, filters);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const button = (format: ExportFormat, text: string) => (
    <button
      type="button"
      onClick={() => void run(format)}
      disabled={busy !== null}
      className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-ink-50 disabled:opacity-50"
    >
      {busy === format && <Spinner />}
      {text}
    </button>
  );

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold text-ink-500">{label}:</span>
      {button("csv", "CSV")}
      {button("xlsx", "Excel")}
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}
