"use client";

// Color picker (docs/templates/design.md §15): color area + hue + opacity,
// HEX field, recent colors (this browser) and the colors already used in
// the template. Used for text, fill and stroke. The eyedropper copies the
// color of any pixel on screen (an element on the page, an image, a logo):
// it uses the browser EyeDropper API (Chrome, Edge, Opera), and is hidden
// where the browser has none.
//
// The panel is a Popover (Popover.tsx): it opens over everything, by its
// button and inside the window, never cut by the column or the canvas.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Popover } from "./Popover";

const RECENT_KEY = "templates:recentColors";

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const rgbToHex = (r: number, g: number, b: number) =>
  "#" + [r, g, b].map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, "0")).join("");

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

function hsvToHex(h: number, s: number, v: number): string {
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
}

function readRecent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((c) => typeof c === "string" && /^#[0-9a-f]{6}$/.test(c)).slice(0, 10) : [];
  } catch {
    return [];
  }
}

function pushRecent(color: string) {
  try {
    const list = [color, ...readRecent().filter((c) => c !== color)].slice(0, 10);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    // private mode: no recents
  }
}

type EyeDropperCtor = new () => { open: (options?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }> };
const eyeDropper = () => (typeof window !== "undefined" ? (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper : undefined);

/** "#rrggbb" from what EyeDropper returns ("#rrggbb", or "rgb(r, g, b)" in some versions). */
function normalizeSampled(value: string): string | null {
  const v = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  const m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(v);
  return m ? rgbToHex(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

const checker = "repeating-conic-gradient(#dcdfda 0% 25%, #ffffff 0% 50%) 50% / 8px 8px";

export function ColorSwatch({ color, opacity = 1, className = "h-6 w-6" }: { color: string | null; opacity?: number; className?: string }) {
  return (
    <span className={`relative inline-block shrink-0 overflow-hidden rounded-md border border-ink-300 ${className}`} style={{ background: checker }}>
      {color ? (
        <span className="absolute inset-0" style={{ background: color, opacity }} />
      ) : (
        <span className="absolute inset-0 bg-white">
          <span className="absolute top-1/2 left-[-20%] h-px w-[140%] -rotate-45 bg-red-500" />
        </span>
      )}
    </span>
  );
}

export function ColorPicker({
  color,
  opacity,
  onChange,
  templateColors = [],
  label,
  allowNone = false,
  size = "h-[26px] w-full",
}: {
  color: string | null;
  /** Omitted = no opacity slider (text colors). */
  opacity?: number;
  onChange: (color: string | null, opacity: number) => void;
  templateColors?: string[];
  label: string;
  allowNone?: boolean;
  /** Height and width of the button: fills its cell in the panel by default. */
  size?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`${size} flex min-w-0 items-center gap-1.5 rounded-lg border bg-white px-1 transition-colors ${
          open ? "border-brand-500 ring-2 ring-brand-100" : "border-ink-200 hover:border-ink-300"
        }`}
      >
        <ColorSwatch color={color} opacity={opacity ?? 1} className="h-[18px] w-[18px]" />
        <span className="min-w-0 truncate font-mono text-[11px] text-ink-600">{color ?? "nenhuma"}</span>
      </button>
      {open && (
        <Popover anchor={trigger} label={label} onClose={() => setOpen(false)} className="w-60 p-3">
          <ColorPanel
            color={color ?? "#000000"}
            opacity={opacity}
            templateColors={templateColors}
            allowNone={allowNone}
            onChange={(c, o) => onChange(c, o)}
            onDone={() => setOpen(false)}
          />
        </Popover>
      )}
    </>
  );
}

function ColorPanel({
  color,
  opacity,
  templateColors,
  allowNone,
  onChange,
  onDone,
}: {
  color: string;
  opacity?: number;
  templateColors: string[];
  allowNone: boolean;
  onChange: (color: string | null, opacity: number) => void;
  onDone: () => void;
}) {
  const [hsv, setHsv] = useState(() => rgbToHsv(...hexToRgb(color)));
  const [hex, setHex] = useState(color);
  const [alpha, setAlpha] = useState(opacity ?? 1);
  const [recent] = useState(readRecent);
  const [canSample] = useState(() => Boolean(eyeDropper()));
  const [sampling, setSampling] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const hexRef = useRef(hex);
  const hueRef = useRef(hsv[0]);
  useEffect(() => {
    hexRef.current = hex;
    hueRef.current = hsv[0];
  });

  const emit = (nextHex: string, nextAlpha = alpha) => {
    setHex(nextHex);
    onChange(nextHex, nextAlpha);
  };

  const pick = (next: string) => {
    setHsv(rgbToHsv(...hexToRgb(next)));
    emit(next);
    pushRecent(next);
  };

  const dragArea = (e: ReactPointerEvent<HTMLDivElement>) => {
    const box = area.current!.getBoundingClientRect();
    const update = (clientX: number, clientY: number) => {
      const s = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
      const v = Math.max(0, Math.min(1, 1 - (clientY - box.top) / box.height));
      const hue = hueRef.current;
      setHsv([hue, s, v]);
      const next = hsvToHex(hue, s, v);
      hexRef.current = next;
      emit(next);
    };
    update(e.clientX, e.clientY);
    const move = (ev: PointerEvent) => update(ev.clientX, ev.clientY);
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      pushRecent(hexRef.current);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const sample = async () => {
    const Ctor = eyeDropper();
    if (!Ctor) return;
    setSampling(true);
    try {
      const { sRGBHex } = await new Ctor().open();
      const next = normalizeSampled(sRGBHex);
      if (next) pick(next);
    } catch {
      // Esc cancels: nothing changes
    } finally {
      setSampling(false);
    }
  };

  const [h, s, v] = hsv;
  const swatches = (list: string[], title: string) =>
    list.length > 0 && (
      <div>
        <p className="mb-1 text-[10px] font-semibold tracking-wider text-ink-400 uppercase">{title}</p>
        <div className="flex flex-wrap gap-1">
          {list.map((c) => (
            <button key={c} type="button" title={c} onClick={() => pick(c)} className="rounded-md focus-visible:outline-2 focus-visible:outline-brand-500">
              <ColorSwatch color={c} className="h-5 w-5" />
            </button>
          ))}
        </div>
      </div>
    );

  return (
    <div className="space-y-3">
      <div
        ref={area}
        onPointerDown={dragArea}
        className="relative h-32 cursor-crosshair touch-none rounded-lg"
        style={{ background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(${h} 100% 50%)` }}
      >
        <span
          className="pointer-events-none absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
          style={{ left: `${s * 100}%`, top: `${(1 - v) * 100}%` }}
        />
      </div>
      <input
        type="range"
        min={0}
        max={359}
        value={Math.round(h)}
        aria-label="Matiz"
        onChange={(e) => {
          const nh = Number(e.target.value);
          setHsv([nh, s, v]);
          emit(hsvToHex(nh, s, v));
        }}
        onPointerUp={() => pushRecent(hexRef.current)}
        className="h-3 w-full cursor-pointer appearance-none rounded-full"
        style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
      />
      {opacity !== undefined && (
        <label className="block">
          <span className="flex justify-between text-[11px] text-ink-500">
            Opacidade <span className="tabular-nums">{Math.round(alpha * 100)}%</span>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(alpha * 100)}
            onChange={(e) => {
              const a = Number(e.target.value) / 100;
              setAlpha(a);
              onChange(hex, a);
            }}
            className="w-full"
          />
        </label>
      )}
      <div className="flex items-center gap-2">
        <ColorSwatch color={hex} opacity={alpha} />
        <input
          aria-label="HEX"
          className="w-full rounded-lg border border-ink-200 px-2 py-1 font-mono text-xs"
          defaultValue={hex}
          key={hex}
          onBlur={(e) => {
            const value = e.target.value.trim().toLowerCase();
            const full = /^#?[0-9a-f]{3}$/.test(value)
              ? "#" + value.replace("#", "").split("").map((c) => c + c).join("")
              : /^#?[0-9a-f]{6}$/.test(value)
                ? "#" + value.replace("#", "")
                : null;
            if (full) pick(full);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
        />
        {canSample && (
          <button
            type="button"
            aria-label="Copiar cor da tela"
            title="Copiar cor da tela (clique em qualquer elemento; Esc cancela)"
            onClick={() => void sample()}
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
              sampling ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 text-ink-600 hover:border-ink-300 hover:bg-ink-50"
            }`}
          >
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
              <path d="m2 22 1-1h3l9-9" />
              <path d="M3 21v-3l9-9" />
              <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
            </svg>
          </button>
        )}
      </div>
      {swatches(recent, "Recentes")}
      {swatches(templateColors.slice(0, 16), "Cores deste template")}
      <div className="flex justify-between">
        {allowNone ? (
          <button type="button" className="text-xs font-semibold text-red-600 hover:underline" onClick={() => { onChange(null, alpha); onDone(); }}>
            Sem cor
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={onDone}>
          Fechar
        </button>
      </div>
    </div>
  );
}
