"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { formatBytes, type Download } from "@/lib/api";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`rounded-2xl border border-ink-200/80 bg-white p-6 shadow-[0_1px_2px_rgba(35,36,38,0.04),0_8px_24px_-12px_rgba(29,107,102,0.12)] sm:p-7 ${className}`}
    >
      {children}
    </section>
  );
}

export function StepTitle({
  number,
  title,
  description,
  aside,
}: {
  number: number;
  title: string;
  description?: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-4">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-leaf-400 to-brand-500 font-serif text-sm font-bold text-white shadow-sm">
          {number}
        </span>
        <div>
          <h2 className="text-lg font-bold text-ink-900">{title}</h2>
          {description && <p className="mt-0.5 max-w-2xl text-sm text-ink-500">{description}</p>}
        </div>
      </div>
      {aside}
    </div>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  loading,
  variant = "primary",
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: "primary" | "secondary" | "ghost";
  type?: "button" | "submit";
}) {
  const styles = {
    primary:
      "bg-brand-600 text-white shadow-sm hover:bg-brand-700 disabled:bg-ink-200 disabled:text-ink-400 disabled:shadow-none",
    secondary: "border border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50 disabled:text-ink-300",
    ghost: "text-brand-700 hover:bg-brand-50 disabled:text-ink-300 disabled:hover:bg-transparent",
  }[variant];
  const size = variant === "ghost" ? "px-3 py-1.5" : "px-5 py-2.5";
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed ${size} ${styles}`}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return (
    <span aria-hidden className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent" />
  );
}

export function FileDrop({
  accept,
  multiple = false,
  label,
  hint,
  onFiles,
  disabled,
  active = false,
}: {
  accept: string;
  multiple?: boolean;
  label: string;
  hint?: string;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  /** A file is already loaded: shows the zone as filled. */
  active?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const extensions = accept.split(",").map((ext) => ext.trim().toLowerCase());

  const handle = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list).filter((file) => extensions.some((ext) => file.name.toLowerCase().endsWith(ext)));
    if (files.length > 0) onFiles(multiple ? files : [files[0]]);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-disabled={disabled}
      onClick={() => !disabled && inputRef.current?.click()}
      onKeyDown={(e) => {
        if (!disabled && (e.key === "Enter" || e.key === " ")) inputRef.current?.click();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (!disabled) handle(e.dataTransfer.files);
      }}
      className={`flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${
        dragging
          ? "border-brand-400 bg-brand-50"
          : active
            ? "border-leaf-300 bg-leaf-50/60 hover:border-leaf-400"
            : "border-ink-200 bg-ink-50/60 hover:border-brand-300 hover:bg-brand-50/40"
      } ${disabled ? "pointer-events-none opacity-60" : ""}`}
    >
      <span
        className={`mb-3 flex h-12 w-12 items-center justify-center rounded-2xl ${
          active ? "bg-leaf-100 text-leaf-600" : "bg-brand-100 text-brand-600"
        }`}
      >
        {active ? (
          <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Zm0 0v5h5M9 14l2 2 4-4" />
          </svg>
        ) : (
          <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.8}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 16V4m0 0-4 4m4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
          </svg>
        )}
      </span>
      <p className="font-semibold text-ink-800">{label}</p>
      {hint && <p className="mt-1 text-xs text-ink-500">{hint}</p>}
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          handle(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function Alert({ kind, children }: { kind: "error" | "warning" | "success" | "info"; children: ReactNode }) {
  const styles = {
    error: "border-red-200 bg-red-50 text-red-800",
    warning: "border-amber-200 bg-amber-50 text-amber-900",
    success: "border-leaf-200 bg-leaf-50 text-leaf-700",
    info: "border-brand-200 bg-brand-50 text-brand-800",
  }[kind];
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${styles}`}>
      {children}
    </div>
  );
}

