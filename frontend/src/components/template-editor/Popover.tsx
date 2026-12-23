"use client";

// The editor's floating panels (color picker, variable menu, the paragraph
// popovers of the properties panel, the logo menus): drawn in a portal on
// <body> with a fixed position, so no scrolling column, clipped canvas,
// transformed or blurred ancestor traps or cuts them.
//
// Placed under the button that opened it (or above it, when there is more
// room there), lined up with its start or end edge, and kept inside the
// window; taller than the room, it scrolls. Opened from inside an area
// marked `data-popover-side="left" | "right"` (the Editor column), it opens
// beside that area instead, on that side (the other one if it doesn't fit),
// level with the button: the area's fields stay in view. It follows the button when
// something scrolls or changes size, and closes when the button scrolls out
// of sight, on a click outside or on Escape (which goes no further: a modal
// underneath, or the text being edited, stays).
//
// React events of the content still bubble through the opener (portals keep
// the React tree), so e.g. the format bar keeps the text selection.

import { useEffect, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/** Distance from the window edges (px). */
const MARGIN = 8;
/** Distance from the button (px). */
const GAP = 4;
/** Distance from the side of the area it opens beside (px). */
const SIDE_GAP = 8;

/** Beside the area the anchor sits in (data-popover-side), or null when there is none or no room on either side. */
function besideArea(anchor: HTMLElement, w: number, vw: number): number | null {
  const area = anchor.closest<HTMLElement>("[data-popover-side]");
  if (!area) return null;
  const s = area.getBoundingClientRect();
  const onLeft = s.left - SIDE_GAP - w >= MARGIN ? s.left - SIDE_GAP - w : null;
  const onRight = s.right + SIDE_GAP + w <= vw - MARGIN ? s.right + SIDE_GAP : null;
  return area.dataset.popoverSide === "right" ? (onRight ?? onLeft) : (onLeft ?? onRight);
}

/** Whether some of `el` shows: inside the window and every ancestor that clips it. */
function inSight(el: Element): boolean {
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return false;
  let top = 0;
  let left = 0;
  let bottom = window.innerHeight;
  let right = window.innerWidth;
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const s = getComputedStyle(p);
    if (s.overflowX === "visible" && s.overflowY === "visible") continue;
    const c = p.getBoundingClientRect();
    top = Math.max(top, c.top);
    left = Math.max(left, c.left);
    bottom = Math.min(bottom, c.bottom);
    right = Math.min(right, c.right);
  }
  return r.bottom > top && r.top < bottom && r.right > left && r.left < right;
}

export function Popover({
  anchor,
  onClose,
  align = "start",
  label,
  role = "dialog",
  className = "",
  onClick,
  children,
}: {
  /** The button it opens from: it is placed by it, and a press on it doesn't count as outside (its own click toggles). */
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** Lines up with the anchor's left edge ("start") or right edge ("end"). */
  align?: "start" | "end";
  label: string;
  role?: "dialog" | "menu";
  /** Look and width (e.g. "w-60 p-3"). */
  className?: string;
  onClick?: (e: ReactMouseEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  // placed before the first paint, and again on every change around it
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;

    /** A typed value in a field of the panel is kept (its blur commits it). */
    const dismiss = () => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && el.contains(active)) active.blur();
      closeRef.current();
    };

    const place = () => {
      const a = anchor.current;
      if (!a || !a.isConnected || !inSight(a)) return dismiss();
      const r = a.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = document.documentElement.clientHeight;
      el.style.maxHeight = "";
      const w = el.offsetWidth;
      const h = el.offsetHeight;

      // beside the Editor column: level with the button, moved up just enough to fit
      const side = besideArea(a, w, vw);
      if (side !== null) {
        const room = vh - 2 * MARGIN;
        const height = Math.min(h, room);
        el.style.top = `${Math.max(MARGIN, Math.min(r.top, vh - MARGIN - height))}px`;
        el.style.left = `${side}px`;
        el.style.maxHeight = h > room ? `${room}px` : "";
        el.style.opacity = "1";
        return;
      }

      const below = vh - r.bottom - GAP - MARGIN;
      const above = r.top - GAP - MARGIN;
      const down = h <= below || below >= above;
      const room = Math.max(80, down ? below : above);
      const height = Math.min(h, room);
      const top = down ? r.bottom + GAP : r.top - GAP - height;
      const left = Math.max(MARGIN, Math.min(align === "end" ? r.right - w : r.left, vw - w - MARGIN));
      el.style.top = `${Math.max(MARGIN, top)}px`;
      el.style.left = `${left}px`;
      el.style.maxHeight = h > room ? `${room}px` : "";
      el.style.opacity = "1";
    };
    place();

    // after the other listeners (the format bar moves with the canvas first)
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !el.contains(e.target)) schedule();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (el.contains(target) || anchor.current?.contains(target)) return;
      dismiss();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      const wasInside = el.contains(document.activeElement);
      dismiss();
      // back to the button only if the keyboard was in the panel (not from the text being edited)
      if (wasInside) anchor.current?.focus({ preventScroll: true });
    };
    const resized = new ResizeObserver(schedule);
    resized.observe(el);
    if (anchor.current) resized.observe(anchor.current);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", schedule);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [anchor, align]);

  return createPortal(
    <div
      ref={panel}
      role={role}
      aria-label={label}
      onClick={onClick}
      // opacity, not visibility: a field inside can take the focus on mount
      style={{ top: 0, left: 0, opacity: 0 }}
      className={`fixed z-[80] overflow-y-auto overscroll-contain rounded-xl border border-ink-200 bg-white shadow-xl ${className}`}
    >
      {children}
    </div>,
    document.body
  );
}
