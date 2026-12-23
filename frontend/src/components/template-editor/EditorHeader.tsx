"use client";

// The editor's single top bar, after Office's (docs/templates/design.md §15):
//
//   logo  Nome · status | Arquivo Editar Inserir Exibir | ↶ ↷ |   salvo ✓  avisos  − 85% + ⤢  Prévia  [Publicar]
//
// The menus open on click; while one is open, hovering another switches to
// it (as in Office). Arrow keys move between items and menus, Escape or a
// click outside closes. Every command shows its shortcut.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { Alert, Pill } from "@/components/ui";
import { renameTemplate } from "@/lib/templates";
import {
  addElement,
  deleteSelection,
  duplicateSelection,
  groupSelection,
  makeEllipse,
  makeLine,
  makePolygon,
  makeText,
  reorderSelection,
  setPageBackground,
  setPageSize,
  ungroupSelection,
} from "./actions";
import { ICONS, icon } from "./panels";
import { resources } from "./resources";
import { setPanels } from "./resizable";
import { useEditor, type EditorStore } from "./store";

export type Dialog = "background" | "image" | "logo" | "table" | "publish" | "versions" | "duplicate" | "preview" | null;

type MenuItem =
  | { kind?: "item"; label: string; shortcut?: string; disabled?: boolean; icon?: string; checked?: boolean; /** On/off toggle (not one of several options). */ toggle?: boolean; onSelect: () => void }
  | { kind: "label"; label: string }
  | { kind: "separator" }
  | { kind: "custom"; render: (close: () => void) => ReactNode };

const ZOOM_MIN = 0.1;
const ZOOM_MAX = 6;