export function Stat({ label, value, tone = "neutral" }: { label: string; value: number | string; tone?: "neutral" | "good" | "bad" }) {
  const styles = {
    neutral: "text-ink-900 border-ink-200 bg-ink-50/70",
    good: "text-leaf-600 border-leaf-200 bg-leaf-50",
    bad: "text-red-600 border-red-200 bg-red-50/70",
  }[tone];
  return (
    <div className={`rounded-xl border px-4 py-3 ${styles}`}>
      <p className="text-[11px] font-semibold tracking-wider text-ink-500 uppercase">{label}</p>
      <p className="mt-0.5 text-2xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

export function DownloadButton({ download }: { download: Download }) {
  return (
    <a
      href={download.url}
      download={download.fileName}
      className="inline-flex items-center gap-2 rounded-xl bg-leaf-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-leaf-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-leaf-500"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v12m0 0 4-4m-4 4-4-4M4 20h16" />
      </svg>
      Baixar {download.fileName}
      <span className="font-normal opacity-80">({formatBytes(download.size)})</span>
    </a>
  );
}

export function FailureList({ title, items }: { title: string; items: { key: string; label: string; reason: string }[] }) {
  if (items.length === 0) return null;
  return (
    <Alert kind="warning">
      <p className="mb-1 font-semibold">{title}</p>
      <ul className="list-disc space-y-0.5 pl-5">
        {items.map((item) => (
          <li key={item.key}>
            <span className="font-medium">{item.label}:</span> {item.reason}
          </li>
        ))}
      </ul>
    </Alert>
  );
}

/** Shared look for text inputs and selects. */
export const fieldClass =
  "rounded-xl border border-ink-200 bg-white px-3 py-2 text-sm text-ink-800 placeholder:text-ink-400 focus:border-brand-400 focus:ring-2 focus:ring-brand-100 focus:outline-none";

/** Open modals, the last one on top: only it answers Escape. */
const openModals: string[] = [];
const noSubscription = () => () => {};

/**
 * Centered dialog; Escape or a click outside closes it. With `onBack`, a
 * back arrow precedes the title and Escape goes back instead of closing.
 *
 * Drawn in a portal on <body>: no ancestor (a scrolling panel, a transform,
 * a blur) can trap it inside a section. Taller than the window, it scrolls
 * whole (the top never gets cut). Opened over another one, Escape closes
 * only the one on top.
 */
export function Modal({
  title,
  onClose,
  onBack,
  heading,
  children,
  wide = false,
}: {
  title: string;
  onClose: () => void;
  onBack?: () => void;
  /** Replaces the title text in the header (the title still names the dialog). */
  heading?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const id = useId();
  // portals need the browser's document: nothing on the server
  const inBrowser = useSyncExternalStore(noSubscription, () => true, () => false);
  const escapeRef = useRef(onBack ?? onClose);
  useEffect(() => {
    escapeRef.current = onBack ?? onClose;
  });

  useEffect(() => {
    openModals.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openModals[openModals.length - 1] === id) escapeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const at = openModals.indexOf(id);
      if (at >= 0) openModals.splice(at, 1);
    };
  }, [id]);

  if (!inBrowser) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex justify-center overflow-y-auto overscroll-contain bg-ink-900/50 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        // the backdrop itself, not its scroll bar
        if (e.target === e.currentTarget && e.clientX < e.currentTarget.clientWidth) onClose();
      }}
    >
      <div className={`h-fit w-full ${wide ? "max-w-4xl" : "max-w-2xl"} rounded-2xl bg-white shadow-xl sm:my-auto`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-ink-200 px-6 py-4">
          <div className="flex min-w-0 items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Voltar"
                title="Voltar"
                className="-ml-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-500 hover:bg-ink-100 hover:text-ink-800"
              >
                <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 18l-6-6 6-6" />
                </svg>
              </button>
            )}
            <h2 className="min-w-0 truncate text-lg font-bold text-ink-900">{heading ?? title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-3 py-1.5 text-sm font-medium text-ink-600 hover:bg-ink-100"
            aria-label="Fechar"
          >
            ✕
          </button>
        </div>
        <div className="px-6 py-5">{children}</div>
      </div>
    </div>,
    document.body
  );
}

/** What an empty list says, with the next step. */
export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-ink-200 bg-white/60 px-6 py-10 text-center">
      <p className="font-semibold text-ink-800">{title}</p>
      {children && <div className="mt-2 text-sm text-ink-500">{children}</div>}
    </div>
  );
}

export function Pill({ tone = "neutral", children }: { tone?: "neutral" | "good" | "muted" | "warn"; children: ReactNode }) {
  const styles = {
    neutral: "border-brand-200 bg-brand-50 text-brand-800",
    good: "border-leaf-200 bg-leaf-50 text-leaf-700",
    muted: "border-ink-200 bg-ink-100 text-ink-500",
    warn: "border-amber-200 bg-amber-50 text-amber-800",
  }[tone];
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${styles}`}>
      {children}
    </span>
  );
}

/** A link that looks like a Button. */
export function LinkButton({
  href,
  children,
  variant = "primary",
}: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary";
}) {
  const styles =
    variant === "primary"
      ? "bg-brand-600 text-white shadow-sm hover:bg-brand-700"
      : "border border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50";
  return (
    <Link
      href={href}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${styles}`}
    >
      {children}
    </Link>
  );
}

/** Label + control; `hint` under it. */
export function FormField({
  label,
  hint,
  children,
  className = "",
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1 block text-sm font-semibold text-ink-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink-400">{hint}</span>}
    </label>
  );
}

export function LoadingBlock() {
  return (
    <div className="flex justify-center py-16" role="status" aria-label="Carregando">
      <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-brand-500 border-r-transparent" />
    </div>
  );
}
