"use client";

// Logo library: logos kept in the system, grouped by company or brand
// ("Rio Pomba Valley" → "Padrão", "Sem texto", "Branco"…), so nobody has
// to search for them again. Opened from the template list ("Ver logos",
// to manage) and from the editor (Imagem ▾ → Logo, to insert one — the
// library can still be edited there).
//
// The groups are squares in a grid; opening one shows its logos as cards
// (preview, name, size, ⋯ menu). In the editor, clicking a preview inserts it;
// "Selecionar" (in a group's toolbar) turns clicks into picks instead, across
// groups, and the bar at the bottom inserts all the picked logos at once.
// The picks keep the logo itself (with its image), not a reference to the
// group on screen, so leaving a group doesn't lose them.
//
// A logo points to an uploaded image: templates use the image itself, so
// renaming, swapping or removing a logo doesn't change any template.
//
// The library shows thumbnails (small WEBP copies, Thumbnail.tsx), fetched
// as they come into view; the original file is only fetched to enlarge,
// download or insert a logo.

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Alert, LoadingBlock, Modal, Spinner, fieldClass } from "@/components/ui";
import { Popover } from "./Popover";
import { request } from "@/lib/api";
import {
  createLogo,
  createLogoGroup,
  deleteLogo,
  deleteLogoGroup,
  listLogoGroups,
  renameLogoGroup,
  reorderLogos,
  updateLogo,
  uploadAsset,
  type AssetView,
  type LogoGroupView,
  type LogoView,
} from "@/lib/templates";
import { resources } from "./resources";
import { useResourcesVersion } from "./useLayout";
import { Thumbnail } from "./Thumbnail";

type FileAction = { kind: "add"; groupId: string } | { kind: "replace"; logo: LogoView };
type Run = (key: string, fn: () => Promise<unknown>) => Promise<boolean>;

const ACCEPT = ".png,.jpg,.jpeg,.webp,.avif,.svg";
const FORMATS = "PNG, JPG, WEBP, AVIF ou SVG";
const IMAGE_NAME = /\.(png|jpe?g|webp|avif|svg)$/i;
/** dataTransfer type of a logo card being dragged to reorder (files use "Files"). */
const LOGO_DRAG = "application/x-logo-id";
const stem = (file: File) => file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
const plural = (n: number) => `${n} logo${n === 1 ? "" : "s"}`;
const checker = "bg-[repeating-conic-gradient(#f1f3f5_0%_25%,#fff_0%_50%)] bg-[length:16px_16px]";

/** Lowercase, accent-free: "Logotipo São João" matches "sao joao". */
const fold = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

function bytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}

const ICONS = {
  search: "m21 21-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Z",
  plus: "M12 5v14M5 12h14",
  dots: "M12 6.5h.01M12 12h.01M12 17.5h.01",
  pencil: "m4 20 4-1 11-11a2.1 2.1 0 0 0-3-3L5 16l-1 4ZM14 7l3 3",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3",
  move: "M5 12h14M13 6l6 6-6 6",
  copy: "M9 9h10v10H9zM5 15V5h10",
  replace: "M4 4v5h5M20 20v-5h-5M5.5 15a7 7 0 0 0 12.4 2M18.5 9A7 7 0 0 0 6.1 7",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z",
  chevron: "m9 6 6 6-6 6",
  back: "m15 6-6 6 6 6",
  download: "M12 4v11M7 10l5 5 5-5M5 20h14",
  eye: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  minus: "M5 12h14",
  close: "M6 6l12 12M18 6 6 18",
  fit: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  check: "M5 12l5 5 9-10",
} as const;

function Icon({ name, className = "h-4 w-4" }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth={name === "dots" ? 3 : 1.8}>
      <path strokeLinecap="round" strokeLinejoin="round" d={ICONS[name]} />
    </svg>
  );
}

const toolButton = "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50";

