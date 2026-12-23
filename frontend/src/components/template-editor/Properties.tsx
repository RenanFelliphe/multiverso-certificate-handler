"use client";

// Right column, "Editor" (docs/templates/design.md §15): properties of the
// selection, changing with its type; without a selection, a hint (paper
// size and background are in Arquivo and Inserir). Positions and sizes are
// shown in mm (the document keeps points). Its floating panels (colors,
// paragraph, Aa) are Popovers: they open beside the column, over the page,
// level with their button (the column is marked data-popover-side).

import { useRef, useState, type ReactNode } from "react";
import {
  applyBox,
  cellAt,
  childrenSpacing,
  documentColors,
  elementsSpacing,
  insertTableColumn,
  insertTableRow,
  pageDimensions,
  layoutTextElement,
  locate,
  mergeCells,
  removeTableColumn,
  removeTableRow,
  syncTableBox,
  unmergeCell,
  updateCell,
  updateElements,
  variantOf,
  type AlignMode,
  type BoxLook,
  type Element,
  type GroupElement,
  type Fill,
  type ImageFit,
  type Page,
  type Spacing,
  type StackAxis,
  type TextBox,
  type TextWrap,
  type Stroke,
  type TableCell,
  type TableElement,
  type TextContent,
  type TextStyle,
} from "@certificados/template-engine";
import { Button } from "@/components/ui";
import {
  alignInGroup,
  alignSelection,
  distributeInGroup,
  distributeSelection,
  fixBox,
  groupSelection,
  stackInGroup,
  stackSelection,
  ungroupSelection,
  withTextBox,
  wrapImage,
  wrapToContent,
} from "./actions";
import { ColorPicker } from "./ColorPicker";
import { AssetPicker, FontUploadDialog } from "./dialogs";
import { PanelTitle } from "./panels";
import { Popover } from "./Popover";
import { cssFamily, resources } from "./resources";
import { AlignIcon } from "./FormatBar";
import { applyWholeStyle, changeCase, type CaseMode } from "./richText";
import { useEditor, type EditorStore } from "./store";
import { displayValues } from "./useLayout";
import { useResourcesVersion } from "./useLayout";

const MM_PER_PT = 25.4 / 72;
const toMm = (pt: number) => Math.round(pt * MM_PER_PT * 10) / 10;
const toPt = (mm: number) => Math.round((mm / MM_PER_PT) * 1000) / 1000;

function NumField({
  label,
  value,
  onChange,
  step = 1,
  min,
  max,
  suffix,
  disabled,
  presets,
}: {
  label: string;
  /** null = no single value (e.g. different gaps): the field shows "—". */
  value: number | null;
  onChange: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  disabled?: boolean;
  /** Common values, in a dropdown next to the field (typing any value still works). */
  presets?: readonly number[];
}) {
  // what is being typed; null = shows the value
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (value === null ? "" : String(value));
  const commit = (raw: string) => {
    const n = Number(raw.replace(",", "."));
    if (!Number.isFinite(n) || raw.trim() === "") return;
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    if (clamped !== value) onChange(clamped);
  };
  return (
    <label className="block min-w-0">
      <span className="block text-[10px] font-semibold text-ink-400">{label}</span>
      <span className="flex items-center rounded-lg border border-ink-200 bg-white focus-within:border-brand-400">
        <input
          type="text"
          inputMode="decimal"
          disabled={disabled}
          className="w-full min-w-0 rounded-lg bg-transparent px-2 py-1 text-xs tabular-nums outline-none disabled:text-ink-300"
          value={text}
          placeholder={value === null ? "—" : undefined}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => {
            commit(e.target.value);
            setDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              commit((e.target as HTMLInputElement).value);
              setDraft(null);
            }
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const delta = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              const next = Math.round((Number(text.replace(",", ".")) + delta) * 1000) / 1000;
              setDraft(null);
              commit(String(next));
            }
          }}
        />
        {suffix && <span className="pr-2 text-[10px] text-ink-400">{suffix}</span>}
        {presets && (
          <span className="relative flex shrink-0 items-center self-stretch border-l border-ink-200 text-ink-500 hover:bg-ink-50 hover:text-ink-800">
            <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute left-1/2 h-3.5 w-3.5 -translate-x-1/2" fill="none" stroke="currentColor" strokeWidth={2.2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
            </svg>
            <select
              aria-label={`${label}: valores comuns`}
              title="Valores comuns"
              disabled={disabled}
              value={value !== null && presets.includes(value) ? String(value) : ""}
              onChange={(e) => {
                if (!e.target.value) return;
                setDraft(null);
                onChange(Number(e.target.value));
              }}
              className="h-full w-6 cursor-pointer appearance-none rounded-r-lg bg-transparent text-transparent outline-none disabled:cursor-not-allowed"
            >
              <option value="" disabled hidden>
                {value}
              </option>
              {presets.map((p) => (
                <option key={p} value={p} className="text-ink-800">
                  {String(p).replace(".", ",")} {suffix}
                </option>
              ))}
            </select>
          </span>
        )}
      </span>
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-b border-ink-100 pb-3">
      <PanelTitle>{title}</PanelTitle>
      <div className="space-y-2 px-3">{children}</div>
    </div>
  );
}

const selectClass = "w-full rounded-lg border border-ink-200 bg-white px-2 py-1 text-xs";
const toggleClass = (active: boolean) =>
  `h-7 flex-1 rounded-md border text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
    active ? "border-brand-500 bg-brand-50 text-brand-800" : "border-ink-200 text-ink-600 hover:bg-ink-50"
  }`;

