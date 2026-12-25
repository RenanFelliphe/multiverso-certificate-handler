"use client";

// Search in the Google Fonts catalog (docs/templates/design.md §10): name
// and category, each result written in its own font (a tiny file with just
// the name's letters, through the API), the variants it brings, and
// "Adicionar" — the API downloads and registers it.

import { useEffect, useRef, useState } from "react";
import { FONT_VARIANTS, type FontVariant } from "@certificados/template-engine";
import { Alert, Button, fieldClass } from "@/components/ui";
import { GOOGLE_CATEGORIES, googleFontPreview, importGoogleFont, searchGoogleFonts, type FontView, type GoogleFontView } from "@/lib/templates";

const VARIANT_SHORT: Record<FontVariant, string> = { regular: "Regular", bold: "Negrito", italic: "Itálico", boldItalic: "Negrito itálico" };

/** CSS family of a result's preview (apart from the template fonts). */
const previewFamily = (family: string) => `gf-preview ${family}`;
const previews = new Map<string, Promise<void>>();

function loadPreview(family: string): Promise<void> {
  let hit = previews.get(family);
  if (!hit) {
    hit = googleFontPreview(family)
      .then(async (buffer) => {
        const face = new FontFace(previewFamily(family), buffer);
        await face.load();
        document.fonts.add(face);
      })
      .catch(() => {
        // the name stays in the app's font
      });
    previews.set(family, hit);
  }
  return hit;
}

function Result({ font, busy, onAdd }: { font: GoogleFontView; busy: boolean; onAdd: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    let live = true;
    void loadPreview(font.family).then(() => live && setShown(true));
    return () => {
      live = false;
    };
  }, [font.family]);
  const missing = FONT_VARIANTS.filter((v) => !font.variants[v]);
  return (
    <li className="flex items-center gap-3 border-b border-ink-100 px-1 py-2 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="truncate text-xl leading-tight text-ink-900" style={shown ? { fontFamily: `"${previewFamily(font.family)}"` } : undefined}>
          {font.family}
        </p>
        <p className="truncate text-[11px] text-ink-500">
          {GOOGLE_CATEGORIES[font.category] ?? font.category}
          {" · "}
          {missing.length === 0 ? "todas as variações" : `sem ${missing.map((v) => VARIANT_SHORT[v].toLowerCase()).join(", ")}`}
        </p>
      </div>
      {font.registered ? (
        <span className="shrink-0 text-xs font-semibold text-leaf-700">Já cadastrada</span>
      ) : !font.variants.regular ? (
        <span className="shrink-0 text-xs text-ink-400" title="O editor exige a variação regular (400)">
          Sem regular
        </span>
      ) : (
        <Button variant="secondary" onClick={onAdd} loading={busy}>
          Adicionar
        </Button>
      )}
    </li>
  );
}

export function GoogleFontSearch({ query = "", onDone, onDisabled }: { query?: string; onDone: (font: FontView) => void; onDisabled: () => void }) {
  const [q, setQ] = useState(query);
  const [category, setCategory] = useState("");
  const [items, setItems] = useState<GoogleFontView[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  const disabledRef = useRef(onDisabled);
  useEffect(() => {
    disabledRef.current = onDisabled;
  });

  // a pause in the typing searches (the newest answer wins)
  useEffect(() => {
    const id = ++request.current;
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await searchGoogleFonts(q.trim(), category);
        if (id !== request.current) return;
        if (!res.enabled) return disabledRef.current();
        setItems(res.items);
        setTotal(res.total);
        setError(null);
      } catch (err) {
        if (id === request.current) setError((err as Error).message);
      } finally {
        if (id === request.current) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [q, category]);

  const more = async () => {
    setLoading(true);
    try {
      const res = await searchGoogleFonts(q.trim(), category, items.length);
      setItems((list) => [...list, ...res.items]);
      setTotal(res.total);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const add = async (family: string) => {
    setAdding(family);
    setError(null);
    try {
      onDone(await importGoogleFont(family));
    } catch (err) {
      setError((err as Error).message);
      setAdding(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <input
          autoFocus
          className={`${fieldClass} min-w-0 flex-1`}
          placeholder="Pesquisar fonte (ex.: Roboto, Dancing Script)"
          aria-label="Pesquisar no Google Fonts"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select className={`${fieldClass} w-40`} aria-label="Categoria" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">Todas</option>
          {Object.entries(GOOGLE_CATEGORIES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
      <div className="h-80 overflow-y-auto rounded-xl border border-ink-200 px-2">
        {items.length === 0 && !loading && <p className="px-1 py-6 text-center text-sm text-ink-400">Nenhuma fonte encontrada.</p>}
        <ul>
          {items.map((font) => (
            <Result key={font.family} font={font} busy={adding === font.family} onAdd={() => void add(font.family)} />
          ))}
        </ul>
        {items.length < total && (
          <div className="py-2 text-center">
            <Button variant="secondary" onClick={() => void more()} loading={loading}>
              Mostrar mais ({total - items.length})
            </Button>
          </div>
        )}
        {loading && items.length === 0 && <p className="px-1 py-6 text-center text-sm text-ink-400">Buscando…</p>}
      </div>
      <p className="text-[11px] text-ink-500">
        Fontes livres do Google Fonts (licenças OFL/Apache: podem ser embutidas no PDF). Entram regular, negrito (700), itálico e negrito itálico,
        quando a família tem; o que faltar fica desativado no editor.
      </p>
    </div>
  );
}