export function EditorHeader({
  store,
  onDialog,
  warnings,
}: {
  store: EditorStore;
  onDialog: (d: Dialog) => void;
  /** Warnings of the page being shown. */
  warnings: string[];
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const template = useEditor(store, (s) => s.template);
  const save = useEditor(store, (s) => s.save);
  const zoom = useEditor(store, (s) => s.zoom);
  const canUndo = useEditor(store, (s) => s.canUndo);
  const canRedo = useEditor(store, (s) => s.canRedo);
  const selection = useEditor(store, (s) => s.selection);
  const pageSize = useEditor(store, (s) => s.doc.pageSize);
  const panels = useEditor(store, (s) => s.panels);
  const background = useEditor(store, (s) => (s.doc.pages[s.pageIndex] ?? s.doc.pages[0]).background);
  const backgroundName = background ? resources.asset(background.assetId)?.view?.originalName : null;
  const [renaming, setRenaming] = useState(false);
  // Escape leaves the name as it was (the field's blur must not save it)
  const cancelRename = useRef(false);
  const router = useRouter();

  const status = template.currentVersion
    ? template.unpublishedChanges || store.dirty
      ? `v${template.currentVersion.number} publicada · rascunho com alterações`
      : `v${template.currentVersion.number} publicada`
    : null;
  const courses = template.courses.length > 0 ? `${template.courses.length} curso(s)` : null;
  const subtitle = [status, courses].filter(Boolean).join(" · ");

  const startRename = () => {
    cancelRename.current = false;
    setRenaming(true);
  };
  const rename = async (name: string) => {
    setRenaming(false);
    if (cancelRename.current) {
      cancelRename.current = false;
      return;
    }
    if (!name || name === template.name) return;
    try {
      const updated = await renameTemplate(template.id, { name });
      store.set({ template: { ...store.getState().template, name: updated.name } });
    } catch (err) {
      // in the notice, not in the bar (it would push the bar's buttons off the screen)
      store.notify(`Não deu para renomear: ${(err as Error).message}`);
    }
  };

  const setZoom = (z: number) => store.set({ zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) });
  const current = zoom > 0 ? zoom : 1;
  const one = selection.length > 0;
  // a selected group, also inside another group
  const groupSelected = selection.some((id) =>
    store.page.elements.some(function find(el): boolean {
      return el.type === "group" && (el.id === id || el.children.some(find));
    })
  );

  const menus: { label: string; items: MenuItem[] }[] = [
    {
      label: "Arquivo",
      items: [
        { label: "Salvar agora", shortcut: "Ctrl+S", icon: "M5 3h11l3 3v15H5zM8 3v5h8M8 21v-7h8v7", disabled: template.archived, onSelect: () => void store.saveNow() },
        { label: "Renomear", icon: "M4 20h4L19 9l-4-4L4 16zM14 6l4 4", onSelect: startRename },
        { kind: "separator" },
        { label: "Prévia…", icon: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z", onSelect: () => onDialog("preview") },
        { label: "Publicar…", icon: "M12 16V4M7 9l5-5 5 5M5 20h14", disabled: template.archived, onSelect: () => onDialog("publish") },
        { label: "Versões…", icon: "M12 8v4l3 2M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5", onSelect: () => onDialog("versions") },
        { label: "Duplicar template…", icon: ICONS.copy, onSelect: () => onDialog("duplicate") },
        { kind: "separator" },
        { kind: "label", label: "Tamanho do papel" },
        { label: "A4 paisagem", shortcut: "297 × 210 mm", checked: pageSize === "A4_LANDSCAPE", disabled: template.archived, onSelect: () => setPageSize(store, "A4_LANDSCAPE") },
        { label: "A4 retrato", shortcut: "210 × 297 mm", checked: pageSize === "A4_PORTRAIT", disabled: template.archived, onSelect: () => setPageSize(store, "A4_PORTRAIT") },
        { kind: "separator" },
        { label: "Voltar aos templates", icon: "M15 18l-6-6 6-6", onSelect: () => router.push("/templates") },
      ],
    },
    {
      label: "Editar",
      items: [
        { label: "Duplicar seleção", shortcut: "Ctrl+D", icon: ICONS.copy, disabled: !one, onSelect: () => duplicateSelection(store) },
        { label: "Excluir", shortcut: "Del", icon: ICONS.trash, disabled: !one, onSelect: () => deleteSelection(store) },
        { kind: "separator" },
        {
          label: "Selecionar tudo",
          shortcut: "Ctrl+A",
          onSelect: () => store.select(store.page.elements.filter((el) => !el.hidden).map((el) => el.id)),
        },
        { label: "Limpar seleção", shortcut: "Esc", disabled: !one, onSelect: () => store.select([]) },
        { kind: "separator" },
        { label: "Trazer para frente", icon: ICONS.front, disabled: !one, onSelect: () => reorderSelection(store, "front") },
        { label: "Avançar uma camada", icon: ICONS.up, disabled: !one, onSelect: () => reorderSelection(store, "forward") },
        { label: "Recuar uma camada", icon: ICONS.down, disabled: !one, onSelect: () => reorderSelection(store, "backward") },
        { label: "Enviar para trás", icon: ICONS.back, disabled: !one, onSelect: () => reorderSelection(store, "back") },
        { kind: "separator" },
        { label: "Agrupar", shortcut: "Ctrl+G", icon: ICONS.group, disabled: selection.length < 2, onSelect: () => groupSelection(store) },
        { label: "Desagrupar", shortcut: "Ctrl+Shift+G", disabled: !groupSelected, onSelect: () => ungroupSelection(store) },
      ],
    },
    {
      label: "Inserir",
      items: [
        { label: "Texto", icon: "M5 6V4h14v2M12 4v16M9 20h6", onSelect: () => addElement(store, makeText) },
        { label: "Imagem…", icon: IMAGE, onSelect: () => onDialog("image") },
        { label: "Logo…", icon: "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.3 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z", onSelect: () => onDialog("logo") },
        { label: "Tabela…", icon: "M3 5h18v14H3zM3 10h18M3 15h18M9 5v14M15 5v14", onSelect: () => onDialog("table") },
        { kind: "separator" },
        { label: "Linha", icon: "M5 19 19 5", onSelect: () => addElement(store, makeLine) },
        { label: "Círculo", icon: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z", onSelect: () => addElement(store, makeEllipse(true)) },
        { label: "Elipse", icon: "M12 6c5 0 9 2.7 9 6s-4 6-9 6-9-2.7-9-6 4-6 9-6z", onSelect: () => addElement(store, makeEllipse(false)) },
        { label: "Polígono", icon: "M5 5h14v14H5z", onSelect: () => addElement(store, makePolygon(4)) },
        { kind: "separator" },
        { kind: "label", label: background ? `Fundo da página${backgroundName ? ` · ${backgroundName}` : ""}` : "Fundo da página" },
        { label: background ? "Trocar fundo…" : "Escolher fundo…", icon: IMAGE, disabled: template.archived, onSelect: () => onDialog("background") },
        ...(background
          ? ([
              { label: "Preencher (corta o excesso)", checked: background.fit === "cover", onSelect: () => setPageBackground(store, { ...background, fit: "cover" }) },
              { label: "Caber (mostra inteiro)", checked: background.fit === "contain", onSelect: () => setPageBackground(store, { ...background, fit: "contain" }) },
              { label: "Esticar", checked: background.fit === "stretch", onSelect: () => setPageBackground(store, { ...background, fit: "stretch" }) },
              { label: "Remover fundo", icon: ICONS.trash, onSelect: () => setPageBackground(store, null) },
            ] satisfies MenuItem[])
          : []),
      ],
    },
    {
      label: "Exibir",
      items: [
        { kind: "label", label: "Painéis" },
        { label: "Editor", shortcut: "à direita", checked: panels.properties, toggle: true, onSelect: () => setPanels(store, { properties: !panels.properties }) },
        { label: "Camadas", shortcut: "à esquerda", checked: panels.layers, toggle: true, onSelect: () => setPanels(store, { layers: !panels.layers }) },
        { label: "Variáveis", shortcut: "à esquerda", checked: panels.variables, toggle: true, onSelect: () => setPanels(store, { variables: !panels.variables }) },
        { label: "Páginas", shortcut: "embaixo", checked: panels.pages, toggle: true, onSelect: () => setPanels(store, { pages: !panels.pages }) },
      ],
    },
  ];

  return (
    <header className="flex h-12 shrink-0 items-center gap-1 border-b border-ink-200 bg-white px-2">
      <Image
        src="/rio-pomba-valley-logo.png"
        alt="Rio Pomba Valley"
        width={608}
        height={444}
        preload
        className="mx-1 shrink-0"
        style={{ height: 34, width: "auto" }}
      />
      {/* the name gives way first when the bar is short of room (the buttons never leave the screen) */}
      <div className="mr-2 min-w-0 max-w-64 leading-tight">
        {renaming ? (
          <input
            autoFocus
            defaultValue={template.name}
            maxLength={120}
            aria-label="Nome do template"
            className="w-full min-w-32 rounded-md border border-ink-200 px-1.5 py-0.5 text-sm font-bold outline-none focus:border-brand-400"
            onBlur={(e) => void rename(e.target.value.trim())}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") {
                cancelRename.current = true;
                setRenaming(false);
              }
            }}
          />
        ) : (
          <button type="button" onClick={startRename} className="block max-w-full truncate text-left text-sm font-bold text-ink-900 hover:underline" title={`${template.name} — clique para renomear`}>
            {template.name}
          </button>
        )}
        {subtitle && (
          <p className="truncate text-[11px] text-ink-500" title={subtitle}>
            {subtitle}
          </p>
        )}
      </div>

      <Divider />
      <MenuBar menus={menus} />
      <Divider />

      <IconTool title="Desfazer (Ctrl+Z)" disabled={!canUndo} onClick={() => store.undo()} path={UNDO} />
      <IconTool title="Refazer (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => store.redo()} path={REDO} />

      <div className="ml-auto flex shrink-0 items-center gap-2">
        {resources.loadingFonts && (
          <span className="flex items-center gap-1.5 text-xs whitespace-nowrap text-ink-400" title="Carregando fontes…">
            <span aria-hidden className="h-3 w-3 animate-spin rounded-full border-2 border-ink-200 border-t-ink-500" />
            <span className="hidden 2xl:inline">carregando fontes…</span>
          </span>
        )}
        <SaveIndicator save={save} onRetry={() => void store.saveNow()} />
        <WarningsButton warnings={warnings} />
        <Divider />
        <div className="flex items-center" role="group" aria-label="Zoom">
          <IconTool title="Diminuir zoom (Ctrl −)" onClick={() => setZoom(current / 1.2)} path="M6 12h12" />
          <span className="w-11 text-center text-xs font-semibold tabular-nums text-ink-600" aria-live="polite">
            {Math.round(current * 100)}%
          </span>
          <IconTool title="Aumentar zoom (Ctrl +)" onClick={() => setZoom(current * 1.2)} path={ICONS.plus} />
          <IconTool title="Caber na tela (Ctrl+0)" onClick={() => store.set({ zoom: 0 })} path="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        </div>
        <Divider />
        {/* also in Arquivo › Prévia…: leaves the bar on smaller screens */}
        <button type="button" onClick={() => onDialog("preview")} className="hidden rounded-lg px-3 py-1.5 text-sm font-semibold text-ink-700 hover:bg-ink-100 xl:block">
          Prévia
        </button>
        <button
          type="button"
          disabled={template.archived}
          onClick={() => onDialog("publish")}
          className="rounded-xl bg-brand-600 px-4 py-1.5 text-sm font-semibold whitespace-nowrap text-white shadow-sm hover:bg-brand-700 disabled:bg-ink-200"
        >
          Publicar
        </button>
      </div>
    </header>
  );
}