export function PropertiesPanel({ store }: { store: EditorStore }) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const doc = useEditor(store, (s) => s.doc);
  const pageIndex = useEditor(store, (s) => s.pageIndex);
  const selection = useEditor(store, (s) => s.selection);
  const tableCell = useEditor(store, (s) => s.tableCell);
  useResourcesVersion();
  const page = doc.pages[pageIndex];

  if (selection.length === 0) return <PageProperties />;
  if (selection.length > 1) return <MultiProperties store={store} page={page} selection={selection} />;

  const found = locate(page.elements, selection[0]);
  if (!found) return null;
  const el = found.element;
  const update = (fn: (el: Element) => Element, key?: string) =>
    store.commitPage((p) => updateElements(p, [el.id], fn), key ? { coalesce: `${key}:${el.id}` } : {});
  const colors = documentColors(doc);
  const ctx = { fonts: resources.provider, values: displayValues(doc) };

  return (
    <div className="text-xs">
      <Section title="Alinhar na página">
        <AlignButtons onAlign={(mode) => alignSelection(store, mode)} />
      </Section>

      <Section title="Posição e tamanho">
        <div className="grid grid-cols-2 gap-2">
          <NumField label="X" suffix="mm" value={toMm(el.x)} step={0.5} onChange={(v) => update((x) => ({ ...x, x: toPt(v) }), "x")} disabled={el.locked} />
          <NumField label="Y" suffix="mm" value={toMm(el.y)} step={0.5} onChange={(v) => update((x) => ({ ...x, y: toPt(v) }), "y")} disabled={el.locked} />
          {el.type !== "table" && (
            <div className="col-span-2 flex items-end gap-1">
              <div className="min-w-0 flex-1">
                <NumField label="Largura" suffix="mm" min={0.4} value={toMm(el.width)} step={0.5} onChange={(v) => update((x) => resizeTo(x, toPt(v), null), "w")} disabled={el.locked} />
              </div>
              {(el.type === "image" || el.type === "polygon") && (
                <AspectLock on={el.keepAspect} onChange={(keepAspect) => update((x) => ({ ...x, keepAspect }) as Element)} />
              )}
              <div className="min-w-0 flex-1">
                <NumField label="Altura" suffix="mm" min={0} value={toMm(el.height)} step={0.5} onChange={(v) => update((x) => resizeTo(x, null, toPt(v)), "h")} disabled={el.locked} />
              </div>
            </div>
          )}
          <NumField label="Rotação" suffix="°" value={el.rotation} min={-360} max={360} onChange={(v) => update((x) => ({ ...x, rotation: v }), "rot")} disabled={el.locked} />
          <NumField label="Opacidade" suffix="%" value={Math.round(el.opacity * 100)} min={0} max={100} step={5} onChange={(v) => update((x) => ({ ...x, opacity: v / 100 }), "op")} />
        </div>
      </Section>

      {el.type === "group" && <GroupSection store={store} group={el} onChange={(patch, key) => update((x) => ({ ...x, ...patch }) as Element, key)} onWrap={() => wrapToContent(store, el.id, ctx)} />}

      {(el.type === "text" || el.type === "group") && (
        <BoxLookSection look={el} colors={colors} onChange={(patch, key) => update((x) => ({ ...x, ...patch }) as Element, key)} />
      )}

      {el.type === "text" && (
        <>
          <Section title="Layout">
            <BoxField box={el.box} onChange={(box) => update((x) => withTextBox(x as typeof el, box, pageDimensions(doc).width, ctx), "box")} />
            {el.box !== "auto" && <WrapField wrap={el.wrap} onChange={(wrap) => update((x) => ({ ...(x as typeof el), wrap }), "wrap")} />}
            {el.box === "fixed" && !el.fitText && (
              <WrapButton hint="Ajustar caixa: a caixa envolve o texto agora (continua com tamanho fixo)" onClick={() => wrapToContent(store, el.id, ctx)} />
            )}
          </Section>
          <TextFormatting store={store} el={el} colors={colors} onWhole={(fn, key) => update((x) => fn(x as typeof el), key)}>
            <ParagraphControls content={el} onChange={(content, key) => update((x) => ({ ...x, ...content }) as Element, key)} />
          </TextFormatting>
        </>
      )}

      {el.type === "image" && <ImageSection el={el} onChange={(patch) => update((x) => ({ ...x, ...patch }) as Element)} />}

      {el.type === "line" && (
        <Section title="Linha">
          <StrokeFields stroke={el.stroke} colors={colors} required onChange={(stroke) => update((x) => ({ ...x, stroke: stroke! }) as Element, "stroke")} />
        </Section>
      )}

      {(el.type === "ellipse" || el.type === "polygon") && (
        <Section title={el.type === "ellipse" ? "Elipse" : "Polígono"}>
          {el.type === "polygon" && (
            <div className="grid grid-cols-2 gap-2">
              <NumField label="Número de lados" value={el.sides} min={3} max={20} onChange={(v) => update((x) => ({ ...x, sides: Math.round(v) }) as Element)} />
              {el.sides === 4 && (
                <NumField label="Arredondamento" suffix="pt" min={0} max={1000} value={el.radius ?? 0} onChange={(radius) => update((x) => ({ ...x, radius: radius || undefined }) as Element, "radius")} />
              )}
            </div>
          )}
          {el.type === "ellipse" && (
            <Button variant="ghost" onClick={() => update((x) => ({ ...x, height: x.width }))}>
              Tornar círculo
            </Button>
          )}
          <StrokeFields
            lead={<FillField fill={el.fill} colors={colors} onChange={(fill) => update((x) => ({ ...x, fill }) as Element, "fill")} />}
            stroke={el.stroke}
            colors={colors}
            onChange={(stroke) => update((x) => ({ ...x, stroke }) as Element, "stroke")}
          />
        </Section>
      )}

      {el.type === "table" && (
        <TableSection
          table={el}
          range={tableCell?.tableId === el.id ? tableCell.range : null}
          colors={colors}
          store={store}
          onChange={(fn, key) => update((x) => syncTableBox(fn(x as TableElement)), key)}
        />
      )}
    </div>
  );
}

