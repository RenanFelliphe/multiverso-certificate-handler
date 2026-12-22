"use client";

// Downloading the signed certificates of a course or an edition as one ZIP
// (plan C8): a job in parts, recorded in the tools' history. One runner
// per screen — the buttons of each edition and of the course share it.

import { useState } from "react";
import { useJobRunner } from "@/lib/jobs";
import { startBulkDownload, type BulkDownloadResponse } from "@/lib/tools";
import { JobStatus } from "./JobStatus";
import { Alert, DownloadButton, FailureList } from "./ui";

export interface BulkScope {
  course?: string;
  edition?: string;
  /** What the user sees: "Curso X" or "Edição Y". */
  label: string;
}

export function useBulkDownload() {
  const runner = useJobRunner("bulk");
  const [scope, setScope] = useState<BulkScope | null>(null);
  const [result, setResult] = useState<BulkDownloadResponse | null>(null);

  const start = async (next: BulkScope) => {
    setScope(next);
    setResult(null);
    try {
      const done = await runner.run(() => startBulkDownload({ course: next.course, edition: next.edition }));
      setResult(done.result as unknown as BulkDownloadResponse);
    } catch {
      // shown by <JobStatus>
    }
  };

  const panel = (
    <div className="space-y-3">
      {scope && runner.busy && <p className="text-sm text-ink-600">Juntando os assinados de {scope.label}…</p>}
      <JobStatus<BulkDownloadResponse> runner={runner} onDone={setResult} />
      {result && (
        <>
          {result.download ? (
            <Alert kind="success">
              <p className="mb-3 font-medium">
                {result.successes.length} certificado{result.successes.length === 1 ? "" : "s"} assinado
                {result.successes.length === 1 ? "" : "s"}
                {scope ? ` de ${scope.label}` : ""}, em pastas por curso e edição.
              </p>
              <DownloadButton download={result.download} />
            </Alert>
          ) : (
            <Alert kind="error">Nenhum certificado assinado pôde ser baixado.</Alert>
          )}
          <FailureList
            title="Não incluídos"
            items={result.failures.map((f, i) => ({ key: String(i), label: `${f.name} (${f.course})`, reason: f.reason }))}
          />
        </>
      )}
    </div>
  );

  return { start, busy: runner.busy, panel };
}
