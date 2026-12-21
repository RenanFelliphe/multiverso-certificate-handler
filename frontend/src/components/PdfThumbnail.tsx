"use client";

import { useEffect, useRef, useState } from "react";
import { renderThumbnail, type PdfDoc } from "@/lib/pdf";

/**
 * A page thumbnail drawn only when it scrolls near the screen, so PDFs
 * with hundreds of pages stay responsive.
 */
export function PdfThumbnail({ doc, page, width = 120 }: { doc: PdfDoc; page: number; width?: number }) {
  const holderRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"idle" | "done" | "error">("idle");

  useEffect(() => {
    const holder = holderRef.current;
    const canvas = canvasRef.current;
    if (!holder || !canvas) return;
    let cancelled = false;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        observer.disconnect();
        renderThumbnail(doc, page, canvas, width)
          .then(() => !cancelled && setState("done"))
          .catch(() => !cancelled && setState("error"));
      },
      { rootMargin: "400px" }
    );
    observer.observe(holder);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [doc, page, width]);

  return (
    <div
      ref={holderRef}
      className="relative flex items-center justify-center overflow-hidden rounded-md bg-white"
      style={{ width, minHeight: state === "done" ? undefined : Math.round(width * 0.7) }}
    >
      <canvas ref={canvasRef} className={state === "done" ? "block" : "hidden"} />
      {state === "idle" && <span className="absolute inset-0 animate-pulse bg-ink-100" />}
      {state === "error" && <span className="p-2 text-center text-[10px] text-ink-400">sem prévia</span>}
    </div>
  );
}