/** Keep proportion (image, polygon): a chain between width and height, linked when on. */
function AspectLock({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const title = on ? "Proporção mantida ao redimensionar (Shift inverte): clique para soltar" : "Manter proporção ao redimensionar";
  return (
    <button
      type="button"
      title={title}
      aria-label="Manter proporção"
      aria-pressed={on}
      onClick={() => onChange(!on)}
      className={`flex h-[26px] w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
        on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 text-ink-400 hover:bg-ink-50 hover:text-ink-700"
      }`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        {on ? (
          <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
        ) : (
          <path d="M9 17H7A5 5 0 0 1 7 7h2M15 7h2a5 5 0 0 1 0 10h-2" />
        )}
      </svg>
    </button>
  );
}

function resizeTo(el: Element, width: number | null, height: number | null): Element {
  const w = width ?? el.width;
  let h = height ?? el.height;
  if ((el.type === "image" || el.type === "polygon") && el.keepAspect && el.width > 0) {
    if (width !== null) h = (el.height * w) / el.width;
    else if (height !== null && el.height > 0) return { ...el, width: (el.width * h) / el.height, height: h };
  }
  if (el.type === "line") {
    const sx = el.width > 0 ? w / el.width : 1;
    const sy = el.height > 0 ? h / el.height : 1;
    return { ...el, width: w, height: h, from: { x: el.from.x * sx, y: el.from.y * sy }, to: { x: el.to.x * sx, y: el.to.y * sy } };
  }
  // a group only moves its edges (its items stay)
  if (el.type === "group") return fixBox(applyBox(el, { x: el.x, y: el.y, width: w, height: h, rotation: el.rotation }));
  return fixBox({ ...el, width: w, height: h }, height === null);
}

function AlignButtons({ onAlign, label, disabled }: { onAlign: (mode: AlignMode) => void; label?: string; disabled?: boolean }) {
  const modes = [
    ["left", "Alinhar à esquerda", "M4 4v16M8 8h10M8 16h6"],
    ["hcenter", "Centralizar na horizontal", "M12 4v16M6 8h12M8 16h8"],
    ["right", "Alinhar à direita", "M20 4v16M6 8h10M10 16h6"],
    ["top", "Alinhar ao topo", "M4 4h16M8 8v10M16 8v6"],
    ["vcenter", "Centralizar na vertical", "M4 12h16M8 6v12M16 8v8"],
    ["bottom", "Alinhar à base", "M4 20h16M8 6v10M16 10v6"],
  ] as const;
  return (
    <div>
      {label && <span className="block text-[10px] font-semibold text-ink-400">{label}</span>}
      <div className="mt-0.5 flex gap-1">
        {modes.map(([mode, title, d]) => (
          <button
            key={mode}
            type="button"
            title={title}
            aria-label={title}
            disabled={disabled}
            onClick={() => onAlign(mode)}
            className="flex h-7 flex-1 items-center justify-center rounded-md border border-ink-200 text-ink-600 hover:bg-ink-50 disabled:cursor-not-allowed disabled:opacity-30"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d={d} />
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Several items selected: the same arrangement as a group's (aligned to
 * each other, spaced, distributed) without grouping them.
 */
function MultiProperties({ store, page, selection }: { store: EditorStore; page: Page; selection: string[] }) {
  const visible = selection.filter((id) => !locate(page.elements, id)?.element.hidden).length;
  return (
    <div className="text-xs">
      <Section title={`${selection.length} itens selecionados`}>
        <ItemsArrangement
          alignLabel="Alinhar itens entre si"
          count={visible}
          spacing={elementsSpacing(page, selection)}
          onAlign={(mode) => alignSelection(store, mode)}
          onStack={(axis, gap) => stackSelection(store, axis, gap)}
          onDistribute={(axis) => distributeSelection(store, axis)}
        />
        <Button variant="secondary" onClick={() => groupSelection(store)}>
          Agrupar (Ctrl+G)
        </Button>
      </Section>
    </div>
  );
}

// ---------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------

function PageProperties() {
  return <p className="px-3 pt-3 text-[11px] text-ink-400">Selecione um item na página para ver as propriedades dele.</p>;
}

// ---------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------

export function FontSelect({ family, onChange }: { family: string; onChange: (family: string) => void }) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const [uploading, setUploading] = useState(false);
  const families = resources.fontFamilies;
  const known = resources.familyOf(family);
  return (
    <div className="flex gap-1">
      <select
        aria-label="Fonte"
        className={selectClass}
        style={{ fontFamily: `"${cssFamily(family)}"` }}
        value={known?.family ?? family}
        onFocus={() => families.forEach((f) => void resources.ensureFonts([{ family: f.family, variant: "regular" }]))}
        onChange={(e) => {
          if (e.target.value === "__upload") return setUploading(true);
          void resources.ensureFamily(e.target.value);
          onChange(e.target.value);
        }}
      >
        {!known && <option value={family}>{family} (não cadastrada)</option>}
        {families
          .filter((f) => f.active || f.family === known?.family)
          .map((f) => (
            <option key={f.id} value={f.family} style={{ fontFamily: `"${cssFamily(f.family)}"` }}>
              {f.family}
              {f.active ? "" : " (desativada)"}
            </option>
          ))}
        <option value="__upload">+ Adicionar fonte…</option>
      </select>
      {uploading && (
        <FontUploadDialog
          onClose={() => setUploading(false)}
          onDone={(name) => {
            setUploading(false);
            void resources.ensureFamily(name);
            onChange(name);
          }}
        />
      )}
    </div>
  );
}

/**
 * Formatting of a text element: the selected stretch while editing with a
 * selection, otherwise the whole text. The floating bar over the text in
 * edition does the same for the selection; both read the same content.
 */
function TextFormatting({
  store,
  el,
  colors,
  onWhole,
  children,
}: {
  store: EditorStore;
  children?: ReactNode;
  el: Extract<Element, { type: "text" }>;
  colors: string[];
  onWhole: (fn: (el: Extract<Element, { type: "text" }>) => Element, key?: string) => void;
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const editing = useEditor(store, (s) => (s.textEditing?.elementId === el.id ? s.textEditing : null));
  const doc = useEditor(store, (s) => s.doc);
  const stretch = editing && !editing.empty ? editing : null;
  // the size the text takes in the box (variable size)
  const scale = el.fitText ? layoutTextElement(el, { fonts: resources.provider, values: displayValues(doc) }).scale : 1;
  return (
    <TextStyleSection
      title={stretch ? "Texto — trecho selecionado" : "Texto"}
      style={stretch ? stretch.style : el.style}
      fit={{
        on: Boolean(el.fitText),
        scale,
        onToggle: () => onWhole((x) => ({ ...x, fitText: !x.fitText, box: "fixed" })),
      }}
      colors={colors}
      onChange={(style, key) => (stretch ? stretch.apply(style) : onWhole((x) => applyWholeStyle(x, style), key))}
      extra={<CaseButton disabled={Boolean(editing)} onPick={(mode) => onWhole((x) => changeCase(x, mode))} />}
    >
      {children}
    </TextStyleSection>
  );
}

const CASE_OPTIONS: { mode: CaseMode; label: string; sample: string }[] = [
  { mode: "lower", label: "Tudo minúsculo", sample: "aa" },
  { mode: "upper", label: "Tudo maiúsculo", sample: "AA" },
  { mode: "words", label: "Primeira letra de cada palavra", sample: "Aa Aa" },
  { mode: "sentence", label: "Primeira letra do parágrafo", sample: "Aa aa" },
];

/**
 * Quick case change of the whole text (the typed text: variables keep
 * their own format). Not while the text is being edited in place — the
 * editor there holds its own copy of the text.
 */
function CaseButton({ disabled, onPick }: { disabled: boolean; onPick: (mode: CaseMode) => void }) {
  return (
    <PopoverButton
      label="Maiúsculas e minúsculas"
      hint={disabled ? "Maiúsculas e minúsculas: saia da edição do texto para usar" : undefined}
      disabled={disabled}
      className="h-7 flex-1"
      icon={<span className="text-xs font-semibold">Aa</span>}
    >
      <div className="space-y-0.5">
        {CASE_OPTIONS.map((o) => (
          <button key={o.mode} type="button" data-close className={optionClass(false)} onClick={() => onPick(o.mode)}>
            <span className="w-9 shrink-0 text-[11px] font-semibold text-ink-400">{o.sample}</span>
            {o.label}
          </button>
        ))}
      </div>
    </PopoverButton>
  );
}

/** While a table cell is being edited: the formatting of the selected stretch. */
function CellStretchSection({ store, tableId, colors }: { store: EditorStore; tableId: string; colors: string[] }) {
  const editing = useEditor(store, (s) => (s.textEditing?.elementId === tableId ? s.textEditing : null));
  if (!editing) return null;
  if (editing.empty) {
    return (
      <Section title="Texto da célula">
        <p className="text-[11px] text-ink-400">Selecione um trecho para formatá-lo.</p>
      </Section>
    );
  }
  return (
    <TextStyleSection title="Texto da célula — trecho selecionado" style={editing.style} colors={colors} onChange={(style) => editing.apply(style)} />
  );
}

/** Variable size: the text grows and shrinks with its box (an icon by the size field). */
function FitToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const title = on ? "Tamanho variável: o texto acompanha o tamanho da caixa. Clique para voltar ao tamanho fixo" : "Tamanho variável: o texto aumenta e diminui com a caixa";
  return (
    <button
      type="button"
      title={title}
      aria-label="Tamanho variável"
      aria-pressed={on}
      onClick={onToggle}
      className={`flex h-[26px] w-7 shrink-0 items-center justify-center rounded-md border transition-colors ${
        on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-ink-200 text-ink-500 hover:bg-ink-50 hover:text-ink-800"
      }`}
    >
      <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 3h6M3 3v6M21 21h-6M21 21v-6M8 16l3-8 3 8M9.2 13h3.6" />
      </svg>
    </button>
  );
}

/** Common font sizes (the field still takes any size from 1 to 400 pt). */
const FONT_SIZES = [8, 10, 12, 14, 16, 18, 24, 36, 48, 72] as const;

function TextStyleSection({
  title,
  hint,
  children,
  extra,
  fit,
  style,
  colors,
  onChange,
}: {
  title: string;
  hint?: string;
  style: TextStyle;
  colors: string[];
  onChange: (style: Partial<TextStyle>, key?: string) => void;
  children?: ReactNode;
  /** Extra button at the end of the bold/italic/underline/strike row. */
  extra?: ReactNode;
  /** Variable size (text elements): the size follows the box. */
  fit?: { on: boolean; scale: number; onToggle: () => void };
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const family = resources.familyOf(style.fontFamily);
  const has = (bold: boolean, italic: boolean) => Boolean(family?.variants[variantOf(bold, italic)]);
  return (
    <Section title={title}>
      <FontSelect
        family={style.fontFamily}
        onChange={(fontFamily) => {
          const f = resources.familyOf(fontFamily);
          // keep only the styles the new family has
          const bold = style.bold && Boolean(f?.variants[variantOf(true, style.italic)]);
          const italic = style.italic && Boolean(f?.variants[variantOf(bold, true)]);
          onChange({ fontFamily, bold, italic });
        }}
      />
      <div className="grid grid-cols-2 gap-2">
        <div className="flex min-w-0 items-end gap-1">
          <div className="min-w-0 flex-1">
            {fit?.on ? (
              // the size comes from the box: shows the one in use
              <NumField label="Tamanho" suffix="pt" value={Math.round(style.fontSize * fit.scale * 10) / 10} disabled onChange={() => {}} />
            ) : (
              <NumField label="Tamanho" suffix="pt" value={style.fontSize} min={1} max={400} step={0.5} presets={FONT_SIZES} onChange={(fontSize) => onChange({ fontSize }, "size")} />
            )}
          </div>
          {fit && <FitToggle on={fit.on} onToggle={fit.onToggle} />}
        </div>
        <div className="min-w-0">
          <span className="block text-[10px] font-semibold text-ink-400">Cor</span>
          <ColorPicker label="Cor do texto" color={style.color} templateColors={colors} onChange={(color) => color && onChange({ color }, "color")} />
        </div>
      </div>
      <div className="flex gap-1">
        <button type="button" className={`${toggleClass(style.bold)} font-bold`} disabled={!style.bold && !has(true, style.italic)} onClick={() => onChange({ bold: !style.bold })} title="Negrito">
          B
        </button>
        <button type="button" className={`${toggleClass(style.italic)} italic`} disabled={!style.italic && !has(style.bold, true)} onClick={() => onChange({ italic: !style.italic })} title="Itálico">
          I
        </button>
        <button type="button" className={`${toggleClass(style.underline)} underline`} onClick={() => onChange({ underline: !style.underline })} title="Sublinhado">
          U
        </button>
        <button type="button" className={`${toggleClass(style.strike)} line-through`} onClick={() => onChange({ strike: !style.strike })} title="Tachado">
          S
        </button>
        {extra}
      </div>
      {family && (!family.variants.bold || !family.variants.italic) && (
        <p className="text-[11px] text-ink-400">{family.family} não tem {[!family.variants.bold && "negrito", !family.variants.italic && "itálico"].filter(Boolean).join(" nem ")}: o botão fica desativado.</p>
      )}
      {children}
      {hint && <p className="text-[11px] text-ink-400">{hint}</p>}
    </Section>
  );
}

/**
 * A button of the paragraph grid that opens a small popover (a Popover:
 * beside the column, level with the button, following the panel's
 * scroll). A click outside, Escape or an option marked `data-close` closes
 * it; a typed value is kept.
 */
function PopoverButton({
  label,
  icon,
  children,
  className = "h-8",
  disabled,
  hint,
}: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  /** Size of the trigger (a grid cell by default). */
  className?: string;
  disabled?: boolean;
  /** Tooltip when it differs from the label (e.g. why it is disabled). */
  hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);

  const close = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement && popover.current?.contains(active)) active.blur();
    setOpen(false);
  };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        title={hint ?? label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? close() : setOpen(true))}
        className={`${className} flex items-center justify-center gap-0.5 rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
          open ? "border-brand-500 bg-brand-50 text-brand-800" : "border-ink-200 text-ink-600 hover:bg-ink-50"
        }`}
      >
        {icon}
        <svg aria-hidden viewBox="0 0 24 24" className="h-2.5 w-2.5 opacity-60" fill="none" stroke="currentColor" strokeWidth={3}>
          <path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <Popover anchor={trigger} label={label} onClose={() => setOpen(false)} className="w-58 p-2.5 text-xs">
          <div ref={popover} onClick={(e) => (e.target as HTMLElement).closest("[data-close]") && close()}>
            <span className="mb-1.5 block text-[10px] font-semibold text-ink-400">{label}</span>
            {children}
          </div>
        </Popover>
      )}
    </>
  );
}

