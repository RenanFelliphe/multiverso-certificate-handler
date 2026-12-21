"use client";

import { useEffect } from "react";

export function PdfPreviewModal({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Prévia: ${title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-ink-200 px-5 py-3">
          <p className="truncate text-sm text-ink-500"><span className="mr-2 text-[11px] font-semibold tracking-wider text-brand-600 uppercase">Prévia</span><span className="font-semibold text-ink-900">{title}</span></p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-3 py-1.5 text-sm font-medium text-ink-600 hover:bg-ink-100"
            aria-label="Fechar prévia"
          >
            Fechar ✕
          </button>
        </div>
        <iframe src={`${url}#view=Fit`} title={`Prévia: ${title}`} className="flex-1" />
      </div>
    </div>
  );
}