const UNDO = "M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3";
const REDO = "m15 14 5-5-5-5M20 9H9a5 5 0 0 0 0 10h3";
const IMAGE = "M4 5h16v14H4zM4 15l4-4 5 5 3-3 4 4M15 9h.01";

function Divider() {
  return <span aria-hidden className="mx-1 h-6 w-px shrink-0 bg-ink-200" />;
}

function IconTool({ title, path, onClick, disabled }: { title: string; path: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-700 hover:bg-ink-100 disabled:opacity-30 disabled:hover:bg-transparent"
    >
      {icon(path)}
    </button>
  );
}

function SaveIndicator({ save, onRetry }: { save: { state: string; error: string | null }; onRetry: () => void }) {
  if (save.state === "saved") return <span className="whitespace-nowrap text-xs font-medium text-leaf-700">Salvo ✓</span>;
  if (save.state === "pending" || save.state === "saving") return <span className="whitespace-nowrap text-xs font-medium text-ink-500">Salvando…</span>;
  if (save.state === "conflict") return <span className="whitespace-nowrap text-xs font-semibold text-amber-700">Conflito ao salvar</span>;
  return (
    <span className="flex items-center gap-2 whitespace-nowrap text-xs font-semibold text-red-700" title={save.error ?? undefined}>
      Erro ao salvar
      <button type="button" className="underline" onClick={onRetry}>
        tentar de novo
      </button>
    </span>
  );
}