const ALIGN_LABELS = { left: "Esquerda", center: "Centralizado", right: "Direita", justify: "Justificado" } as const;
const VALIGN_LABELS = { top: "Topo", middle: "Meio", bottom: "Base" } as const;

function VAlignIcon({ align }: { align: keyof typeof VALIGN_LABELS }) {
  const y = { top: 7, middle: 12, bottom: 17 }[align];
  const edge = { top: "M4 3h16", middle: "", bottom: "M4 21h16" }[align];
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
      {edge && <path d={edge} />}
      <path d={`M7 ${y - 2}h10M9 ${y + 2}h6`} />
      {align === "middle" && <path d="M4 3h16M4 21h16" opacity={0.35} />}
    </svg>
  );
}

function IndentIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 5h9M11 10h9M4 15h16M4 20h16M4 5l3 2.5L4 10" />
    </svg>
  );
}

function SpacingIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 6h10M10 12h10M10 18h10M5 4v16M3 6l2-2 2 2M3 18l2 2 2-2" />
    </svg>
  );
}

const optionClass = (active: boolean) =>
  `flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs font-medium transition-colors ${
    active ? "bg-brand-50 text-brand-800" : "text-ink-700 hover:bg-ink-50"
  }`;

/**
 * Paragraph properties, applied to every paragraph of the content: a grid
 * of four buttons (horizontal and vertical alignment, indents, spacing),
 * each opening a small popover.
 */
