"use client";

// Filters of the dashboards (docs/cursos-alunos-dashboards/design.md §7),
// in one row above the charts and kept in the URL (shareable link):
// period (default: current year), course, edition, origin, program, area,
// level and modality.

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FILTER_KEYS, defaultPeriod, type DashboardFilters } from "@/lib/analysis";
import { LEVELS, MODALITIES, getLists, listCourses, listEditions, type Course, type Edition, type Lists } from "@/lib/catalog";
import { fieldClass } from "./ui";

/** The filters in the URL; without from/to in it, the current year. */
export function useDashboardFilters(): DashboardFilters {
  const params = useSearchParams();
  const key = params.toString();
  return useMemo(() => {
    const filters: DashboardFilters = {};
    for (const k of FILTER_KEYS) {
      const value = params.get(k);
      if (value) filters[k] = value;
    }
    if (!params.has("from") && !params.has("to")) Object.assign(filters, defaultPeriod());
    return filters;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

type PeriodPreset = "year" | "last_year" | "12m" | "all" | "custom";

function presetOf(f: DashboardFilters): PeriodPreset {
  const year = new Date().getFullYear();
  if (!f.from && !f.to) return "all";
  if (f.from === `${year}-01-01` && f.to === `${year}-12-31`) return "year";
  if (f.from === `${year - 1}-01-01` && f.to === `${year - 1}-12-31`) return "last_year";
  if (f.from === last12().from && f.to === last12().to) return "12m";
  return "custom";
}

function last12(): { from: string; to: string } {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth() - 11, 1);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { from: iso(start), to: iso(today) };
}

export function DashboardFilterBar({ filters }: { filters: DashboardFilters }) {
  const router = useRouter();
  const pathname = usePathname();
  const [lists, setLists] = useState<Lists | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loadedEditions, setLoadedEditions] = useState<{ course: string; items: Edition[] } | null>(null);
  const [custom, setCustom] = useState(presetOf(filters) === "custom");

  useEffect(() => {
    getLists().then(setLists, () => setLists(null));
    listCourses({}).then(setCourses, () => setCourses([]));
  }, []);
  useEffect(() => {
    const course = filters.course;
    if (!course) return;
    listEditions(course).then(
      (items) => setLoadedEditions({ course, items }),
      () => setLoadedEditions({ course, items: [] })
    );
  }, [filters.course]);
  const editions = loadedEditions && loadedEditions.course === filters.course ? loadedEditions.items : [];

  const apply = (patch: DashboardFilters) => {
    const next: DashboardFilters = { ...filters, ...patch };
    if ("course" in patch) delete next.edition;
    const params = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const value = next[k];
      if (value) params.set(k, value);
    }
    // the period always goes in the URL (empty = open), so "Tudo" isn't read as the default year
    if (!next.from) params.set("from", "");
    if (!next.to) params.set("to", "");
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const preset = custom ? "custom" : presetOf(filters);
  const setPreset = (value: PeriodPreset) => {
    const year = new Date().getFullYear();
    setCustom(value === "custom");
    if (value === "year") apply({ from: `${year}-01-01`, to: `${year}-12-31` });
    if (value === "last_year") apply({ from: `${year - 1}-01-01`, to: `${year - 1}-12-31` });
    if (value === "12m") apply(last12());
    if (value === "all") apply({ from: "", to: "" });
  };

  const select = "min-w-0 " + fieldClass;
  const listSelect = (kind: "sources" | "programs" | "areas", key: "source" | "program" | "area", label: string) => (
    <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
      {label}
      <select className={select} value={filters[key] ?? ""} onChange={(e) => apply({ [key]: e.target.value })}>
        <option value="">Todas</option>
        {(lists?.[kind] ?? []).map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}
            {item.active ? "" : " (desativado)"}
          </option>
        ))}
      </select>
    </label>
  );
  const hasExtra = FILTER_KEYS.some((k) => k !== "from" && k !== "to" && filters[k]);

  return (
    <div className="rounded-2xl border border-ink-200/80 bg-white p-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
          Período (conclusão)
          <select className={select} value={preset} onChange={(e) => setPreset(e.target.value as PeriodPreset)}>
            <option value="year">Este ano</option>
            <option value="last_year">Ano passado</option>
            <option value="12m">Últimos 12 meses</option>
            <option value="all">Todo o período</option>
            <option value="custom">Personalizado…</option>
          </select>
        </label>
        {preset === "custom" && (
          <>
            <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
              De
              <input type="date" className={select} value={filters.from ?? ""} onChange={(e) => apply({ from: e.target.value })} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
              Até
              <input type="date" className={select} value={filters.to ?? ""} onChange={(e) => apply({ to: e.target.value })} />
            </label>
          </>
        )}
        <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
          Curso
          <select className={select} value={filters.course ?? ""} onChange={(e) => apply({ course: e.target.value })}>
            <option value="">Todos</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
          Edição
          <select
            className={select}
            value={filters.edition ?? ""}
            disabled={!filters.course}
            title={filters.course ? undefined : "Escolha um curso antes"}
            onChange={(e) => apply({ edition: e.target.value })}
          >
            <option value="">{filters.course ? "Todas" : "Escolha um curso"}</option>
            {editions.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
        {listSelect("sources", "source", "Origem")}
        {listSelect("programs", "program", "Programa")}
        {listSelect("areas", "area", "Área temática")}
        <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
          Nível
          <select className={select} value={filters.level ?? ""} onChange={(e) => apply({ level: e.target.value })}>
            <option value="">Todos</option>
            {Object.entries(LEVELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs font-semibold text-ink-500">
          Modalidade (da edição)
          <select className={select} value={filters.modality ?? ""} onChange={(e) => apply({ modality: e.target.value })}>
            <option value="">Todas</option>
            {Object.entries(MODALITIES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {hasExtra && (
        <button
          type="button"
          className="mt-3 text-xs font-semibold text-brand-700 hover:underline"
          onClick={() => apply({ course: "", edition: "", source: "", program: "", area: "", level: "", modality: "" })}
        >
          Limpar filtros (mantém o período)
        </button>
      )}
    </div>
  );
}