function WarningsButton({ warnings }: { warnings: string[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  if (warnings.length === 0) return <Pill tone="good">sem avisos</Pill>;
  return (
    <div className="relative" ref={ref}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((s) => !s)}>
        <Pill tone="warn">{warnings.length} aviso(s)</Pill>
      </button>
      {open && (
        <div className="absolute top-full right-0 z-40 mt-1 w-96">
          <Alert kind="warning">
            <ul className="list-disc space-y-0.5 pl-5">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Menu bar
// ---------------------------------------------------------------------

function MenuBar({ menus }: { menus: { label: string; items: MenuItem[] }[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open === null) return;
    // pointerdown, not mousedown: a drag that cancels its pointerdown (a panel's edge) sends no mousedown
    const onDown = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      // the focus goes back to the menu's name, not to the page
      bar.current?.querySelectorAll<HTMLElement>('[aria-haspopup="menu"]')[open]?.focus();
      setOpen(null);
    };
    const onResize = () => setOpen(null);
    document.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
    };
  }, [open]);

  /** Moves the focus between the enabled items of the open menu. */
  const onMenuKey = (e: ReactKeyboardEvent<HTMLDivElement>, index: number) => {
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])'));
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
      items[next]?.focus();
    }
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      e.preventDefault();
      setOpen((index + (e.key === "ArrowRight" ? 1 : -1) + menus.length) % menus.length);
    }
  };

  return (
    <div ref={bar} role="menubar" className="flex shrink-0 items-center">
      {menus.map((menu, i) => (
        <div key={menu.label} className="relative">
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? null : i)}
            onMouseEnter={() => open !== null && open !== i && setOpen(i)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setOpen(i);
              }
            }}
            className={`rounded-md px-2.5 py-1.5 text-sm font-medium transition-colors ${open === i ? "bg-ink-100 text-ink-900" : "text-ink-700 hover:bg-ink-100"}`}
          >
            {menu.label}
          </button>
          {open === i && (
            <Menu items={menu.items} onClose={() => setOpen(null)} onKeyDown={(e) => onMenuKey(e, i)} />
          )}
        </div>
      ))}
    </div>
  );
}