function ParagraphControls({ content, onChange }: { content: TextContent; onChange: (content: Partial<TextContent>, key?: string) => void }) {
  const p = content.paragraphs[0];
  const setAll = (patch: Partial<TextContent["paragraphs"][number]>, key?: string) =>
    onChange({ paragraphs: content.paragraphs.map((x) => ({ ...x, ...patch })) }, key);
  const align = content.paragraphs.every((x) => x.align === p.align) ? p.align : null;
  return (
    <div className="grid grid-cols-4 gap-1">
      <PopoverButton label="Alinhamento horizontal" icon={<AlignIcon align={align ?? "left"} />}>
        <div className="grid grid-cols-2 gap-1">
          {(["left", "center", "right", "justify"] as const).map((a) => (
            <button key={a} type="button" aria-pressed={align === a} className={optionClass(align === a)} data-close onClick={() => setAll({ align: a })}>
              <AlignIcon align={a} />
              {ALIGN_LABELS[a]}
            </button>
          ))}
        </div>
      </PopoverButton>
      <PopoverButton label="Alinhamento vertical" icon={<VAlignIcon align={content.verticalAlign} />}>
        <div className="space-y-0.5">
          {(["top", "middle", "bottom"] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={content.verticalAlign === v}
              className={optionClass(content.verticalAlign === v)}
              data-close
              onClick={() => onChange({ verticalAlign: v })}
            >
              <VAlignIcon align={v} />
              {VALIGN_LABELS[v]}
            </button>
          ))}
        </div>
      </PopoverButton>
      <PopoverButton label="Recuo" icon={<IndentIcon />}>
        <div className="grid grid-cols-2 gap-2">
          <NumField label="1ª linha" suffix="mm" value={toMm(p.indentFirstLine)} step={0.5} onChange={(v) => setAll({ indentFirstLine: toPt(v) }, "indent1")} />
          <NumField label="Esquerdo" suffix="mm" min={0} value={toMm(p.indentLeft)} step={0.5} onChange={(v) => setAll({ indentLeft: toPt(v) }, "indentL")} />
        </div>
      </PopoverButton>
      <PopoverButton label="Espaçamento" icon={<SpacingIcon />}>
        <div className="grid grid-cols-2 gap-2">
          <NumField label="Entre linhas" suffix="×" min={0.5} max={5} step={0.05} value={p.lineHeight} onChange={(lineHeight) => setAll({ lineHeight }, "lh")} />
          <NumField label="Entre parágrafos" suffix="pt" min={0} value={p.spaceAfter} onChange={(spaceAfter) => setAll({ spaceAfter }, "space")} />
          <NumField label="Entre letras" suffix="pt" min={-50} max={200} step={0.1} value={p.letterSpacing ?? 0} onChange={(letterSpacing) => setAll({ letterSpacing }, "ls")} />
          <NumField label="Entre palavras" suffix="pt" min={-50} max={200} step={0.5} value={p.wordSpacing ?? 0} onChange={(wordSpacing) => setAll({ wordSpacing }, "ws")} />
        </div>
      </PopoverButton>
    </div>
  );
}

const BOX_OPTIONS: { value: TextBox; label: string; hint: string; icon: string }[] = [
  {
    value: "auto",
    label: "Largura automática",
    hint: "Largura automática: a caixa acompanha o texto, sem quebrar a linha (até a largura da página)",
    icon: "M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3",
  },
  {
    value: "autoHeight",
    label: "Altura automática",
    hint: "Altura automática: a largura fica, o texto quebra a linha e a altura acompanha",
    icon: "M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3",
  },
  {
    value: "fixed",
    label: "Tamanho fixo",
    hint: "Tamanho fixo: a caixa mantém o tamanho e o texto quebra a linha dentro dela",
    icon: "M4 4h16v16H4zM9 9h6v6H9z",
  },
];
const WRAP_OPTIONS: { value: TextWrap; label: string; hint: string }[] = [
  { value: "word", label: "Palavra", hint: "Quebra entre palavras (uma palavra maior que a caixa sai dela)" },
  { value: "char", label: "Letra", hint: "Quebra em qualquer letra, até no meio da palavra" },
];

/** How the text box sizes itself. The font size never changes (design §9.3). */
function BoxField({ box, onChange }: { box: TextBox; onChange: (box: TextBox) => void }) {
  return (
    <div className="flex gap-1" role="group" aria-label="Tamanho da caixa">
      {BOX_OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.hint}
          aria-label={o.label}
          aria-pressed={box === o.value}
          className={`${toggleClass(box === o.value)} flex items-center justify-center`}
          onClick={() => onChange(o.value)}
        >
          {toolIcon(o.icon)}
        </button>
      ))}
    </div>
  );
}

