"use client";

// History / timeline list (certificate page, student page).

import Link from "next/link";
import { EmptyState } from "@/components/ui";
import { formatDateTime } from "@/lib/batches";
import type { HistoryEvent } from "@/lib/certificates";

const HREF: Record<NonNullable<HistoryEvent["link"]>["kind"], (id: string) => string> = {
  batch: (id) => `/lotes/${id}`,
  certificate: (id) => `/certificados/${id}`,
  import: (id) => `/certificados?import=${id}`,
  student: (id) => `/alunos/${id}`,
};

export function Timeline({ events, showCourse = false }: { events: HistoryEvent[]; showCourse?: boolean }) {
  if (events.length === 0) return <EmptyState title="Nada registrado ainda." />;
  return (
    <ol className="relative space-y-3 border-l border-ink-200 pl-5 text-sm">
      {events.map((e, i) => {
        const course = showCourse && typeof e.details.course === "string" ? e.details.course : null;
        const reason = typeof e.details.reason === "string" ? e.details.reason : null;
        return (
          <li key={`${e.at}-${e.action}-${i}`} className="relative">
            <span aria-hidden className="absolute top-1.5 -left-[25px] h-2.5 w-2.5 rounded-full border-2 border-white bg-brand-400" />
            <p className="text-ink-900">
              {e.link ? (
                <Link href={HREF[e.link.kind](e.link.id)} className="font-semibold hover:text-brand-700 hover:underline">
                  {e.label}
                </Link>
              ) : (
                <span className="font-semibold">{e.label}</span>
              )}
              {course && <span className="text-ink-500"> · {course}</span>}
            </p>
            <p className="text-xs text-ink-400">
              {formatDateTime(e.at)}
              {e.by && ` · por ${e.by}`}
              {reason && ` · ${reason}`}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