function Menu({ items, onClose, onKeyDown }: { items: MenuItem[]; onClose: () => void; onKeyDown: (e: ReactKeyboardEvent<HTMLDivElement>) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  // the first enabled item takes the focus, so the arrows work right away
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]), [role="menuitemradio"]:not([disabled]), [role="menuitemcheckbox"]:not([disabled])')?.focus({ preventScroll: true });
  }, []);
  const hasIcons = useMemo(() => items.some((it) => (it.kind ?? "item") === "item" && (("icon" in it && it.icon) || ("checked" in it && it.checked !== undefined))), [items]);
  return (
    // a long menu on a short screen scrolls instead of running off the bottom
    <div
      ref={ref}
      role="menu"
      onKeyDown={onKeyDown}
      className="absolute top-full left-0 z-50 mt-1 max-h-[calc(100vh-4rem)] min-w-60 overflow-y-auto overscroll-contain rounded-xl border border-ink-200 bg-white p-1 shadow-xl"
    >
      {items.map((item, i) => {
        if (item.kind === "separator") return <div key={i} role="separator" className="my-1 h-px bg-ink-100" />;
        if (item.kind === "custom") return <div key={i}>{item.render(onClose)}</div>;
        if (item.kind === "label") return <p key={i} className="max-w-72 truncate px-2.5 pt-1.5 pb-0.5 text-[10px] font-semibold tracking-wide text-ink-400 uppercase">{item.label}</p>;
        return (
          <button
            key={i}
            type="button"
            role={item.checked === undefined ? "menuitem" : item.toggle ? "menuitemcheckbox" : "menuitemradio"}
            aria-checked={item.checked}
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm text-ink-700 outline-none hover:bg-ink-100 focus-visible:bg-ink-100 disabled:cursor-not-allowed disabled:text-ink-300 disabled:hover:bg-transparent"
          >
            {hasIcons && <span className="flex w-4 shrink-0 justify-center text-ink-500">{item.checked ? icon("M5 12l5 5 9-10", "h-4 w-4 text-brand-600") : item.icon ? icon(item.icon) : null}</span>}
            <span className="flex-1">{item.label}</span>
            {item.shortcut && <span className="text-[11px] text-ink-400">{item.shortcut}</span>}
          </button>
        );
      })}
    </div>
  );
}