/** Where a fixed box breaks lines. */
function WrapField({ wrap, onChange }: { wrap: TextWrap; onChange: (wrap: TextWrap) => void }) {
  return (
    <div>
      <span className="block text-[10px] font-semibold text-ink-400">Quebra de linha</span>
      <div className="mt-0.5 flex gap-1" role="group" aria-label="Quebra de linha">
        {WRAP_OPTIONS.map((o) => (
          <button key={o.value} type="button" title={o.hint} aria-pressed={wrap === o.value} className={toggleClass(wrap === o.value)} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------
// Group and box look
// ---------------------------------------------------------------------

/** Ajustar caixa: one-off, the box wraps its content (its mode stays). */
function WrapButton({ hint, onClick, compact = false }: { hint: string; onClick: () => void; compact?: boolean }) {
  const icon = toolIcon("M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z");
  if (compact) {
    return (
      <button type="button" title={hint} aria-label="Ajustar caixa" onClick={onClick} className="flex h-[26px] w-7 shrink-0 items-center justify-center rounded-md border border-ink-200 text-ink-500 hover:bg-ink-50 hover:text-ink-800">
        {icon}
      </button>
    );
  }
  return (
    <button type="button" title={hint} onClick={onClick} className={boxActionClass(false)}>
      {icon}
      Ajustar caixa
    </button>
  );
}

/** A button of the box's actions (Ajustar caixa, Recortar conteúdo): side by side, the label wraps in a narrow column. */
const boxActionClass = (active: boolean) =>
  `flex min-h-7 w-full flex-1 items-center justify-center gap-1.5 rounded-md border px-1.5 py-1 text-center text-xs leading-tight font-semibold transition-colors ${
    active ? "border-brand-500 bg-brand-50 text-brand-800" : "border-ink-200 text-ink-600 hover:bg-ink-50"
  }`;

/**
 * Recortar conteúdo (`clip`): what passes the box doesn't show, in the PDF
 * either. Only offered where the content can pass the box and that is
 * allowed — a group with a fixed box (a text that passes its box is an
 * error to fix, see design §9.5).
 */
function ClipButton({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={on ? "Recortar conteúdo: ligado — o que passa da caixa não aparece (nem no PDF). Clique para desligar" : "Recortar conteúdo: o que passar da caixa não aparece (nem no PDF)"}
      className={boxActionClass(on)}
      onClick={() => onChange(!on)}
    >
      {toolIcon("M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13")}
      Recortar conteúdo
    </button>
  );
}

const GROUP_BOX_OPTIONS: { value: GroupElement["box"]; label: string; hint: string; icon: string }[] = [
  {
    value: "auto",
    label: "Ajustar ao conteúdo",
    hint: "Ajustar ao conteúdo: a caixa do grupo sempre envolve os itens (mais a margem interna), e no PDF acompanha o tamanho real dos textos",
    icon: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 9h6v6H9z",
  },
  { value: "fixed", label: "Tamanho fixo", hint: "Tamanho fixo: a caixa mantém o tamanho; o que passar dela pode ser cortado", icon: "M4 4h16v16H4zM9 9h6v6H9z" },
];

/** Default gap when lining items up without one (pt). */
const DEFAULT_GAP = 8;

/**
 * The group editor: how its box sizes itself, its items aligned to it
 * and spaced (side by side or stacked, a gap apart, or distributed), and
 * ungrouping.
 */
function GroupSection({
  store,
  group,
  onChange,
  onWrap,
}: {
  store: EditorStore;
  group: GroupElement;
  onChange: (patch: Partial<GroupElement>, key?: string) => void;
  onWrap: () => void;
}) {
  return (
    <Section title={`Grupo (${group.children.length} ${group.children.length === 1 ? "item" : "itens"})`}>
      <div>
        <span className="block text-[10px] font-semibold text-ink-400">Layout</span>
        <div className="mt-0.5 flex gap-1" role="group" aria-label="Tamanho do grupo">
          {GROUP_BOX_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              title={o.hint}
              aria-label={o.label}
              aria-pressed={group.box === o.value}
              className={`${toggleClass(group.box === o.value)} flex items-center justify-center gap-1.5`}
              // wrapping its items, nothing passes the box: the cut goes (it would only hide in the corners)
              onClick={() => onChange(o.value === "auto" ? { box: o.value, clip: undefined } : { box: o.value })}
            >
              {toolIcon(o.icon)}
              <span className="text-[11px]">{o.value === "auto" ? "Conteúdo" : "Fixo"}</span>
            </button>
          ))}
        </div>
        {/* only a fixed box can be smaller than its items: both actions are about that */}
        {group.box === "fixed" && (
          <div className="mt-1 flex gap-1">
            <WrapButton hint="Ajustar caixa: a caixa envolve os itens agora, uma vez (continua com tamanho fixo)" onClick={onWrap} />
            <ClipButton on={Boolean(group.clip)} onChange={(clip) => onChange({ clip: clip || undefined })} />
          </div>
        )}
      </div>

      <ItemsArrangement
        alignLabel={group.box === "auto" ? "Alinhar itens entre si" : "Alinhar itens na caixa do grupo"}
        count={group.children.filter((c) => !c.hidden).length}
        spacing={childrenSpacing(group)}
        disabled={group.locked}
        onAlign={(mode) => alignInGroup(store, mode)}
        onStack={(axis, gap) => stackInGroup(store, axis, gap)}
        onDistribute={(axis) => distributeInGroup(store, axis)}
      />
      <Button variant="secondary" onClick={() => ungroupSelection(store)}>
        Desagrupar
      </Button>
    </Section>
  );
}

/**
 * Alinhar itens entre si, espaçamento entre itens (lado a lado ou
 * empilhados, um espaço entre eles) e distribuir: the same controls for
 * the items of a group and for several items selected without grouping
 * them (MultiProperties).
 */
function ItemsArrangement({
  alignLabel,
  count,
  spacing,
  disabled = false,
  onAlign,
  onStack,
  onDistribute,
}: {
  alignLabel: string;
  /** Visible items taking part. */
  count: number;
  spacing: Spacing | null;
  disabled?: boolean;
  onAlign: (mode: AlignMode) => void;
  onStack: (axis: StackAxis, gap: number) => void;
  onDistribute: (axis: StackAxis) => void;
}) {
  const axis = spacing?.axis ?? "horizontal";
  const gap = spacing?.gap ?? null;
  const stack = (a: StackAxis) => onStack(a, spacing?.gap ?? DEFAULT_GAP);
  return (
    <>
      <AlignButtons label={alignLabel} disabled={disabled} onAlign={onAlign} />

      <div>
        <span className="block text-[10px] font-semibold text-ink-400">Espaçamento entre itens</span>
        <div className="mt-0.5 flex items-end gap-1">
          <button
            type="button"
            title="Lado a lado: um depois do outro, na horizontal"
            aria-label="Lado a lado"
            aria-pressed={spacing?.axis === "horizontal"}
            disabled={disabled || count < 2}
            className={`${toggleClass(spacing?.axis === "horizontal")} flex items-center justify-center`}
            onClick={() => stack("horizontal")}
          >
            {toolIcon("M3 6h6v12H3zM15 6h6v12h-6zM11 12h2")}
          </button>
          <button
            type="button"
            title="Empilhados: um embaixo do outro, na vertical"
            aria-label="Empilhados"
            aria-pressed={spacing?.axis === "vertical"}
            disabled={disabled || count < 2}
            className={`${toggleClass(spacing?.axis === "vertical")} flex items-center justify-center`}
            onClick={() => stack("vertical")}
          >
            {toolIcon("M6 3h12v6H6zM6 15h12v6H6zM12 11v2")}
          </button>
          <div className="w-[5.5rem] shrink-0">
            <NumField
              label={spacing && gap === null ? "Espaço (variado)" : "Espaço"}
              suffix="pt"
              min={-500}
              max={1000}
              value={count < 2 ? null : gap}
              disabled={disabled || count < 2}
              onChange={(v) => onStack(axis, v)}
            />
          </div>
        </div>
        {count >= 2 && !spacing && <p className="mt-1 text-[11px] text-ink-400">Os itens se sobrepõem: escolha lado a lado ou empilhados para enfileirá-los.</p>}
      </div>
      <div>
        <span className="block text-[10px] font-semibold text-ink-400">Distribuir (espaços iguais, 3 ou mais)</span>
        <div className="mt-0.5 flex gap-1">
          <button type="button" className={toggleClass(false)} disabled={disabled || count < 3} onClick={() => onDistribute("horizontal")}>
            Horizontal
          </button>
          <button type="button" className={toggleClass(false)} disabled={disabled || count < 3} onClick={() => onDistribute("vertical")}>
            Vertical
          </button>
        </div>
      </div>
    </>
  );
}

/**
 * The box of a text or group: background, border, rounded corners and
 * padding (Margem interna). Recortar conteúdo is in the group's Layout
 * (ClipButton), where it applies.
 */
function BoxLookSection({ look, colors, onChange }: { look: BoxLook; colors: string[]; onChange: (patch: BoxLook, key?: string) => void }) {
  return (
    <Section title="Caixa">
      <StrokeFields
        lead={<FillField label="Fundo" fill={look.background ?? null} colors={colors} onChange={(background) => onChange({ background: background ?? undefined }, "bg")} />}
        stroke={look.border ?? null}
        colors={colors}
        onChange={(border) => onChange({ border: border ?? undefined }, "border")}
      />
      <div className="grid grid-cols-2 gap-2">
        <NumField label="Arredondamento" suffix="pt" min={0} max={1000} value={look.radius ?? 0} onChange={(radius) => onChange({ radius: radius || undefined }, "radius")} />
        <NumField label="Margem interna" suffix="pt" min={0} max={500} value={look.padding ?? 0} onChange={(padding) => onChange({ padding: padding || undefined }, "padding")} />
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------
// Image, fill and stroke
// ---------------------------------------------------------------------

type ImageEl = Extract<Element, { type: "image" }>;

const FIT_OPTIONS: { value: ImageFit; label: string; hint: string; icon: string }[] = [
  { value: "contain", label: "Caber", hint: "Caber: mostra a imagem inteira dentro da caixa", icon: "M3 5h18v14H3zM7 9h10v6H7z" },
  { value: "cover", label: "Preencher", hint: "Preencher: cobre a caixa toda e corta o excesso", icon: "M3 5h18v14H3zM1 9h22M1 15h22" },
  { value: "stretch", label: "Esticar", hint: "Esticar: ocupa a caixa, deformando se preciso", icon: "M3 5h18v14H3zM7 12h10M7 12l2-2M7 12l2 2M17 12l-2-2M17 12l-2 2" },
];

/** Rotation kept in 0–359°. */
const turn = (rotation: number, by: number) => (((rotation + by) % 360) + 360) % 360;

const IMAGE_TOOLS: { label: string; icon: string; apply: (el: ImageEl) => Partial<ImageEl> }[] = [
  { label: "Girar 90°", icon: "M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7", apply: (el) => ({ rotation: turn(el.rotation, 90) }) },
  { label: "Girar 180°", icon: "M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4", apply: (el) => ({ rotation: turn(el.rotation, 180) }) },
  { label: "Espelhar verticalmente", icon: "M4 12h16M7 9l5-5 5 5M7 15l5 5 5-5", apply: (el) => ({ flipY: !el.flipY }) },
  { label: "Espelhar horizontalmente", icon: "M12 4v16M9 7l-5 5 5 5M15 7l5 5-5 5", apply: (el) => ({ flipX: !el.flipX }) },
];

const toolIcon = (d: string) => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
);

function ImageSection({ el, onChange }: { el: Extract<Element, { type: "image" }>; onChange: (patch: Partial<Extract<Element, { type: "image" }>>) => void }) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const [picking, setPicking] = useState(false);
  const asset = resources.asset(el.assetId);
  return (
    <Section title="Imagem">
      <p className="truncate text-ink-600">{asset?.view?.originalName ?? el.assetId}</p>
      <div>
        <span className="block text-[10px] font-semibold text-ink-400">Ajuste na caixa</span>
        <div className="mt-0.5 flex gap-1" role="group" aria-label="Ajuste na caixa">
          {FIT_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              title={o.hint}
              aria-label={o.label}
              aria-pressed={el.fit === o.value}
              className={`${toggleClass(el.fit === o.value)} flex items-center justify-center`}
              onClick={() => onChange({ fit: o.value })}
            >
              {toolIcon(o.icon)}
            </button>
          ))}
        </div>
      </div>
      <div className="flex gap-1" role="group" aria-label="Girar e espelhar">
        {IMAGE_TOOLS.map((t) => (
          <button key={t.label} type="button" title={t.label} aria-label={t.label} className={`${toggleClass(false)} flex items-center justify-center`} onClick={() => onChange(t.apply(el))}>
            {toolIcon(t.icon)}
          </button>
        ))}
      </div>
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1">
          <NumField label="Arredondamento" suffix="pt" min={0} max={1000} value={el.radius ?? 0} onChange={(radius) => onChange({ radius: radius || undefined })} />
        </div>
        {wrapImage(el) && <WrapButton compact hint="Ajustar caixa: a caixa fica do tamanho da imagem, sem as faixas vazias" onClick={() => onChange(wrapImage(el) ?? {})} />}
      </div>
      <Button variant="secondary" onClick={() => setPicking(true)}>
        Trocar imagem
      </Button>
      {picking && (
        <AssetPicker
          title="Trocar imagem"
          allowPdf={false}
          onClose={() => setPicking(false)}
          onPick={(a) => {
            onChange({ assetId: a.id });
            setPicking(false);
          }}
        />
      )}
    </Section>
  );
}

function FillField({ fill, colors, onChange, label = "Preenchimento" }: { fill: Fill | null; colors: string[]; onChange: (fill: Fill | null) => void; label?: string }) {
  return (
    <div className="min-w-0">
      <span className="block text-[10px] font-semibold text-ink-400">{label}</span>
      <ColorPicker
        label={label}
        allowNone
        color={fill?.color ?? null}
        opacity={fill?.opacity ?? 1}
        templateColors={colors}
        onChange={(color, opacity) => onChange(color ? { color, opacity } : null)}
      />
    </div>
  );
}

/**
 * Border color, then its width and style. `lead` (a fill) sits beside the
 * color, in the same two-column grid as the other fields.
 */
function StrokeFields({
  stroke,
  colors,
  onChange,
  required = false,
  lead,
}: {
  stroke: Stroke | null;
  colors: string[];
  onChange: (stroke: Stroke | null) => void;
  required?: boolean;
  lead?: ReactNode;
}) {
  const base: Stroke = stroke ?? { color: "#333333", opacity: 1, width: 1, style: "solid" };
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {lead}
        <div className={lead ? "min-w-0" : "col-span-2 min-w-0"}>
          <span className="block text-[10px] font-semibold text-ink-400">Borda</span>
          <ColorPicker
            label="Cor da borda"
            allowNone={!required}
            color={stroke?.color ?? null}
            opacity={stroke?.opacity ?? 1}
            templateColors={colors}
            onChange={(color, opacity) => onChange(color ? { ...base, color, opacity } : null)}
          />
        </div>
      </div>
      {stroke && (
        <div className="grid grid-cols-2 gap-2">
          <NumField label="Espessura" suffix="pt" min={0.1} max={50} step={0.25} value={stroke.width} onChange={(width) => onChange({ ...stroke, width })} />
          <label className="block">
            <span className="block text-[10px] font-semibold text-ink-400">Estilo</span>
            <select className={selectClass} value={stroke.style} onChange={(e) => onChange({ ...stroke, style: e.target.value as Stroke["style"] })}>
              <option value="solid">Contínua</option>
              <option value="dashed">Tracejada</option>
              <option value="dotted">Pontilhada</option>
            </select>
          </label>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------
// Table (T7)
// ---------------------------------------------------------------------

function TableSection({
  table,
  range,
  colors,
  store,
  onChange,
}: {
  table: TableElement;
  range: { row1: number; col1: number; row2: number; col2: number } | null;
  colors: string[];
  store: EditorStore;
  onChange: (fn: (t: TableElement) => TableElement, key?: string) => void;
}) {
  const cell: TableCell | null = range ? cellAt(table, range.row1, range.col1) : null;
  const multi = range ? range.row1 !== range.row2 || range.col1 !== range.col2 : false;
  const inRange = (fn: (c: TableCell) => TableCell) => (t: TableElement) => {
    if (!range) return t;
    let next = t;
    const seen = new Set<string>();
    for (let r = range.row1; r <= range.row2; r++) {
      for (let c = range.col1; c <= range.col2; c++) {
        const origin = cellAt(next, r, c);
        const key = `${origin.row}:${origin.col}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next = updateCell(next, r, c, fn);
      }
    }
    return next;
  };
  const after = (fn: (t: TableElement) => TableElement, nextRange: typeof range = null) => {
    onChange(fn);
    store.set({ tableCell: nextRange ? { tableId: table.id, range: nextRange } : null });
  };

  return (
    <>
      <Section title="Tabela">
        <p className="text-ink-500">
          {table.rows.length} linha(s) × {table.columns.length} coluna(s). Clique numa célula da tabela selecionada para escolher; arraste para
          várias; clique duas vezes para escrever.
        </p>
        <NumField label="Margem interna padrão" suffix="pt" min={0} value={table.padding} onChange={(padding) => onChange((t) => ({ ...t, padding }), "pad")} />
        <StrokeFields stroke={table.border} colors={colors} onChange={(border) => onChange((t) => ({ ...t, border }), "border")} />
      </Section>
      <CellStretchSection store={store} tableId={table.id} colors={colors} />
      <TextStyleSection title="Texto das células (padrão)" style={table.style} colors={colors} onChange={(style, key) => onChange((t) => ({ ...t, style: { ...t.style, ...style } }), key)} />
      <Section title={range ? (multi ? "Células selecionadas" : `Célula (linha ${range.row1 + 1}, coluna ${range.col1 + 1})`) : "Células"}>
        {!range ? (
          <p className="text-ink-400">Nenhuma célula selecionada.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1">
              <button type="button" className={toggleClass(false)} onClick={() => after((t) => insertTableRow(t, range.row1), { ...range, row1: range.row1 + 1, row2: range.row2 + 1 })}>
                + Linha acima
              </button>
              <button type="button" className={toggleClass(false)} onClick={() => after((t) => insertTableRow(t, range.row2 + 1), range)}>
                + Linha abaixo
              </button>
              <button type="button" className={toggleClass(false)} onClick={() => after((t) => insertTableColumn(t, range.col1), { ...range, col1: range.col1 + 1, col2: range.col2 + 1 })}>
                + Coluna à esq.
              </button>
              <button type="button" className={toggleClass(false)} onClick={() => after((t) => insertTableColumn(t, range.col2 + 1), range)}>
                + Coluna à dir.
              </button>
              <button type="button" className={toggleClass(false)} disabled={table.rows.length <= 1} onClick={() => after((t) => removeTableRow(t, range.row1))}>
                − Linha
              </button>
              <button type="button" className={toggleClass(false)} disabled={table.columns.length <= 1} onClick={() => after((t) => removeTableColumn(t, range.col1))}>
                − Coluna
              </button>
            </div>
            <div className="flex gap-1">
              <button type="button" className={toggleClass(false)} disabled={!multi} onClick={() => after((t) => mergeCells(t, range), { ...range, row2: range.row1, col2: range.col1 })}>
                Mesclar
              </button>
              <button
                type="button"
                className={toggleClass(false)}
                disabled={!cell || (cell.rowSpan === 1 && cell.colSpan === 1)}
                onClick={() => after((t) => unmergeCell(t, range.row1, range.col1), range)}
              >
                Desfazer mesclagem
              </button>
            </div>
            <FillField fill={cell?.fill ?? null} colors={colors} onChange={(fill) => onChange(inRange((c) => ({ ...c, fill })), "cellfill")} />
            <NumField
              label="Margem interna"
              suffix="pt"
              min={0}
              value={cell?.padding ?? table.padding}
              onChange={(padding) => onChange(inRange((c) => ({ ...c, padding })), "cellpad")}
            />
            <div>
              <span className="block text-[10px] font-semibold text-ink-400">Bordas da célula</span>
              <div className="mt-0.5 grid grid-cols-3 gap-1">
                <button type="button" className={toggleClass(false)} onClick={() => onChange(inRange((c) => ({ ...c, borders: undefined })))} title="Usar a borda padrão da tabela">
                  Padrão
                </button>
                <button type="button" className={toggleClass(false)} onClick={() => onChange(inRange((c) => ({ ...c, borders: { top: null, right: null, bottom: null, left: null } })))}>
                  Nenhuma
                </button>
                <button
                  type="button"
                  className={toggleClass(false)}
                  onClick={() => {
                    const s = table.border ?? { color: "#333333", opacity: 1, width: 1, style: "solid" as const };
                    onChange(inRange((c) => ({ ...c, borders: { top: s, right: s, bottom: s, left: s } })));
                  }}
                >
                  Todas
                </button>
              </div>
            </div>
            {cell?.borders && Object.values(cell.borders).some(Boolean) && (
              <StrokeFields
                stroke={Object.values(cell.borders).find(Boolean) ?? null}
                colors={colors}
                onChange={(stroke) =>
                  onChange(
                    inRange((c) => ({
                      ...c,
                      borders: Object.fromEntries(Object.entries(c.borders ?? {}).map(([side, value]) => [side, value ? stroke : value])),
                    })),
                    "cellborder"
                  )
                }
              />
            )}
            {cell?.content && <span className="block text-[10px] font-semibold text-ink-400">Parágrafo</span>}
            {cell?.content && (
              <ParagraphControls
                content={cell.content}
                onChange={(patch, key) => onChange(inRange((c) => (c.content ? { ...c, content: { ...c.content, ...patch } } : c)), key)}
              />
            )}
          </>
        )}
      </Section>
    </>
  );
}
