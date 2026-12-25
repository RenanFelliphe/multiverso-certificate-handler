"use client";

// Left column of the editor (docs/templates/design.md §15): pages, layers
// of the current page (tree, front-most on top) and variables.

import { useMemo, useState, type DragEvent, type ReactNode } from "react";
import {
  LIMITS,
  SYSTEM_VARIABLES,
  VARIABLE_NAME,
  checkVariables,
  cloneWithNewIds,
  pageDimensions,
  isSystemVariable,
  moveInTree,
  renameVariable,
  updateElements,
  variableUsage,
  type CustomVariable,
  type DocumentLayout,
  type Element,
  type Page,
  type TextContent,
  type TemplateDocument,
  type VariableFormat,
} from "@certificados/template-engine";
import { Alert, Button, FormField, Modal, fieldClass } from "@/components/ui";
import { toggleFlag } from "./actions";
import { plainText } from "./richText";
import { PageThumbnail } from "./SvgPage";
import { newId, useEditor, type EditorStore } from "./store";
import { displayValues } from "./useLayout";

export function PanelTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex items-center justify-between px-3 pt-3 pb-1.5">
      <p className="text-[11px] font-semibold tracking-wider text-ink-400 uppercase">{children}</p>
      {aside}
    </div>
  );
}

export function IconButton({ title, onClick, disabled, children, active = false }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode; active?: boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-7 min-w-7 items-center justify-center rounded-md px-1 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
        active ? "bg-brand-100 text-brand-800" : "text-ink-600 hover:bg-ink-100 hover:text-ink-900"
      }`}
    >
      {children}
    </button>
  );
}

export const icon = (d: string, className = "h-4 w-4") => (
  <svg aria-hidden viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

export const ICONS = {
  plus: "M12 5v14M5 12h14",
  copy: "M9 9h10v10H9zM5 15V5h10",
  trash: "M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3",
  up: "M12 19V5M5 12l7-7 7 7",
  down: "M12 5v14M19 12l-7 7-7-7",
  left: "M19 12H5M12 19l-7-7 7-7",
  right: "M5 12h14M12 5l7 7-7 7",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  eyeOff: "M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.5 7 10 7c1.8 0 3.3-.5 4.6-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
  unlock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 7.5-2",
  front: "M8 8h12v12H8zM4 4h10v2M4 4v10h2",
  back: "M4 4h12v12H4zM20 8v12H10v-2",
  group: "M3 3h7v7H3zM14 14h7v7h-7zM14 3h7v7h-7zM3 14h7v7H3z",
};

const TYPE_LABEL: Record<Element["type"], string> = { text: "Texto", image: "Imagem", line: "Linha", ellipse: "Elipse", polygon: "Polígono", table: "Tabela", group: "Grupo" };

/**
 * A text's name follows its first 50 characters until it is renamed in the
 * layers. "Texto" counts as no name: texts made before this rule were
 * born with it.
 */
function namedByHand(el: Element): boolean {
  return Boolean(el.name) && !(el.type === "text" && el.name === "Texto");
}

export function elementLabel(el: Element): string {
  if (el.type === "text" && !namedByHand(el)) return plainText(el).slice(0, 50) || "Texto";
  if (el.name) return el.name;
  return TYPE_LABEL[el.type];
}

// ---------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------

/** The strip's height (px) minus its thumbnails': padding, borders and the page names. */
export const PAGES_CHROME = 48;

export function PagesPanel({ store, layout, height }: { store: EditorStore; layout: DocumentLayout; height: number }) {
  const doc = useEditor(store, (s) => s.doc);
  const current = useEditor(store, (s) => s.pageIndex);
  const [renaming, setRenaming] = useState<number | null>(null);

  const setPages = (pages: TemplateDocument["pages"], index: number) => {
    store.commit({ ...doc, pages }, { selection: [] });
    store.goToPage(index);
  };
  const add = () => {
    if (doc.pages.length >= LIMITS.pages) return store.notify(`Até ${LIMITS.pages} páginas por template.`);
    const page = { id: newId("pg"), name: `Página ${doc.pages.length + 1}`, background: null, elements: [] };
    setPages([...doc.pages.slice(0, current + 1), page, ...doc.pages.slice(current + 1)], current + 1);
  };
  const duplicate = () => {
    if (doc.pages.length >= LIMITS.pages) return store.notify(`Até ${LIMITS.pages} páginas por template.`);
    const source = doc.pages[current];
    const copy = { ...source, id: newId("pg"), name: `${source.name || `Página ${current + 1}`} (cópia)`, elements: source.elements.map((el) => cloneWithNewIds(el, () => newId())) };
    setPages([...doc.pages.slice(0, current + 1), copy, ...doc.pages.slice(current + 1)], current + 1);
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= doc.pages.length || from === to) return;
    const pages = [...doc.pages];
    const [page] = pages.splice(from, 1);
    pages.splice(to, 0, page);
    setPages(pages, to);
  };
  const remove = () => {
    if (doc.pages.length === 1) return;
    setPages(
      doc.pages.filter((_, i) => i !== current),
      Math.max(0, current - 1)
    );
    store.notify("Página apagada (Ctrl+Z desfaz).");
  };

  const { width: W, height: H } = pageDimensions(doc);
  // thumbnails share one height (the strip's, which can be resized), so landscape and portrait both fit
  const thumbHeight = Math.max(24, height - PAGES_CHROME);
  const thumbWidth = Math.round((thumbHeight * W) / H);
  const full = doc.pages.length >= LIMITS.pages;

  return (
    <div className="flex h-full items-stretch gap-2 overflow-hidden bg-white px-2 py-2">
      <div className="flex shrink-0 flex-col justify-between border-r border-ink-100 pr-2">
        <p className="px-1 text-[11px] font-semibold tracking-wider text-ink-400 uppercase">Páginas</p>
        <div className="grid grid-cols-2 gap-0.5">
          <IconButton title="Duplicar página" onClick={duplicate} disabled={full}>
            {icon(ICONS.copy)}
          </IconButton>
          <IconButton title="Apagar página" onClick={remove} disabled={doc.pages.length === 1}>
            {icon(ICONS.trash)}
          </IconButton>
          <IconButton title="Mover para a esquerda" onClick={() => move(current, current - 1)} disabled={current === 0}>
            {icon(ICONS.left)}
          </IconButton>
          <IconButton title="Mover para a direita" onClick={() => move(current, current + 1)} disabled={current === doc.pages.length - 1}>
            {icon(ICONS.right)}
          </IconButton>
        </div>
      </div>
      <ol className="flex min-w-0 flex-1 items-start gap-2 overflow-x-auto overflow-y-hidden pb-0.5">
        {doc.pages.map((page, i) => (
          <li
            key={page.id}
            className="shrink-0"
            draggable={renaming !== i}
            onDragStart={(e) => e.dataTransfer.setData("text/x-template-page", String(i))}
            onDragOver={(e) => e.dataTransfer.types.includes("text/x-template-page") && e.preventDefault()}
            onDrop={(e) => {
              const from = Number(e.dataTransfer.getData("text/x-template-page"));
              if (!Number.isNaN(from)) move(from, i);
            }}
          >
            <button
              type="button"
              onClick={() => store.goToPage(i)}
              title={`${i + 1}. ${page.name || "Página"} (clique duas vezes no nome para renomear; arraste para reordenar)`}
              className={`block rounded-lg border-2 p-0.5 transition-colors ${i === current ? "border-brand-500" : "border-transparent hover:border-ink-200"}`}
            >
              {layout.pages[i] ? (
                <PageThumbnail layout={layout.pages[i]} width={thumbWidth} />
              ) : (
                <span className="block rounded border border-ink-200 bg-white" style={{ width: thumbWidth, height: thumbHeight }} />
              )}
            </button>
            {renaming === i ? (
              <input
                autoFocus
                defaultValue={page.name}
                maxLength={120}
                className="mt-0.5 block rounded border border-ink-200 px-1 text-[11px]"
                style={{ width: thumbWidth + 4 }}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name !== page.name) store.commit({ ...doc, pages: doc.pages.map((p, j) => (j === i ? { ...p, name } : p)) });
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                  if (e.key === "Escape") setRenaming(null);
                }}
              />
            ) : (
              <span
                className={`mt-0.5 block truncate px-0.5 text-[11px] ${i === current ? "font-semibold text-ink-900" : "font-medium text-ink-600"}`}
                style={{ width: thumbWidth + 4 }}
                onDoubleClick={() => setRenaming(i)}
              >
                {i + 1}. {page.name || "Página"}
              </span>
            )}
          </li>
        ))}
        <li className="shrink-0">
          <button
            type="button"
            onClick={add}
            disabled={full}
            title={full ? `Até ${LIMITS.pages} páginas por template` : "Nova página"}
            aria-label="Nova página"
            className="m-0.5 flex items-center justify-center rounded-lg border-2 border-dashed border-ink-200 text-ink-400 transition-colors hover:border-brand-400 hover:text-brand-600 disabled:cursor-not-allowed disabled:opacity-40"
            style={{ width: thumbWidth, height: thumbHeight + 2 }}
          >
            {icon(ICONS.plus, "h-5 w-5")}
          </button>
        </li>
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------------
// Layers
// ---------------------------------------------------------------------

type DropAt = { id: string; where: "before" | "after" | "inside" } | null;

export function LayersPanel({ store }: { store: EditorStore }) {
  const doc = useEditor(store, (s) => s.doc);
  const pageIndex = useEditor(store, (s) => s.pageIndex);
  const selection = useEditor(store, (s) => s.selection);
  const page = doc.pages[pageIndex];
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<DropAt>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  /** Shift or Ctrl (⌘ on Mac) adds or removes the item; a plain click selects only it. */
  const click = (id: string, additive: boolean) => {
    if (additive) store.select(selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id]);
    else store.select([id]);
  };

  const onDragOver = (e: DragEvent, el: Element) => {
    if (!dragging || dragging === el.id) return;
    e.preventDefault();
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const y = (e.clientY - box.top) / box.height;
    // the list shows front-most on top: "above" = in front = after in the array
    const where = el.type === "group" && y > 0.3 && y < 0.7 ? "inside" : y < 0.5 ? "after" : "before";
    setDropAt({ id: el.id, where });
  };

  const onDrop = () => {
    if (dragging && dropAt) store.commitPage((p) => moveInTree(p, dragging, dropAt.id, dropAt.where), { selection: [dragging] });
    setDragging(null);
    setDropAt(null);
  };

  const row = (el: Element, depth: number): ReactNode => {
    const selected = selection.includes(el.id);
    const expanded = open.has(el.id);
    const marker = dropAt?.id === el.id ? dropAt.where : null;
    return (
      <li key={el.id}>
        <div
          draggable={renaming !== el.id}
          onDragStart={(e) => {
            e.dataTransfer.setData("text/plain", el.id);
            setDragging(el.id);
          }}
          onDragEnd={() => {
            setDragging(null);
            setDropAt(null);
          }}
          onDragOver={(e) => onDragOver(e, el)}
          onDrop={onDrop}
          onClick={(e) => click(el.id, e.shiftKey || e.ctrlKey || e.metaKey)}
          className={`group flex items-center gap-1 rounded-md py-0.5 pr-1 text-xs ${selected ? "bg-brand-100 text-brand-900" : "text-ink-700 hover:bg-ink-50"} ${
            marker === "inside" ? "ring-2 ring-brand-400" : ""
          } ${marker === "after" ? "shadow-[inset_0_2px_0_#2fa39a]" : ""} ${marker === "before" ? "shadow-[inset_0_-2px_0_#2fa39a]" : ""} ${el.hidden ? "opacity-50" : ""}`}
          style={{ paddingLeft: 4 + depth * 14 }}
        >
          {el.type === "group" ? (
            <button
              type="button"
              aria-label={expanded ? "Recolher" : "Expandir"}
              className="w-4 text-ink-400"
              onClick={(e) => {
                e.stopPropagation();
                setOpen((s) => {
                  const next = new Set(s);
                  if (next.has(el.id)) next.delete(el.id);
                  else next.add(el.id);
                  return next;
                });
              }}
            >
              {expanded ? "▾" : "▸"}
            </button>
          ) : (
            <span className="w-4 text-center text-[10px] text-ink-300">{TYPE_LABEL[el.type][0]}</span>
          )}
          {renaming === el.id ? (
            <input
              autoFocus
              defaultValue={elementLabel(el)}
              maxLength={120}
              className="min-w-0 flex-1 rounded border border-ink-200 px-1"
              onClick={(e) => e.stopPropagation()}
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                const typed = e.target.value.trim();
                // left as it was: nothing changes (a text keeps following its content);
                // emptied: the name goes back to the default (a text's content)
                if (typed !== elementLabel(el)) {
                  const name = typed;
                  if (name !== el.name) store.commitPage((p) => updateElements(p, [el.id], (x) => ({ ...x, name })));
                }
                setRenaming(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") setRenaming(null);
              }}
            />
          ) : (
            <span className="min-w-0 flex-1 truncate" onDoubleClick={() => setRenaming(el.id)} title="Clique duas vezes para renomear">
              {elementLabel(el)}
            </span>
          )}
          <span className={`flex ${el.hidden || el.locked ? "" : "opacity-0 group-hover:opacity-100"}`} onClick={(e) => e.stopPropagation()}>
            <IconButton title={el.hidden ? "Mostrar" : "Ocultar"} onClick={() => toggleFlag(store, el.id, "hidden")} active={el.hidden}>
              {icon(el.hidden ? ICONS.eyeOff : ICONS.eye, "h-3.5 w-3.5")}
            </IconButton>
            <IconButton title={el.locked ? "Desbloquear" : "Bloquear"} onClick={() => toggleFlag(store, el.id, "locked")} active={el.locked}>
              {icon(el.locked ? ICONS.lock : ICONS.unlock, "h-3.5 w-3.5")}
            </IconButton>
          </span>
        </div>
        {el.type === "group" && expanded && <ul>{[...el.children].reverse().map((child) => row(child, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelTitle>Camadas</PanelTitle>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" onDragOver={(e) => dragging && e.preventDefault()}>
        {page.elements.length === 0 && <li className="px-2 py-3 text-xs text-ink-400">Página vazia: adicione um texto, imagem, forma ou tabela pelo menu Inserir.</li>}
        {[...page.elements].reverse().map((el) => row(el, 0))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------
// Variables (design §9)
// ---------------------------------------------------------------------

const FORMATS: Record<VariableFormat, string> = {
  raw: "Texto como veio",
  upper: "MAIÚSCULAS",
  lower: "minúsculas",
  name: "Nome Próprio",
  date_long: "Data por extenso",
  date_short: "Data curta (dd/mm/aaaa)",
  number: "Número",
};

const SOURCE_LABEL = { column: "coluna", fixed: "fixo", composition: "composição" } as const;

/**
 * Variables placed on a page: for each name, the items whose text has it
 * (texts and table cells; inside groups, the item itself).
 */
function pageVariables(page: Page): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const add = (name: string, id: string) => {
    const ids = used.get(name) ?? [];
    if (!ids.includes(id)) ids.push(id);
    used.set(name, ids);
  };
  const scan = (content: TextContent | null | undefined, id: string) => {
    for (const p of content?.paragraphs ?? []) for (const run of p.runs) if ("variable" in run) add(run.variable, id);
  };
  const visit = (els: Element[]) => {
    for (const el of els) {
      if (el.type === "text") scan(el, el.id);
      if (el.type === "table") for (const cell of el.cells) scan(cell.content, el.id);
      if (el.type === "group") visit(el.children);
    }
  };
  visit(page.elements);
  return used;
}

export function VariablesPanel({ store }: { store: EditorStore }) {
  const doc = useEditor(store, (s) => s.doc);
  const pageIndex = useEditor(store, (s) => s.pageIndex);
  const [editing, setEditing] = useState<CustomVariable | "new" | null>(null);
  const [newName, setNewName] = useState("");
  const [showSystem, setShowSystem] = useState(false);
  const examples = useMemo(() => displayValues(doc), [doc]);
  const page = doc.pages[pageIndex] ?? doc.pages[0];
  const onPage = useMemo(() => [...pageVariables(page)].sort(([a], [b]) => a.localeCompare(b)), [page]);
  const custom = useMemo(() => new Map(doc.variables.map((v) => [v.name, v])), [doc.variables]);
  const create = (name = "") => {
    setNewName(name);
    setEditing("new");
  };

  const remove = (v: CustomVariable) => {
    const usage = variableUsage(doc, v.name);
    if (usage.tags || usage.compositions.length) {
      store.notify(
        `{${v.name}} está em uso (${[usage.tags ? `${usage.tags} etiqueta(s)` : "", usage.compositions.length ? `composição ${usage.compositions.map((c) => `{${c}}`).join(", ")}` : ""].filter(Boolean).join(" e ")}). Tire do texto antes de apagar.`
      );
      return;
    }
    store.commit({ ...doc, variables: doc.variables.filter((x) => x.name !== v.name) });
  };

  const sub = "px-4 pt-2 pb-0.5 text-[10px] font-semibold tracking-wide text-ink-400 uppercase";
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelTitle
        aside={
          <IconButton title="Nova variável" onClick={() => create()}>
            {icon(ICONS.plus)}
          </IconButton>
        }
      >
        Variáveis
      </PanelTitle>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
      <p className={sub}>Nesta página</p>
      <ul className="space-y-0.5 px-2">
        {onPage.length === 0 && <li className="px-2 py-1 text-xs text-ink-400">Nenhuma variável nesta página.</li>}
        {onPage.map(([name, ids]) => {
          const v = custom.get(name);
          const known = Boolean(v) || isSystemVariable(name);
          return (
            <li key={name} className="group flex items-center gap-1 rounded-md px-2 py-1 text-xs hover:bg-ink-50">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => store.select(ids)} title="Selecionar os itens que usam esta variável">
                <span className={`font-mono ${known ? "text-brand-700" : "text-red-700"}`}>{`{${name}}`}</span>{" "}
                <span className={`text-[10px] ${known ? "text-ink-400" : "font-semibold text-red-700"}`}>
                  {v ? SOURCE_LABEL[v.source.kind] : known ? "sistema" : "não definida"} · {ids.length} {ids.length === 1 ? "item" : "itens"}
                </span>
                <span className="block truncate text-[11px] text-ink-500">{known ? (examples[name] ?? "—") : "Crie a variável ou tire a etiqueta do texto"}</span>
              </button>
              {v && (
                <span className="opacity-0 group-hover:opacity-100">
                  <IconButton title="Editar variável" onClick={() => setEditing(v)}>
                    {icon(EDIT, "h-3.5 w-3.5")}
                  </IconButton>
                </span>
              )}
              {!known && (
                <IconButton title={`Criar {${name}}`} onClick={() => create(name)}>
                  {icon(ICONS.plus, "h-3.5 w-3.5")}
                </IconButton>
              )}
            </li>
          );
        })}
      </ul>
      <p className={sub}>Do template</p>
      <ul className="space-y-0.5 px-2">
        {doc.variables.length === 0 && (
          <li className="px-2 py-1 text-xs text-ink-400">
            Nenhuma ainda.{" "}
            <button type="button" className="font-semibold text-brand-700 hover:underline" onClick={() => create()}>
              Criar variável
            </button>
          </li>
        )}
        {doc.variables.map((v) => (
          <li key={v.name} className="group flex items-center gap-1 rounded-md px-2 py-1 text-xs hover:bg-ink-50">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setEditing(v)} title="Editar">
              <span className="font-mono text-brand-700">{`{${v.name}}`}</span> <span className="text-[10px] text-ink-400">{SOURCE_LABEL[v.source.kind]}</span>
              <span className="block truncate text-[11px] text-ink-500">{examples[v.name] ?? "—"}</span>
            </button>
            <span className="opacity-0 group-hover:opacity-100">
              <IconButton title="Apagar variável" onClick={() => remove(v)}>
                {icon(ICONS.trash, "h-3.5 w-3.5")}
              </IconButton>
            </span>
          </li>
        ))}
      </ul>
      <button type="button" className="px-4 py-1.5 text-[11px] font-semibold text-brand-700 hover:underline" onClick={() => setShowSystem((s) => !s)}>
        {showSystem ? "▾" : "▸"} Do sistema ({SYSTEM_VARIABLES.length})
      </button>
      {showSystem && (
        <ul className="space-y-0.5 px-2">
          {SYSTEM_VARIABLES.map((v) => (
            <li key={v.name} className="rounded-md px-2 py-1 text-xs">
              <span className="font-mono text-brand-700">{`{${v.name}}`}</span>
              <span className="block truncate text-[11px] text-ink-500">
                {v.label} · ex.: {v.example}
              </span>
              <input
                className="mt-0.5 w-full rounded border border-ink-200 px-1 py-0.5 text-[11px]"
                placeholder="Se vier vazia: marcar problema"
                defaultValue={doc.systemDefaults[v.name] ?? ""}
                key={`${v.name}:${doc.systemDefaults[v.name] ?? ""}`}
                title="Valor usado quando o sistema não tiver este dado (ex.: edição sem cidade). Vazio = o certificado fica com problema."
                onBlur={(e) => {
                  const value = e.target.value;
                  const next = { ...doc.systemDefaults };
                  if (value.trim() === "") delete next[v.name];
                  else next[v.name] = value;
                  if ((doc.systemDefaults[v.name] ?? "") !== (next[v.name] ?? "")) store.commit({ ...doc, systemDefaults: next });
                }}
              />
            </li>
          ))}
        </ul>
      )}
      </div>
      {editing && <VariableForm store={store} variable={editing === "new" ? null : editing} initialName={newName} onClose={() => setEditing(null)} />}
    </div>
  );
}

const EDIT = "M4 20h4L19 9l-4-4L4 16zM14 6l4 4";

function VariableForm({
  store,
  variable,
  initialName = "",
  onClose,
}: {
  store: EditorStore;
  variable: CustomVariable | null;
  /** Name of a new variable (a tag placed in the text before it existed). */
  initialName?: string;
  onClose: () => void;
}) {
  const doc = store.getState().doc;
  const [name, setName] = useState(variable?.name ?? initialName);
  const [label, setLabel] = useState(variable?.label ?? "");
  const [kind, setKind] = useState<CustomVariable["source"]["kind"]>(variable?.source.kind ?? "fixed");
  const [value, setValue] = useState(
    variable ? (variable.source.kind === "column" ? variable.source.column : variable.source.kind === "fixed" ? variable.source.value : variable.source.template) : ""
  );
  const [format, setFormat] = useState<VariableFormat>(variable?.format ?? "raw");
  const [ifEmpty, setIfEmpty] = useState<"problem" | "default">(variable?.ifEmpty.kind ?? "problem");
  const [fallback, setFallback] = useState(variable?.ifEmpty.kind === "default" ? variable.ifEmpty.value : "");

  const clean = name.trim();
  const built: CustomVariable = {
    name: clean,
    label: label.trim(),
    source: kind === "column" ? { kind, column: value.trim() } : kind === "fixed" ? { kind, value } : { kind, template: value },
    format,
    ifEmpty: ifEmpty === "default" ? { kind: "default", value: fallback } : { kind: "problem" },
  };
  const others = doc.variables.filter((v) => v.name !== variable?.name);
  let error: string | null = null;
  if (!VARIABLE_NAME.test(clean)) error = "Nome em minúsculas_com_underline, começando por letra (ex.: nome_instrutor).";
  else if (isSystemVariable(clean)) error = `{${clean}} é uma variável do sistema; escolha outro nome.`;
  else if (others.some((v) => v.name === clean)) error = `Já existe {${clean}} neste template.`;
  else if (kind === "column" && !value.trim()) error = "Informe o cabeçalho da coluna da planilha.";
  else if (kind === "composition") {
    let next = { ...doc, variables: [...others, built] };
    if (variable && variable.name !== clean) next = renameVariable({ ...doc, variables: doc.variables.map((v) => (v.name === variable.name ? built : v)) }, variable.name, clean);
    const issue = checkVariables(next).find((i) => i.code === "cycle" || (i.code === "unknown" && i.variable === clean));
    if (issue) error = issue.message.charAt(0).toUpperCase() + issue.message.slice(1);
  }

  const save = () => {
    if (error) return;
    let next: TemplateDocument;
    if (!variable) next = { ...doc, variables: [...doc.variables, built] };
    else {
      next = { ...doc, variables: doc.variables.map((v) => (v.name === variable.name ? { ...built, name: variable.name } : v)) };
      if (variable.name !== clean) next = renameVariable(next, variable.name, clean);
    }
    store.commit(next);
    onClose();
  };

  return (
    <Modal title={variable ? `Variável {${variable.name}}` : "Nova variável"} onClose={onClose}>
      <div className="space-y-4 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Nome" hint={variable && variable.name !== clean ? "As etiquetas e composições acompanham o novo nome." : "Como aparece no texto: {nome}"}>
            <input className={`${fieldClass} w-full font-mono`} value={name} onChange={(e) => setName(e.target.value.toLowerCase().replace(/\s+/g, "_"))} maxLength={40} />
          </FormField>
          <FormField label="Rótulo" hint="Nome amigável (ex.: Nome do instrutor)">
            <input className={`${fieldClass} w-full`} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} />
          </FormField>
        </div>
        <FormField label="De onde vem o valor">
          <select className={`${fieldClass} w-full`} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="fixed">Valor fixo — o mesmo em todos os certificados</option>
            <option value="column">Coluna da planilha — cada aluno, da importação</option>
            <option value="composition">Composição — junta outras variáveis e texto</option>
          </select>
        </FormField>
        {kind === "column" && (
          <FormField label="Cabeçalho da coluna" hint="Comparado sem acento, maiúsculas ou espaços. Ex.: Instrutor, CPF.">
            <input className={`${fieldClass} w-full`} value={value} onChange={(e) => setValue(e.target.value)} maxLength={200} />
          </FormField>
        )}
        {kind === "fixed" && (
          <FormField label="Valor" hint="Mudar um valor fixo exige publicar uma nova versão.">
            <input className={`${fieldClass} w-full`} value={value} onChange={(e) => setValue(e.target.value)} maxLength={2000} />
          </FormField>
        )}
        {kind === "composition" && (
          <FormField label="Texto" hint="Use {variavel} para incluir outra. Ex.: {cidade}, {data_conclusao}">
            <input className={`${fieldClass} w-full font-mono`} value={value} onChange={(e) => setValue(e.target.value)} maxLength={2000} />
          </FormField>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <FormField label="Formato">
            <select className={`${fieldClass} w-full`} value={format} onChange={(e) => setFormat(e.target.value as VariableFormat)}>
              {Object.entries(FORMATS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Se estiver vazia">
            <select className={`${fieldClass} w-full`} value={ifEmpty} onChange={(e) => setIfEmpty(e.target.value as typeof ifEmpty)}>
              <option value="problem">Marcar o certificado com problema</option>
              <option value="default">Usar um valor padrão</option>
            </select>
          </FormField>
        </div>
        {ifEmpty === "default" && (
          <FormField label="Valor padrão">
            <input className={`${fieldClass} w-full`} value={fallback} onChange={(e) => setFallback(e.target.value)} maxLength={2000} />
          </FormField>
        )}
        {error && clean && <Alert kind="error">{error}</Alert>}
        <div className="flex gap-3">
          <Button onClick={save} disabled={Boolean(error)}>
            {variable ? "Salvar" : "Criar variável"}
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
        </div>
      </div>
    </Modal>
  );
}
