"use client";

// Resizable areas of the editor (the side columns, the split between
// layers and variables, the pages strip): a thin handle on the inner edge,
// dragged between a minimum and a maximum size. The size is kept per area
// in localStorage (the editor only mounts in the browser, after the
// template loads, so reading it at start doesn't break hydration).
// Double-click on the handle restores the default size.
//
// Dragged well past its minimum (COLLAPSE_SLACK), an area hides; it comes
// back from the Exibir menu, at the size it had before.

import { useState, type PointerEvent as ReactPointerEvent } from "react";
import type { EditorStore, PanelKey, Panels } from "./store";

/** How far past the minimum (px) an area must be dragged to hide. */
export const COLLAPSE_SLACK = 48;

const PANELS_KEY = "editor.panels";

/** The panels as left last time (all shown by default). */
export function readPanels(): Panels {
  const all: Panels = { properties: true, layers: true, variables: true, pages: true };
  try {
    const saved = JSON.parse(localStorage.getItem(PANELS_KEY) ?? "{}") as Partial<Panels>;
    for (const key of Object.keys(all) as PanelKey[]) if (typeof saved[key] === "boolean") all[key] = saved[key];
  } catch {
    // nothing saved, or unreadable: all shown
  }
  return all;
}

/** Shows or hides panels, and remembers it. */
export function setPanels(store: EditorStore, patch: Partial<Panels>) {
  const panels = { ...store.getState().panels, ...patch };
  store.set({ panels });
  try {
    localStorage.setItem(PANELS_KEY, JSON.stringify(panels));
  } catch {
    // not remembered
  }
}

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
 * The drag handle. `onResize` gets the size asked for, not clamped: below
 * the minimum the caller decides whether the area hides. `side` is the edge of the area it sits on: "right" for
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
    setDragging(true);
    const move = (ev: PointerEvent) => {
      const delta = (vertical ? ev.clientY : ev.clientX) - start;
      onResize(startWidth + (side === "right" ? delta : -delta));
    };
    const up = () => {
      setDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      document.body.style.removeProperty("cursor");
      document.body.style.removeProperty("user-select");
    };
    // on the window, not the handle: the handle goes away if its area hides mid-drag
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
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
