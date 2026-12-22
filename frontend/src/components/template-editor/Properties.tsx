"use client";

// Right column (docs/templates/design.md §15): properties of the selection,
// changing with its type; without a selection, the page (size, background).
// Positions and sizes are shown in mm (the document keeps points).

import { useState, type ReactNode } from "react";
import {
  PAGE_SIZES,
  cellAt,
  documentColors,
  insertTableColumn,
  insertTableRow,
  locate,
  mergeCells,
  pageBounds,
  removeTableColumn,
  removeTableRow,
  syncTableBox,
  unmergeCell,
  updateCell,
  updateElements,
  variantOf,
  type Element,
  type Fill,
  type ImageFit,
  type Overflow,
  type Stroke,
  type TableCell,
  type TableElement,
  type TemplateDocument,
  type TextContent,
  type TextStyle,
} from "@certificados/template-engine";
import { Button } from "@/components/ui";
import { alignSelection, distributeSelection, groupSelection, ungroupSelection } from "./actions";
import { ColorPicker } from "./ColorPicker";
import { AssetPicker, FontUploadDialog } from "./dialogs";
import { PanelTitle } from "./panels";
import { cssFamily, resources } from "./resources";
import { AlignIcon } from "./TextEditor";
import { useEditor, type EditorStore } from "./store";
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
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
  suffix?: string;
  disabled?: boolean;
}) {
  // what is being typed; null = shows the value
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? String(value);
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

  if (selection.length === 0) return <PageProperties store={store} doc={doc} pageIndex={pageIndex} />;
  if (selection.length > 1) return <MultiProperties store={store} count={selection.length} />;

  const found = locate(page.elements, selection[0]);
  if (!found) return null;
  const el = found.element;
  const update = (fn: (el: Element) => Element, key?: string) =>
    store.commitPage((p) => updateElements(p, [el.id], fn), key ? { coalesce: `${key}:${el.id}` } : {});
  const colors = documentColors(doc);

  return (
    <div className="text-xs">
      <Section title={el.type === "group" ? "Grupo" : "Posição e tamanho"}>
        <input
          className={selectClass}
          placeholder="Nome (camadas)"
          defaultValue={el.name}
          key={`${el.id}:${el.name}`}
          maxLength={120}
          onBlur={(e) => e.target.value.trim() !== el.name && update((x) => ({ ...x, name: e.target.value.trim() }))}
        />
        <div className="grid grid-cols-2 gap-2">
          <NumField label="X" suffix="mm" value={toMm(el.x)} step={0.5} onChange={(v) => update((x) => ({ ...x, x: toPt(v) }), "x")} disabled={el.locked} />
          <NumField label="Y" suffix="mm" value={toMm(el.y)} step={0.5} onChange={(v) => update((x) => ({ ...x, y: toPt(v) }), "y")} disabled={el.locked} />
          {el.type !== "group" && el.type !== "table" && (
            <>
              <NumField label="Largura" suffix="mm" min={0.4} value={toMm(el.width)} step={0.5} onChange={(v) => update((x) => resizeTo(x, toPt(v), null), "w")} disabled={el.locked} />
              <NumField label="Altura" suffix="mm" min={0} value={toMm(el.height)} step={0.5} onChange={(v) => update((x) => resizeTo(x, null, toPt(v)), "h")} disabled={el.locked} />
            </>
          )}
          <NumField label="Rotação" suffix="°" value={el.rotation} min={-360} max={360} onChange={(v) => update((x) => ({ ...x, rotation: v }), "rot")} disabled={el.locked} />
          <NumField label="Opacidade" suffix="%" value={Math.round(el.opacity * 100)} min={0} max={100} step={5} onChange={(v) => update((x) => ({ ...x, opacity: v / 100 }), "op")} />
        </div>
        <div className="flex gap-2">
          <button type="button" className={toggleClass(el.hidden)} onClick={() => update((x) => ({ ...x, hidden: !x.hidden }))}>
            {el.hidden ? "Oculto" : "Visível"}
          </button>
          <button type="button" className={toggleClass(el.locked)} onClick={() => update((x) => ({ ...x, locked: !x.locked }))}>
            {el.locked ? "Bloqueado" : "Desbloqueado"}
          </button>
        </div>
        <AlignButtons store={store} />
        {el.type === "group" && (
          <Button variant="secondary" onClick={() => ungroupSelection(store)}>
            Desagrupar
          </Button>
        )}
      </Section>

      {el.type === "text" && (
        <>
          <TextStyleSection
            title="Texto"
            style={el.style}
            colors={colors}
            onChange={(style, key) => update((x) => ({ ...(x as typeof el), style: { ...(x as typeof el).style, ...style } }), key)}
          />
          <ParagraphSection content={el} onChange={(content, key) => update((x) => ({ ...x, ...content }) as Element, key)} />
          <Section title="Se o texto não couber">
            <OverflowField overflow={el.overflow} onChange={(overflow) => update((x) => ({ ...(x as typeof el), overflow }), "overflow")} />
            <p className="text-[11px] text-ink-400">Clique duas vezes no texto para editar e formatar trechos.</p>
          </Section>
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
            <NumField label="Número de lados" value={el.sides} min={3} max={12} onChange={(v) => update((x) => ({ ...x, sides: Math.round(v) }) as Element)} />
          )}
          {el.type === "ellipse" && (
            <Button variant="ghost" onClick={() => update((x) => ({ ...x, height: x.width }))}>
              Tornar círculo
            </Button>
          )}
          <FillField fill={el.fill} colors={colors} onChange={(fill) => update((x) => ({ ...x, fill }) as Element, "fill")} />
          <StrokeFields stroke={el.stroke} colors={colors} onChange={(stroke) => update((x) => ({ ...x, stroke }) as Element, "stroke")} />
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

function resizeTo(el: Element, width: number | null, height: number | null): Element {
  const w = width ?? el.width;
  let h = height ?? el.height;
  if (el.type === "image" && el.keepAspect && el.width > 0) {
    if (width !== null) h = (el.height * w) / el.width;
    else if (height !== null && el.height > 0) return { ...el, width: (el.width * h) / el.height, height: h };
  }
  if (el.type === "line") {
    const sx = el.width > 0 ? w / el.width : 1;
    const sy = el.height > 0 ? h / el.height : 1;
    return { ...el, width: w, height: h, from: { x: el.from.x * sx, y: el.from.y * sy }, to: { x: el.to.x * sx, y: el.to.y * sy } };
  }
  return { ...el, width: w, height: h };
}

function AlignButtons({ store, multi = false }: { store: EditorStore; multi?: boolean }) {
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
      <span className="block text-[10px] font-semibold text-ink-400">{multi ? "Alinhar entre si" : "Alinhar na página"}</span>
      <div className="mt-0.5 flex gap-1">
        {modes.map(([mode, title, d]) => (
          <button key={mode} type="button" title={title} aria-label={title} onClick={() => alignSelection(store, mode)} className="flex h-7 flex-1 items-center justify-center rounded-md border border-ink-200 text-ink-600 hover:bg-ink-50">
            <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
              <path d={d} />
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}

function MultiProperties({ store, count }: { store: EditorStore; count: number }) {
  return (
    <div className="text-xs">
      <Section title={`${count} itens selecionados`}>
        <AlignButtons store={store} multi />
        <div>
          <span className="block text-[10px] font-semibold text-ink-400">Distribuir (3 ou mais)</span>
          <div className="mt-0.5 flex gap-1">
            <button type="button" className={toggleClass(false)} disabled={count < 3} onClick={() => distributeSelection(store, "horizontal")}>
              Horizontal
            </button>
            <button type="button" className={toggleClass(false)} disabled={count < 3} onClick={() => distributeSelection(store, "vertical")}>
              Vertical
            </button>
          </div>
        </div>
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

function PageProperties({ store, doc, pageIndex }: { store: EditorStore; doc: TemplateDocument; pageIndex: number }) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const page = doc.pages[pageIndex];
  const [picking, setPicking] = useState(false);
  const background = page.background ? resources.asset(page.background.assetId) : null;

  const setOrientation = (pageSize: TemplateDocument["pageSize"]) => {
    if (pageSize === doc.pageSize) return;
    const next = { ...doc, pageSize };
    store.commit(next);
    const { width, height } = PAGE_SIZES[pageSize];
    const outside = next.pages.reduce(
      (n, p) =>
        n +
        p.elements.filter((el) => {
          const b = pageBounds(p, el.id);
          return b && (b.x < -0.5 || b.y < -0.5 || b.x + b.width > width + 0.5 || b.y + b.height > height + 0.5);
        }).length,
      0
    );
    if (outside) store.notify(`${outside} item(ns) ficaram fora da página com a nova orientação.`);
  };
  const setBackground = (bg: typeof page.background) =>
    store.commit({ ...doc, pages: doc.pages.map((p, i) => (i === pageIndex ? { ...p, background: bg } : p)) });

  return (
    <div className="text-xs">
      <Section title="Página">
        <p className="text-ink-500">Todas as páginas do template têm o mesmo tamanho.</p>
        <div className="flex gap-2">
          <button type="button" className={toggleClass(doc.pageSize === "A4_LANDSCAPE")} onClick={() => setOrientation("A4_LANDSCAPE")}>
            A4 paisagem
          </button>
          <button type="button" className={toggleClass(doc.pageSize === "A4_PORTRAIT")} onClick={() => setOrientation("A4_PORTRAIT")}>
            A4 retrato
          </button>
        </div>
      </Section>
      <Section title="Fundo da página">
        {page.background ? (
          <>
            <p className="truncate text-ink-600">
              {background?.view?.originalName ?? "Arquivo"} {background?.view?.kind === "pdf_background" ? "(PDF, vetorial)" : ""}
            </p>
            {background?.view?.lowResolution && <p className="text-amber-700">Resolução baixa para fundo: o recomendado é 3508 × 2480 px (300 dpi).</p>}
            <label className="block">
              <span className="block text-[10px] font-semibold text-ink-400">Ajuste</span>
              <select className={selectClass} value={page.background.fit} onChange={(e) => setBackground({ ...page.background!, fit: e.target.value as ImageFit })}>
                <option value="cover">Preencher (corta o excesso)</option>
                <option value="contain">Caber (mostra inteiro)</option>
                <option value="stretch">Esticar</option>
              </select>
            </label>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => setPicking(true)}>
                Trocar
              </Button>
              <Button variant="ghost" onClick={() => setBackground(null)}>
                Remover
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-ink-500">Imagem (PNG/JPG) ou PDF (1ª página, mantém a qualidade vetorial). O fundo não é selecionável na página.</p>
            <Button variant="secondary" onClick={() => setPicking(true)}>
              Escolher fundo
            </Button>
          </>
        )}
      </Section>
      <p className="px-3 pt-2 text-[11px] text-ink-400">Selecione um item na página para ver as propriedades dele.</p>
      {picking && (
        <AssetPicker
          title="Fundo da página"
          allowPdf
          onClose={() => setPicking(false)}
          onPick={(asset) => {
            setBackground({ assetId: asset.id, fit: page.background?.fit ?? (asset.kind === "pdf_background" ? "stretch" : "cover") });
            setPicking(false);
          }}
        />
      )}
    </div>
  );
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
        <option value="__upload">+ Enviar fonte…</option>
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

function TextStyleSection({
  title,
  style,
  colors,
  onChange,
}: {
  title: string;
  style: TextStyle;
  colors: string[];
  onChange: (style: Partial<TextStyle>, key?: string) => void;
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
        <NumField label="Tamanho" suffix="pt" value={style.fontSize} min={1} max={400} step={0.5} onChange={(fontSize) => onChange({ fontSize }, "size")} />
        <div>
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
      </div>
      {family && (!family.variants.bold || !family.variants.italic) && (
        <p className="text-[11px] text-ink-400">{family.family} não tem {[!family.variants.bold && "negrito", !family.variants.italic && "itálico"].filter(Boolean).join(" nem ")}: o botão fica desativado.</p>
      )}
    </Section>
  );
}

/** Paragraph properties, applied to every paragraph of the content. */
function ParagraphSection({ content, onChange }: { content: TextContent; onChange: (content: Partial<TextContent>, key?: string) => void }) {
  const p = content.paragraphs[0];
  const setAll = (patch: Partial<TextContent["paragraphs"][number]>, key?: string) =>
    onChange({ paragraphs: content.paragraphs.map((x) => ({ ...x, ...patch })) }, key);
  return (
    <Section title="Parágrafo">
      <div className="flex gap-1">
        {(["left", "center", "right", "justify"] as const).map((align) => (
          <button key={align} type="button" className={toggleClass(p.align === align && content.paragraphs.every((x) => x.align === align))} onClick={() => setAll({ align })} title={align}>
            <AlignIcon align={align} />
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <NumField label="Recuo 1ª linha" suffix="mm" value={toMm(p.indentFirstLine)} step={0.5} onChange={(v) => setAll({ indentFirstLine: toPt(v) }, "indent1")} />
        <NumField label="Recuo esquerdo" suffix="mm" min={0} value={toMm(p.indentLeft)} step={0.5} onChange={(v) => setAll({ indentLeft: toPt(v) }, "indentL")} />
        <NumField label="Entre linhas" suffix="×" min={0.5} max={5} step={0.05} value={p.lineHeight} onChange={(lineHeight) => setAll({ lineHeight }, "lh")} />
        <NumField label="Após parágrafo" suffix="pt" min={0} value={p.spaceAfter} onChange={(spaceAfter) => setAll({ spaceAfter }, "space")} />
      </div>
      <div>
        <span className="block text-[10px] font-semibold text-ink-400">Alinhamento vertical</span>
        <div className="mt-0.5 flex gap-1">
          {(["top", "middle", "bottom"] as const).map((v) => (
            <button key={v} type="button" className={toggleClass(content.verticalAlign === v)} onClick={() => onChange({ verticalAlign: v })}>
              {{ top: "Topo", middle: "Meio", bottom: "Base" }[v]}
            </button>
          ))}
        </div>
      </div>
    </Section>
  );
}

function OverflowField({ overflow, onChange }: { overflow: Overflow; onChange: (o: Overflow) => void }) {
  return (
    <>
      <select className={selectClass} value={overflow.mode} onChange={(e) => onChange(e.target.value === "shrink" ? { mode: "shrink", minFontSize: 6 } : { mode: "warn" })}>
        <option value="shrink">Reduzir a fonte até caber</option>
        <option value="warn">Avisar (o certificado fica com problema)</option>
      </select>
      {overflow.mode === "shrink" && (
        <NumField label="Tamanho mínimo" suffix="pt" min={1} max={400} value={overflow.minFontSize} onChange={(minFontSize) => onChange({ mode: "shrink", minFontSize })} />
      )}
    </>
  );
}

// ---------------------------------------------------------------------
// Image, fill and stroke
// ---------------------------------------------------------------------

function ImageSection({ el, onChange }: { el: Extract<Element, { type: "image" }>; onChange: (patch: Partial<Extract<Element, { type: "image" }>>) => void }) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const [picking, setPicking] = useState(false);
  const asset = resources.asset(el.assetId);
  return (
    <Section title="Imagem">
      <p className="truncate text-ink-600">{asset?.view?.originalName ?? el.assetId}</p>
      <label className="block">
        <span className="block text-[10px] font-semibold text-ink-400">Ajuste na caixa</span>
        <select className={selectClass} value={el.fit} onChange={(e) => onChange({ fit: e.target.value as ImageFit })}>
          <option value="contain">Caber (mostra inteira)</option>
          <option value="cover">Preencher (corta o excesso)</option>
          <option value="stretch">Esticar</option>
        </select>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={el.keepAspect} onChange={(e) => onChange({ keepAspect: e.target.checked })} />
        Manter proporção ao redimensionar (Shift inverte)
      </label>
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

function FillField({ fill, colors, onChange }: { fill: Fill | null; colors: string[]; onChange: (fill: Fill | null) => void }) {
  return (
    <div>
      <span className="block text-[10px] font-semibold text-ink-400">Preenchimento</span>
      <ColorPicker
        label="Preenchimento"
        allowNone
        color={fill?.color ?? null}
        opacity={fill?.opacity ?? 1}
        templateColors={colors}
        onChange={(color, opacity) => onChange(color ? { color, opacity } : null)}
      />
    </div>
  );
}

function StrokeFields({ stroke, colors, onChange, required = false }: { stroke: Stroke | null; colors: string[]; onChange: (stroke: Stroke | null) => void; required?: boolean }) {
  const base: Stroke = stroke ?? { color: "#333333", opacity: 1, width: 1, style: "solid" };
  return (
    <div className="space-y-2">
      <div>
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
            {cell?.content && (
              <ParagraphSection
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
