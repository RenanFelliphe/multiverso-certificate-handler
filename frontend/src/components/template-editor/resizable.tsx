"use client";

// Resizable areas of the editor (the side columns, and the split between
// layers and variables): a thin handle on the inner edge, dragged between
// a minimum and a maximum size. The width is kept
// per column in localStorage (the editor only mounts in the browser, after
// the template loads, so reading it at start doesn't break hydration).
// Double-click on the handle restores the default width.

import { useState, type PointerEvent as ReactPointerEvent } from "react";

export interface ColumnSize {
  key: string;
  min: number;
  max: number;
  initial: number;
}

const clamp = (size: ColumnSize, w: number) => Math.round(Math.min(size.max, Math.max(size.min, w)));

function read(size: ColumnSize): number {
  try {
    const saved = Number(localStorage.getItem(size.key));
    return Number.isFinite(saved) && saved > 0 ? clamp(size, saved) : size.initial;
  } catch {
    return size.initial;
  }
}

function save(size: ColumnSize, width: number) {
  try {
    localStorage.setItem(size.key, String(width));
  } catch {
    // private mode or full storage: the width just isn't remembered
  }
}

export function useColumnWidth(size: ColumnSize) {
  const [width, setWidth] = useState(() => read(size));
  const set = (w: number) => {
    const next = clamp(size, w);
    setWidth(next);
    save(size, next);
  };
  return [width, set] as const;
}

/**
 * The drag handle. `side` is the edge of the area it sits on: "right" for
 * the left column (dragging right widens it), "left" for the right column,
 * "top" for a section under another one (dragging up makes it taller).
 */
export function ResizeHandle({
  side,
  width,
  size,
  onResize,
  label,
}: {
  side: "left" | "right" | "top";
  width: number;
  size: ColumnSize;
  onResize: (width: number) => void;
  label: string;
}) {
  const [dragging, setDragging] = useState(false);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const vertical = side === "top";
    const start = vertical ? e.clientY : e.clientX;
    const startWidth = width;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    setDragging(true);
    const move = (ev: PointerEvent) => {
      const delta = (vertical ? ev.clientY : ev.clientX) - start;
      onResize(startWidth + (side === "right" ? delta : -delta));
    };
    const up = () => {
      setDragging(false);
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
    document.body.style.cursor = vertical ? "row-resize" : "col-resize";
    document.body.style.userSelect = "none";
  };

  return (
    <div
      role="separator"
      aria-orientation={side === "top" ? "horizontal" : "vertical"}
      aria-label={label}
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      aria-valuenow={width}
      tabIndex={0}
      title="Arraste para redimensionar (duplo clique volta ao padrão)"
      onPointerDown={onPointerDown}
      onDoubleClick={() => onResize(size.initial)}
      onKeyDown={(e) => {
        const keys = side === "top" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
        if (!keys.includes(e.key)) return;
        e.preventDefault();
        const grow = side === "top" ? e.key === "ArrowUp" : side === "right" ? e.key === "ArrowRight" : e.key === "ArrowLeft";
        onResize(width + (e.shiftKey ? 40 : 10) * (grow ? 1 : -1));
      }}
      className={`group absolute z-20 outline-none ${
        side === "top" ? "-top-1 right-0 left-0 h-2 cursor-row-resize" : `top-0 bottom-0 w-2 cursor-col-resize ${side === "right" ? "-right-1" : "-left-1"}`
      }`}
    >
      <span
        aria-hidden
        className={`absolute transition-colors ${side === "top" ? "top-1/2 right-0 left-0 h-0.5 -translate-y-1/2" : "top-0 bottom-0 left-1/2 w-0.5 -translate-x-1/2"} ${
          dragging ? "bg-brand-500" : "bg-transparent group-hover:bg-brand-300 group-focus-visible:bg-brand-400"
        }`}
      />
    </div>
  );
}