export function LogoLibrary({
  onClose,
  onPick,
  onPickMany,
}: {
  onClose: () => void;
  /** When given, clicking a logo inserts it. */
  onPick?: (asset: AssetView) => void;
  /** When given, several logos can be picked ("Selecionar") and inserted together. */
  onPickMany?: (logos: LogoView[]) => void;
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  useResourcesVersion();
  const [groups, setGroups] = useState<LogoGroupView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** Filters the groups as you type; creates a group only from the button. */
  const [query, setQuery] = useState("");
  /** The group whose logos are shown; null shows the grid of groups. */
  const [openId, setOpenId] = useState<string | null>(null);
  /** A group just created: scrolled to and highlighted for a moment. */
  const [highlight, setHighlight] = useState<string | null>(null);
  /** Files sent so far when adding several logos at once. */
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  /** Picking several logos: the mode, and the logos picked so far (any group), in the order picked. */
  const [selecting, setSelecting] = useState(false);
  const [pickedRaw, setPicked] = useState<LogoView[]>([]);
  // a picked logo renamed or with its image swapped: the pick follows it (a removed one stays picked: its image still exists)
  const current = new Map((groups ?? []).flatMap((g) => g.logos).map((l) => [l.id, l]));
  const picked = pickedRaw.map((l) => current.get(l.id) ?? l);
  const pickedIds = new Set(picked.map((l) => l.id));
  const togglePick = (logo: LogoView) => setPicked((list) => (list.some((l) => l.id === logo.id) ? list.filter((l) => l.id !== logo.id) : [...list, logo]));
  const toggleSelecting = () => {
    if (selecting) setPicked([]);
    setSelecting(!selecting);
  };
  const gridRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const fileAction = useRef<FileAction | null>(null);

  // only the list: the pictures come as thumbnails, as they show up
  const load = () => listLogoGroups();
  const refresh = async () => setGroups(await load());

  useEffect(() => {
    load().then(setGroups, (err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    if (!highlight) return;
    gridRef.current?.querySelector(`[data-group="${highlight}"]`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const timer = setTimeout(() => setHighlight(null), 2000);
    return () => clearTimeout(timer);
  }, [highlight, groups]);

  /** Runs a change and reloads the library; `key` marks what is busy. */
  const run: Run = async (key, fn) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await refresh();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const chooseFile = (action: FileAction) => {
    fileAction.current = action;
    if (!fileInput.current) return;
    // several logos at once when adding; one image when replacing
    fileInput.current.multiple = action.kind === "add";
    fileInput.current.click();
  };

  const upload = async (file: File) => {
    if (!IMAGE_NAME.test(file.name)) throw new Error(`envie uma imagem ${FORMATS}`);
    const asset = await uploadAsset(file);
    if (asset.kind !== "image") throw new Error(`envie uma imagem ${FORMATS}`);
    return asset;
  };

  /** Adds each file as a logo, one after another; a file that fails doesn't stop the rest. */
  const addFiles = async (groupId: string, files: File[]) => {
    if (files.length === 0) return;
    const failed: string[] = [];
    await run(`add:${groupId}`, async () => {
      for (const [i, file] of files.entries()) {
        setProgress({ done: i, total: files.length });
        try {
          const asset = await upload(file);
          await createLogo({ groupId, name: stem(file) || "Logo", assetId: asset.id });
        } catch (err) {
          failed.push(`${file.name}: ${(err as Error).message}`);
        }
      }
    });
    setProgress(null);
    if (failed.length > 0) setError(`${failed.length === 1 ? "Não foi possível adicionar" : `${failed.length} arquivos não foram adicionados`} — ${failed.join("; ")}`);
  };

  /** Shows the new order at once and saves it; if saving fails, reloads the real one. */
  const reorder = async (groupId: string, logoIds: string[]) => {
    setError(null);
    setGroups((list) =>
      list?.map((g) =>
        g.id === groupId ? { ...g, logos: logoIds.map((id) => g.logos.find((l) => l.id === id)).filter((l): l is LogoView => !!l) } : g,
      ) ?? list,
    );
    try {
      await reorderLogos(groupId, logoIds);
    } catch (err) {
      setError((err as Error).message);
      await refresh().catch(() => undefined);
    }
  };

  const onFiles = (files: File[]) => {
    const action = fileAction.current;
    fileAction.current = null;
    if (!action || files.length === 0) return;
    if (action.kind === "add") void addFiles(action.groupId, files);
    else void run(`logo:${action.logo.id}`, async () => updateLogo(action.logo.id, { assetId: (await upload(files[0])).id }));
  };

  const addGroup = async () => {
    const name = query.trim();
    if (!name) return;
    let created: LogoGroupView | null = null;
    if (
      await run("new-group", async () => {
        created = await createLogoGroup(name);
      })
    ) {
      setQuery("");
      setHighlight((created as LogoGroupView | null)?.id ?? null);
    }
  };

  const open = groups?.find((g) => g.id === openId) ?? null;
  const needle = fold(query);
  const shown = (groups ?? []).filter(
    (g) => !needle || fold(g.name).includes(needle) || g.logos.some((l) => fold(l.name).includes(needle)),
  );
  const back = () => setOpenId(null);

  return (
    <Modal
      title={open ? open.name : onPick ? "Inserir logo" : "Logos"}
      heading={
        open && (
          <EditableName
            key={open.id}
            value={open.name}
            label="Nome do grupo"
            className="text-lg font-bold text-ink-900"
            onSave={(name) => void run(`group:${open.id}`, () => renameLogoGroup(open.id, name))}
          />
        )
      }
      onClose={onClose}
      onBack={open ? back : undefined}
      wide
    >
      <div className="space-y-4 text-sm">
        {!open && (
          <div className="flex gap-2">
            <label className="relative min-w-0 flex-1">
              <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-ink-400" />
              <input
                type="search"
                className={`${fieldClass} w-full py-2.5 pl-9`}
                placeholder="Buscar grupo, ou digite o nome de um novo"
                aria-label="Buscar ou criar grupo"
                maxLength={120}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  // Enter opens the only match; it never creates a group
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (shown.length === 1) setOpenId(shown[0].id);
                  }
                }}
              />
            </label>
            <button
              type="button"
              disabled={!query.trim() || busy === "new-group"}
              onClick={() => void addGroup()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-brand-700 disabled:bg-ink-100 disabled:text-ink-400 disabled:shadow-none"
            >
              {busy === "new-group" ? <Spinner /> : <Icon name="plus" />}
              Criar grupo
            </button>
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <input ref={fileInput} type="file" accept={ACCEPT} className="hidden" onChange={(e) => { onFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
        {!groups ? (
          !error && <LoadingBlock />
        ) : open ? (
          <GroupDetail
            group={open}
            groups={groups}
            busy={busy}
            onPick={onPick}
            run={run}
            onBack={back}
            progress={progress}
            onAdd={() => chooseFile({ kind: "add", groupId: open.id })}
            onDropFiles={(files) => void addFiles(open.id, files)}
            onReorder={(ids) => void reorder(open.id, ids)}
            onReplace={(logo) => chooseFile({ kind: "replace", logo })}
            selection={onPickMany ? { active: selecting, picked: pickedIds, onToggleMode: toggleSelecting, onToggle: togglePick } : undefined}
          />
        ) : groups.length === 0 ? (
          <Empty icon="folder" title="Nenhum logo guardado ainda">
            Digite o nome da empresa acima e clique em <b>Criar grupo</b>.
          </Empty>
        ) : shown.length === 0 ? (
          <Empty icon="search" title={`Nenhum grupo encontrado para “${query.trim()}”`}>
            Clique em <b>Criar grupo</b> para criá-lo.
          </Empty>
        ) : (
          <div ref={gridRef} className="-m-1 grid max-h-[62vh] grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {shown.map((g) => (
              <GroupTile key={g.id} group={g} highlighted={g.id === highlight} picked={selecting ? g.logos.filter((l) => pickedIds.has(l.id)).length : 0} onOpen={() => setOpenId(g.id)} />
            ))}
          </div>
        )}
        {selecting && onPickMany && (
          <SelectionBar
            picked={picked}
            groups={groups ?? []}
            onUnpick={togglePick}
            onClear={() => setPicked([])}
            onCancel={toggleSelecting}
            onInsert={() => onPickMany(picked)}
          />
        )}
      </div>
    </Modal>
  );
}

/** While picking: the logos picked so far (from any group), and the button that inserts them all. */
function SelectionBar({
  picked,
  groups,
  onUnpick,
  onClear,
  onCancel,
  onInsert,
}: {
  picked: LogoView[];
  groups: LogoGroupView[];
  onUnpick: (logo: LogoView) => void;
  onClear: () => void;
  onCancel: () => void;
  onInsert: () => void;
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const fromGroups = new Set(picked.map((l) => l.groupId)).size;
  const groupName = (id: string) => groups.find((g) => g.id === id)?.name;
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50 px-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-brand-900">
          {picked.length === 0 ? "Clique nos logos para selecionar" : `${plural(picked.length)} selecionado${picked.length === 1 ? "" : "s"}`}
          {fromGroups > 1 && <span className="font-normal text-brand-700"> · de {fromGroups} grupos</span>}
        </p>
        {picked.length > 0 ? (
          <ul className="mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5">
            {picked.map((logo) => {
              const label = [logo.name, groupName(logo.groupId)].filter(Boolean).join(" · ");
              return (
                <li key={logo.id} className="shrink-0">
                  <button
                    type="button"
                    title={`${label} — clique para tirar da seleção`}
                    aria-label={`Tirar ${logo.name} da seleção`}
                    onClick={() => onUnpick(logo)}
                    className={`group/chip relative flex h-10 w-14 items-center justify-center overflow-hidden rounded-lg border border-brand-200 ${checker}`}
                  >
                    <Thumbnail assetId={logo.asset.id} alt="" className="max-h-full max-w-full object-contain p-1" />
                    <span className="absolute inset-0 flex items-center justify-center bg-ink-900/50 text-white opacity-0 transition-opacity group-hover/chip:opacity-100">
                      <Icon name="close" className="h-4 w-4" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-xs text-brand-700">Dá para escolher em vários grupos: a seleção continua ao voltar e abrir outro.</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {picked.length > 0 && (
          <button type="button" className={`${toolButton} text-brand-800 hover:bg-white`} onClick={onClear}>
            Limpar
          </button>
        )}
        <button type="button" className={`${toolButton} text-ink-600 hover:bg-white`} onClick={onCancel}>
          Cancelar
        </button>
        <button type="button" disabled={picked.length === 0} className={`${toolButton} bg-brand-600 text-white shadow-sm hover:bg-brand-700 disabled:bg-ink-200 disabled:text-ink-400 disabled:shadow-none`} onClick={onInsert}>
          <Icon name="plus" className="h-3.5 w-3.5" /> Inserir {picked.length > 1 ? plural(picked.length) : picked.length === 1 ? "logo" : ""}
        </button>
      </div>
    </div>
  );
}

/** A name that turns into an input when clicked; Enter or leaving saves, Escape cancels. */
function EditableName({ value, label, className, onSave }: { value: string; label: string; className: string; onSave: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  const cancelled = useRef(false);

  if (editing) {
    return (
      <input
        autoFocus
        defaultValue={value}
        maxLength={120}
        aria-label={label}
        onFocus={(e) => e.target.select()}
        className={`${className} w-full min-w-0 rounded-md border border-brand-300 bg-white px-1.5 py-0.5 ring-2 ring-brand-100 outline-none`}
        onBlur={(e) => {
          setEditing(false);
          const name = e.target.value.trim();
          if (!cancelled.current && name && name !== value) onSave(name);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          if (e.key === "Escape") {
            // keeps the modal open: Escape only cancels the rename
            e.stopPropagation();
            cancelled.current = true;
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
    );
  }
  return (
    <button
      type="button"
      title="Clique para renomear"
      onClick={() => {
        cancelled.current = false;
        setEditing(true);
      }}
      className={`${className} block cursor-text truncate rounded-md border border-transparent px-1.5 py-0.5 text-left transition-colors hover:border-ink-200 hover:bg-ink-50`}
    >
      {value}
    </button>
  );
}

function Empty({ icon, title, children }: { icon: keyof typeof ICONS; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-ink-200 px-6 py-12 text-center">
      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-ink-50 text-ink-400">
        <Icon name={icon} className="h-5 w-5" />
      </span>
      <p className="font-semibold text-ink-800">{title}</p>
      <p className="text-ink-500">{children}</p>
    </div>
  );
}

/** A square in the grid of groups: up to four of its logos and its name. */
function GroupTile({ group, highlighted, picked, onOpen }: { group: LogoGroupView; highlighted: boolean; /** Logos of this group picked so far. */ picked: number; onOpen: () => void }) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const preview = group.logos.slice(0, 4);
  return (
    <button
      type="button"
      data-group={group.id}
      onClick={onOpen}
      title={`Abrir ${group.name}`}
      className={`group relative flex aspect-square flex-col overflow-hidden rounded-2xl border bg-white text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-brand-500 ${
        highlighted ? "border-brand-500 ring-4 ring-brand-100" : "border-ink-200"
      }`}
    >
      <span className={`grid min-h-0 flex-1 gap-1.5 bg-white p-2.5 ${preview.length > 1 ? "grid-cols-2 grid-rows-2" : "grid-cols-1"}`}>
        {preview.length === 0 ? (
          <span className="flex flex-col items-center justify-center gap-1 text-ink-300">
            <Icon name="folder" className="h-7 w-7" />
            <span className="text-[11px] font-medium text-ink-400">Vazio</span>
          </span>
        ) : (
          preview.map((logo) => (
            <span key={logo.id} className="flex min-h-0 items-center justify-center overflow-hidden p-1">
              <Thumbnail assetId={logo.asset.id} alt="" className="max-h-full max-w-full object-contain" />
            </span>
          ))
        )}
      </span>
      <span className="flex items-center gap-2 border-t border-ink-100 px-3 py-2.5">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-ink-900">{group.name}</span>
          <span className="block text-xs text-ink-400">
            {plural(group.logos.length)}
            {picked > 0 && <span className="font-semibold text-brand-700"> · {picked} selecionado{picked === 1 ? "" : "s"}</span>}
          </span>
        </span>
        <Icon name="chevron" className="h-4 w-4 text-ink-300 transition-colors group-hover:text-brand-500" />
      </span>
    </button>
  );
}

/** One group opened: a toolbar (rename, add, remove) and its logos. */
function GroupDetail({
  group,
  groups,
  busy,
  onPick,
  run,
  onBack,
  progress,
  onAdd,
  onDropFiles,
  onReorder,
  onReplace,
  selection,
}: {
  group: LogoGroupView;
  groups: LogoGroupView[];
  busy: string | null;
  onPick?: (asset: AssetView) => void;
  run: Run;
  onBack: () => void;
  progress: { done: number; total: number } | null;
  onAdd: () => void;
  onDropFiles: (files: File[]) => void;
  /** The group's logo ids in the new order. */
  onReorder: (logoIds: string[]) => void;
  onReplace: (logo: LogoView) => void;
  /** Picking several logos (in the editor): the mode, the picks and how to change them. */
  selection?: { active: boolean; picked: Set<string>; onToggleMode: () => void; onToggle: (logo: LogoView) => void };
}) {
  const [confirming, setConfirming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const selecting = Boolean(selection?.active);
  /** The card being dragged to reorder, and the order shown meanwhile. */
  const [dragId, setDragId] = useState<string | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const logos = order ? order.map((id) => group.logos.find((l) => l.id === id)).filter((l): l is LogoView => !!l) : group.logos;
  // no reordering while picking: a click there means "pick"
  const sortable = group.logos.length > 1 && !selecting;
  const adding = busy === `add:${group.id}`;
  const sending = adding && progress && progress.total > 1 ? `Enviando ${progress.done + 1} de ${progress.total}…` : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-xl bg-ink-50 px-3 py-2">
        <span className="text-xs font-semibold text-ink-500">{plural(group.logos.length)}</span>
        {busy === `group:${group.id}` && <Spinner />}
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {confirming ? (
            <>
              <span className="mr-1 text-xs font-medium text-red-700">
                Remover o grupo{group.logos.length > 0 ? ` e seus ${plural(group.logos.length)}` : ""}?
              </span>
              <button
                type="button"
                className={`${toolButton} bg-red-600 text-white hover:bg-red-700`}
                onClick={async () => {
                  if (await run(`group:${group.id}`, () => deleteLogoGroup(group.id))) onBack();
                }}
              >
                Remover
              </button>
              <button type="button" className={`${toolButton} text-ink-600 hover:bg-white`} onClick={() => setConfirming(false)}>
                Cancelar
              </button>
            </>
          ) : (
            <>
              <button type="button" className={`${toolButton} text-ink-600 hover:bg-white hover:text-red-700`} onClick={() => setConfirming(true)}>
                <Icon name="trash" className="h-3.5 w-3.5" /> Remover grupo
              </button>
              {selection && group.logos.length > 0 && (
                <button
                  type="button"
                  aria-pressed={selecting}
                  title={selecting ? "Sair da seleção (desmarca todos)" : "Escolher vários logos, deste e de outros grupos, para inserir de uma vez"}
                  className={`${toolButton} ${selecting ? "bg-brand-100 text-brand-800 ring-1 ring-brand-300 hover:bg-brand-200" : "text-ink-600 hover:bg-white hover:text-brand-700"}`}
                  onClick={selection.onToggleMode}
                >
                  <Icon name="check" className="h-3.5 w-3.5" /> {selecting ? "Selecionando" : "Selecionar"}
                </button>
              )}
              <button type="button" disabled={adding} className={`${toolButton} bg-brand-600 text-white shadow-sm hover:bg-brand-700`} onClick={onAdd}>
                {adding ? <Spinner /> : <Icon name="plus" className="h-3.5 w-3.5" />} {sending ?? "Adicionar logos"}
              </button>
            </>
          )}
        </div>
      </div>

      <div
        className="-m-1 grid max-h-[58vh] grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-3 md:grid-cols-4"
        // dropping a card between the others counts too
        onDragOver={(e) => {
          if (dragId) e.preventDefault();
        }}
        onDrop={(e) => {
          if (dragId) e.preventDefault();
        }}
      >
        {logos.map((logo) => (
          <div
            key={logo.id}
            draggable={sortable}
            title={sortable ? "Arraste para mudar a ordem" : undefined}
            onDragStart={(e) => {
              e.dataTransfer.setData(LOGO_DRAG, logo.id);
              e.dataTransfer.effectAllowed = "move";
              setDragId(logo.id);
              setOrder(group.logos.map((l) => l.id));
            }}
            onDragOver={(e) => {
              if (!dragId || !order) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              const from = order.indexOf(dragId);
              const to = order.indexOf(logo.id);
              if (from === to || to < 0) return;
              // the card being dragged takes the place of the one under the pointer
              const next = [...order];
              next.splice(from, 1);
              next.splice(to, 0, dragId);
              setOrder(next);
            }}
            onDragEnd={(e) => {
              const ids = order;
              setDragId(null);
              setOrder(null);
              // dropEffect "none": cancelled (Esc, or dropped outside the grid)
              if (ids && e.dataTransfer.dropEffect !== "none" && ids.some((id, i) => id !== group.logos[i]?.id)) onReorder(ids);
            }}
            className={`transition-opacity ${sortable ? "cursor-grab active:cursor-grabbing" : ""} ${
              dragId === logo.id ? "rounded-2xl opacity-40 outline-2 outline-dashed outline-brand-400" : ""
            }`}
          >
            <LogoCard
              logo={logo}
              groups={groups}
              busy={busy === `logo:${logo.id}`}
              onPick={onPick}
              run={run}
              onReplace={() => onReplace(logo)}
              pick={selecting && selection ? { picked: selection.picked.has(logo.id), onToggle: () => selection.onToggle(logo) } : undefined}
            />
          </div>
        ))}
        <button
          type="button"
          onClick={onAdd}
          disabled={adding}
          onDragOver={(e) => {
            // files from the computer, not a card being reordered
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            if (!adding) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDragging(false);
            if (!adding) onDropFiles(Array.from(e.dataTransfer.files));
          }}
          className={`flex min-h-48 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed p-4 text-center transition-colors hover:border-brand-300 hover:bg-brand-50/50 hover:text-brand-700 disabled:opacity-60 ${
            dragging ? "border-brand-400 bg-brand-50 text-brand-700" : "border-ink-200 text-ink-500"
          }`}
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink-50">{adding ? <Spinner /> : <Icon name="plus" className="h-5 w-5" />}</span>
          <span className="text-sm font-semibold">{sending ?? "Adicionar logos"}</span>
          <span className="text-[11px] text-ink-400">Clique ou arraste um ou mais arquivos · {FORMATS}, até 15 MB cada</span>
        </button>
      </div>
    </div>
  );
}

/** A logo: preview (click inserts it, in the editor), name, size and ⋯ menu. */
function LogoCard({
  logo,
  groups,
  busy,
  onPick,
  run,
  onReplace,
  pick,
}: {
  logo: LogoView;
  groups: LogoGroupView[];
  busy: boolean;
  onPick?: (asset: AssetView) => void;
  run: Run;
  onReplace: () => void;
  /** Picking several: a click picks or unpicks instead of inserting. */
  pick?: { picked: boolean; onToggle: () => void };
}) {
  // reads the mutable resource cache: React Compiler must not memoize it
  "use no memo";
  const [confirming, setConfirming] = useState(false);
  const [viewing, setViewing] = useState(false);
  /** The original file: fetched only to enlarge or download (the card shows the thumbnail). */
  const url = resources.asset(logo.asset.id)?.url;
  const view = () => {
    resources.remember(logo.asset);
    setViewing(true);
  };
  const key = `logo:${logo.id}`;
  const others = groups.filter((g) => g.id !== logo.groupId);

  /** Saves the image as "<logo name>.png|jpg" (WEBP/AVIF/SVG were stored as PNG). */
  const download = async () => {
    const save = (href: string) => {
      const a = document.createElement("a");
      a.href = href;
      a.download = `${logo.name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "logo"}.${logo.asset.mime === "image/jpeg" ? "jpg" : "png"}`;
      a.click();
    };
    // already loaded to enlarge it (a local blob URL); otherwise fetched now
    if (url) return save(url);
    await run(key, async () => {
      const blob = await (await request(`/api/template-assets/${logo.asset.id}/file`)).blob();
      const href = URL.createObjectURL(blob);
      save(href);
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
    });
  };

  const preview = (
    <span className={`relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden ${checker}`}>
      <Thumbnail assetId={logo.asset.id} alt={logo.name} className="max-h-full max-w-full object-contain p-3" />
      {pick ? (
        <>
          <span
            aria-hidden
            className={`absolute top-2 left-2 flex h-5 w-5 items-center justify-center rounded-full border-2 shadow-sm transition-colors ${
              pick.picked ? "border-brand-600 bg-brand-600 text-white" : "border-ink-300 bg-white/90 text-transparent group-hover/preview:border-brand-400"
            }`}
          >
            <Icon name="check" className="h-3 w-3" />
          </span>
          {pick.picked && <span aria-hidden className="pointer-events-none absolute inset-0 bg-brand-500/10" />}
        </>
      ) : (
        onPick && (
          <span className="absolute inset-0 flex items-center justify-center bg-brand-900/0 opacity-0 transition group-hover/preview:bg-brand-900/40 group-hover/preview:opacity-100">
            <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-brand-700 shadow">Inserir</span>
          </span>
        )
      )}
      {busy && (
        <span className="absolute inset-0 flex items-center justify-center bg-white/70">
          <Spinner />
        </span>
      )}
    </span>
  );

  return (
    <div className={`flex flex-col overflow-hidden rounded-2xl border bg-white shadow-sm transition hover:shadow-md ${pick?.picked ? "border-brand-500 ring-2 ring-brand-200" : "border-ink-200"}`}>
      {pick ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={pick.picked}
          aria-label={`Selecionar ${logo.name}`}
          onClick={pick.onToggle}
          className="group/preview block focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500"
        >
          {preview}
        </button>
      ) : onPick ? (
        <button type="button" title="Inserir no template" onClick={() => onPick(logo.asset)} className="group/preview block focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
          {preview}
        </button>
      ) : (
        <button type="button" title="Visualizar" onClick={view} className="block w-full cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
          {preview}
        </button>
      )}
      <div className="flex items-start gap-1 border-t border-ink-100 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <EditableName
            value={logo.name}
            label="Nome do logo"
            className="-mx-1.5 text-sm font-semibold text-ink-900"
            onSave={(name) => void run(key, () => updateLogo(logo.id, { name }))}
          />
          {confirming ? (
            <div className="mt-1 flex items-center gap-1">
              <span className="text-xs font-medium text-red-700">Remover?</span>
              <button type="button" className="rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700" onClick={() => void run(key, () => deleteLogo(logo.id))}>
                Sim
              </button>
              <button type="button" className="rounded-md px-2 py-0.5 text-[11px] font-semibold text-ink-600 hover:bg-ink-100" onClick={() => setConfirming(false)}>
                Não
              </button>
            </div>
          ) : (
            <p className="mt-0.5 text-xs text-ink-400">
              {logo.asset.width}×{logo.asset.height} px · {bytes(logo.asset.sizeBytes)}
            </p>
          )}
        </div>
        <LogoMenu
          others={others}
          onRemove={() => setConfirming(true)}
          onReplace={onReplace}
          onDownload={() => void download()}
          onView={view}
          onMove={(g) => void run(key, () => updateLogo(logo.id, { groupId: g.id }))}
          onCopy={(g) => void run(key, () => createLogo({ groupId: g.id, name: logo.name, assetId: logo.asset.id }))}
        />
      </div>
      {viewing && (
        <LogoViewer
          logo={logo}
          url={url ?? null}
          busy={busy}
          others={others}
          onClose={() => setViewing(false)}
          onPick={onPick}
          onRename={(name) => void run(key, () => updateLogo(logo.id, { name }))}
          onReplace={onReplace}
          onDownload={() => void download()}
          onMove={(g) => void run(key, () => updateLogo(logo.id, { groupId: g.id }))}
          onCopy={(g) => void run(key, () => createLogo({ groupId: g.id, name: logo.name, assetId: logo.asset.id }))}
          onRemove={() => void run(key, () => deleteLogo(logo.id))}
        />
      )}
    </div>
  );
}

type Backdrop = "grid" | "light" | "dark";
const BACKDROPS: { id: Backdrop; label: string; className: string }[] = [
  { id: "grid", label: "Transparência", className: "bg-[repeating-conic-gradient(#e9ecef_0%_25%,#fff_0%_50%)] bg-[length:24px_24px]" },
  { id: "light", label: "Claro", className: "bg-white" },
  { id: "dark", label: "Escuro", className: "bg-ink-900" },
];
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** A modal with a logo enlarged: zoom (wheel, buttons, + − 0), pan by dragging,
 *  and a light, dark or transparency-grid background. Portaled to <body> so
 *  the modal's scrolling and blur don't affect it; Escape closes only it. */
function LogoViewer({
  logo,
  url,
  busy,
  others,
  onClose,
  onPick,
  onRename,
  onReplace,
  onDownload,
  onMove,
  onCopy,
  onRemove,
}: {
  logo: LogoView;
  url: string | null;
  busy: boolean;
  others: LogoGroupView[];
  onClose: () => void;
  /** In the editor: inserts the logo in the template. */
  onPick?: (asset: AssetView) => void;
  onRename: (name: string) => void;
  onReplace: () => void;
  onDownload: () => void;
  onMove: (group: LogoGroupView) => void;
  onCopy: (group: LogoGroupView) => void;
  onRemove: () => void;
}) {
  const [backdrop, setBackdrop] = useState<Backdrop>("grid");
  const [confirming, setConfirming] = useState(false);
  /** A group list (Mover/Copiar) is open: Escape closes it, not the viewer. */
  const [picking, setPicking] = useState(false);
  /** 1 = fits the stage. */
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [panning, setPanning] = useState(false);

  const zoomTo = (z: number) => {
    const next = clampZoom(z);
    setZoom(next);
    if (next <= 1) setPan({ x: 0, y: 0 });
  };
  const fit = () => zoomTo(1);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // typing the name ("-", "0"…), or a group list open: not for the viewer
      if (picking || e.target instanceof HTMLInputElement) return;
      const keys: Record<string, () => void> = {
        Escape: onClose,
        "+": () => setZoom((z) => clampZoom(z * 1.25)),
        "=": () => setZoom((z) => clampZoom(z * 1.25)),
        "-": () => zoomTo(zoom / 1.25),
        "0": fit,
      };
      const action = keys[e.key];
      if (!action) return;
      // the modal underneath must not react (Escape would close or go back)
      e.stopPropagation();
      e.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  // wheel zoom needs a non-passive listener to keep the page from scrolling
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => {
        const next = clampZoom(z * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
        if (next <= 1) setPan({ x: 0, y: 0 });
        return next;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const tool = "flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-xs font-semibold text-ink-600 transition-colors hover:bg-ink-100 hover:text-ink-900 disabled:opacity-40";
  const action =
    "inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 transition-colors hover:bg-ink-100 hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-50";
  const current = BACKDROPS.find((b) => b.id === backdrop)!;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Visualizar ${logo.name}`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-900/50 p-4 backdrop-blur-sm"
      onMouseDown={onClose}
    >
      <div className="flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 border-b border-ink-200 px-6 py-4">
          <div className="min-w-0">
            <h2 className="min-w-0 truncate">
              <EditableName key={logo.name} value={logo.name} label="Nome do logo" className="-mx-1.5 text-lg font-bold text-ink-900" onSave={onRename} />
            </h2>
            <p className="text-xs text-ink-400">
              {logo.asset.width}×{logo.asset.height} px · {bytes(logo.asset.sizeBytes)}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" title="Fechar (Esc)" className="rounded-xl px-3 py-1.5 text-sm font-medium text-ink-600 hover:bg-ink-100">
            ✕
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 px-6 pt-4">
          <div role="radiogroup" aria-label="Fundo" className="flex rounded-xl bg-ink-100 p-0.5">
            {BACKDROPS.map((b) => (
              <button
                key={b.id}
                type="button"
                role="radio"
                aria-checked={backdrop === b.id}
                onClick={() => setBackdrop(b.id)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  backdrop === b.id ? "bg-white text-ink-900 shadow-sm" : "text-ink-500 hover:text-ink-800"
                }`}
              >
                <span aria-hidden className={`h-3 w-3 rounded-full border border-ink-300 ${b.className} bg-[length:6px_6px]`} />
                {b.label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-0.5 rounded-xl border border-ink-200 p-0.5">
            <button type="button" className={tool} aria-label="Diminuir zoom" title="Diminuir (−)" disabled={zoom <= MIN_ZOOM} onClick={() => zoomTo(zoom / 1.25)}>
              <Icon name="minus" />
            </button>
            <button type="button" className={`${tool} w-14 tabular-nums`} title="Ajustar (0)" onClick={fit}>
              {Math.round(zoom * 100)}%
            </button>
            <button type="button" className={tool} aria-label="Aumentar zoom" title="Aumentar (+)" disabled={zoom >= MAX_ZOOM} onClick={() => zoomTo(zoom * 1.25)}>
              <Icon name="plus" />
            </button>
            <button type="button" className={tool} aria-label="Ajustar" title="Ajustar (0)" onClick={fit}>
              <Icon name="fit" />
            </button>
          </div>
        </div>

        <div className="px-6 pt-3 pb-4">
          <div
            ref={stage}
            onPointerDown={(e) => {
              if (zoom <= 1) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
              setPanning(true);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d) setPan({ x: d.panX + (e.clientX - d.x) / zoom, y: d.panY + (e.clientY - d.y) / zoom });
            }}
            onPointerUp={() => {
              drag.current = null;
              setPanning(false);
            }}
            onPointerCancel={() => {
              drag.current = null;
              setPanning(false);
            }}
            onDoubleClick={() => (zoom > 1 ? fit() : zoomTo(2))}
            className={`relative flex h-[55vh] max-h-[480px] min-h-56 w-full touch-none items-center justify-center overflow-hidden rounded-xl border border-ink-200 transition-colors select-none ${current.className} ${
              zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"
            }`}
          >
            {url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={url}
                alt={logo.name}
                draggable={false}
                className="max-h-full max-w-full object-contain p-6"
                style={{ transform: `scale(${zoom}) translate(${pan.x}px, ${pan.y}px)`, transition: panning ? "none" : "transform 120ms ease-out" }}
              />
            ) : (
              <Spinner />
            )}
            {busy && (
              <span className="absolute inset-0 flex items-center justify-center bg-white/60">
                <Spinner />
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-ink-200 bg-ink-50/60 px-6 py-3">
          {confirming ? (
            <>
              <span className="mr-1 text-sm font-medium text-red-700">Remover este logo?</span>
              <button type="button" disabled={busy} className={`${action} bg-red-600 text-white hover:bg-red-700 hover:text-white`} onClick={onRemove}>
                <Icon name="trash" /> Remover
              </button>
              <button type="button" className={action} onClick={() => setConfirming(false)}>
                Cancelar
              </button>
            </>
          ) : (
            <>
              <button type="button" disabled={busy} className={`${action} hover:bg-red-50 hover:text-red-700`} onClick={() => setConfirming(true)}>
                <Icon name="trash" /> Remover
              </button>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
                <button type="button" disabled={busy} className={action} onClick={onReplace}>
                  <Icon name="replace" /> Substituir
                </button>
                <button type="button" className={action} onClick={onDownload}>
                  <Icon name="download" /> Download
                </button>
                <GroupPicker label="Mover" icon="move" others={others} className={action} onOpenChange={setPicking} onPick={onMove} />
                <GroupPicker label="Copiar" icon="copy" others={others} className={action} onOpenChange={setPicking} onPick={onCopy} />
                {onPick && (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-brand-700"
                    onClick={() => onPick(logo.asset)}
                  >
                    <Icon name="plus" /> Inserir no template
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** The ⋯ menu of a logo, a Popover (the scrolling grid and the modal don't
 *  clip it); "Mover para" and "Copiar para" swap the menu for the list of groups. */
function LogoMenu({
  others,
  onRemove,
  onReplace,
  onDownload,
  onView,
  onMove,
  onCopy,
}: {
  others: LogoGroupView[];
  onRemove: () => void;
  onReplace: () => void;
  onDownload: () => void;
  onView: () => void;
  onMove: (group: LogoGroupView) => void;
  onCopy: (group: LogoGroupView) => void;
}) {
  const [pane, setPane] = useState<"main" | "move" | "copy">("main");
  const { open, setOpen, close, trigger } = usePopover(() => setPane("main"));

  const pick = (fn: () => void) => () => {
    close();
    fn();
  };

  return (
    <div className="relative -mr-1.5 shrink-0">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Ações do logo"
        onClick={() => (open ? close() : setOpen(true))}
        className={`flex h-7 w-7 items-center justify-center rounded-lg text-ink-400 transition-colors hover:bg-ink-100 hover:text-ink-700 ${open ? "bg-ink-100 text-ink-700" : ""}`}
      >
        <Icon name="dots" />
      </button>
      {open && (
        <Popover anchor={trigger} align="end" role="menu" label="Ações do logo" onClose={close} className="w-56 p-1.5">
          {pane === "main" ? (
            <>
              <button role="menuitem" type="button" className={menuItem} onClick={pick(onView)}>
                <Icon name="eye" className="h-4 w-4 text-ink-400" /> Visualizar
              </button>
              <button role="menuitem" type="button" className={menuItem} onClick={pick(onReplace)}>
                <Icon name="replace" className="h-4 w-4 text-ink-400" /> Substituir imagem
              </button>
              <button role="menuitem" type="button" className={menuItem} onClick={pick(onDownload)}>
                <Icon name="download" className="h-4 w-4 text-ink-400" /> Download
              </button>
              <button role="menuitem" type="button" className={menuItem} disabled={others.length === 0} onClick={() => setPane("move")}>
                <Icon name="move" className="h-4 w-4 text-ink-400" /> <span className="flex-1">Mover para…</span>
                <Icon name="chevron" className="h-3.5 w-3.5 text-ink-300" />
              </button>
              <button role="menuitem" type="button" className={menuItem} disabled={others.length === 0} onClick={() => setPane("copy")}>
                <Icon name="copy" className="h-4 w-4 text-ink-400" /> <span className="flex-1">Copiar para…</span>
                <Icon name="chevron" className="h-3.5 w-3.5 text-ink-300" />
              </button>
              {others.length === 0 && <p className="px-2.5 pb-1 text-[11px] text-ink-400">Crie outro grupo para mover ou copiar.</p>}
              <div className="my-1 border-t border-ink-100" />
              <button role="menuitem" type="button" className={`${menuItem} text-red-700 hover:bg-red-50`} onClick={pick(onRemove)}>
                <Icon name="trash" className="h-4 w-4" /> Remover
              </button>
            </>
          ) : (
            <>
              <button type="button" className={`${menuItem} text-xs font-semibold text-ink-500`} onClick={() => setPane("main")}>
                <Icon name="back" className="h-3.5 w-3.5" /> {pane === "move" ? "Mover para" : "Copiar para"}
              </button>
              <div className="my-1 border-t border-ink-100" />
              <div className="max-h-56 overflow-y-auto">
                {others.map((g) => (
                  <button key={g.id} role="menuitem" type="button" className={menuItem} onClick={pick(() => (pane === "move" ? onMove : onCopy)(g))}>
                    <Icon name="folder" className="h-4 w-4 text-ink-400" />
                    <span className="min-w-0 flex-1 truncate">{g.name}</span>
                    <span className="text-[11px] text-ink-400">{g.logos.length}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </Popover>
      )}
    </div>
  );
}

const menuItem =
  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-ink-700 transition-colors hover:bg-ink-100/70 disabled:cursor-not-allowed disabled:text-ink-300 disabled:hover:bg-transparent";

/** The open state of a menu shown in a Popover (Popover.tsx: it opens by the
 *  button, inside the window, over the modal; a click outside or Escape
 *  closes it, and Escape doesn't reach the modals). */
function usePopover(onClosed?: () => void) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);

  const onClosedRef = useRef(onClosed);
  useEffect(() => {
    onClosedRef.current = onClosed;
  });
  const close = () => {
    setOpen(false);
    onClosedRef.current?.();
  };

  return { open, setOpen, close, trigger };
}

/** A button that opens the list of the other groups (Mover para / Copiar para, in the viewer). */
function GroupPicker({
  label,
  icon,
  others,
  className,
  onOpenChange,
  onPick,
}: {
  label: string;
  icon: keyof typeof ICONS;
  others: LogoGroupView[];
  className: string;
  onOpenChange: (open: boolean) => void;
  onPick: (group: LogoGroupView) => void;
}) {
  const { open, setOpen, close, trigger } = usePopover(() => onOpenChange(false));
  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={others.length === 0}
        title={others.length === 0 ? "Crie outro grupo para mover ou copiar" : undefined}
        onClick={() => {
          if (open) return close();
          setOpen(true);
          onOpenChange(true);
        }}
        className={`${className} ${open ? "bg-ink-100 text-ink-900" : ""}`}
      >
        <Icon name={icon} /> {label}
        <Icon name="chevron" className={`h-3 w-3 transition-transform ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      {open && (
        <Popover anchor={trigger} align="end" role="menu" label={label} onClose={close} className="max-h-64 w-56 p-1.5">
          {others.map((g) => (
            <button
              key={g.id}
              role="menuitem"
              type="button"
              className={menuItem}
              onClick={() => {
                close();
                onPick(g);
              }}
            >
              <Icon name="folder" className="h-4 w-4 text-ink-400" />
              <span className="min-w-0 flex-1 truncate">{g.name}</span>
              <span className="text-[11px] text-ink-400">{g.logos.length}</span>
            </button>
          ))}
        </Popover>
      )}
    </div>
  );
}
