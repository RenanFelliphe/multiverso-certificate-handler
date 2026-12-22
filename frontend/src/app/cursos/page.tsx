"use client";

// Courses: table with filters by attribute (kept in the URL, so the link
// can be shared — docs/navegacao.md §5).

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { ExportButtons } from "@/components/ExportButtons";
import { Alert, Card, EmptyState, LinkButton, LoadingBlock, Pill, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import {
  LEVELS,
  MODALITIES,
  formatHours,
  getLists,
  listCourses,
  type Course,
  type CourseFilters,
  type Lists,
} from "@/lib/catalog";

export default function CoursesPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          title="Cursos"
          description="Cursos do programa, com os atributos usados nas análises e as edições (turmas) de cada um."
          actions={<LinkButton href="/cursos/novo">+ Novo curso</LinkButton>}
        />
        <PageBody>
          <Suspense fallback={<LoadingBlock />}>
            <CourseList />
          </Suspense>
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

const FILTER_KEYS = ["q", "source", "program", "area", "level", "modality", "status"] as const;

function CourseList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filters: CourseFilters = Object.fromEntries(
    FILTER_KEYS.map((k) => [k, params.get(k) ?? ""]).filter(([, v]) => v)
  );
  const filterKey = params.toString();

  const [lists, setLists] = useState<Lists | null>(null);
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(filters.q ?? "");

  useEffect(() => {
    getLists().then(setLists, (err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    let alive = true;
    listCourses(Object.fromEntries(new URLSearchParams(filterKey)))
      .then((items) => alive && (setCourses(items), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [filterKey]);

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value);
    else next.delete(key);
    const text = next.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };

  // Text search: applied 300 ms after typing stops.
  useEffect(() => {
    if (search === (params.get("q") ?? "")) return;
    const timer = setTimeout(() => setFilter("q", search.trim()), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const anyFilter = FILTER_KEYS.some((k) => params.get(k));
  const select = (key: string, label: string, options: { value: string; label: string }[]) => (
    <select
      aria-label={label}
      className={fieldClass}
      value={params.get(key) ?? ""}
      onChange={(e) => setFilter(key, e.target.value)}
    >
      <option value="">{label}</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
  const listOptions = (items: Lists[keyof Lists] = []) =>
    items.map((i) => ({ value: i.id, label: i.active ? i.name : `${i.name} (desativado)` }));

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Buscar curso…"
          aria-label="Buscar curso"
          className={`${fieldClass} min-w-56 flex-1`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {select("source", "Origem", listOptions(lists?.sources))}
        {select("program", "Programa", listOptions(lists?.programs))}
        {select("area", "Área", listOptions(lists?.areas))}
        {select("level", "Nível", Object.entries(LEVELS).map(([value, label]) => ({ value, label })))}
        {select("modality", "Modalidade", Object.entries(MODALITIES).map(([value, label]) => ({ value, label })))}
        {select("status", "Ativos e inativos", [
          { value: "active", label: "Só ativos" },
          { value: "inactive", label: "Só inativos" },
        ])}
        {anyFilter && (
          <button
            type="button"
            className="px-2 text-sm font-semibold text-brand-700 hover:underline"
            onClick={() => {
              setSearch("");
              router.replace(pathname, { scroll: false });
            }}
          >
            Limpar filtros
          </button>
        )}
        <ExportButtons kind="courses" filters={filters} />
      </div>

      {error && <Alert kind="error">{error}</Alert>}

      {courses === null ? (
        <LoadingBlock />
      ) : courses.length === 0 ? (
        anyFilter ? (
          <EmptyState title="Nenhum curso com esses filtros." />
        ) : (
          <EmptyState title="Nenhum curso.">
            <Link href="/cursos/novo" className="font-semibold text-brand-700 hover:underline">
              Cadastre o primeiro
            </Link>{" "}
            — os certificados só podem ser importados para cursos cadastrados.
          </EmptyState>
        )
      ) : (
        <Card className="overflow-x-auto !p-0">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b border-ink-200 bg-ink-50/70 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
              <tr>
                <th className="px-5 py-3">Curso</th>
                <th className="px-3 py-3">Origem · Área</th>
                <th className="px-3 py-3">Nível · Modalidade</th>
                <th className="px-3 py-3 text-right">Carga</th>
                <th className="px-3 py-3 text-right">Edições</th>
                <th className="px-3 py-3 text-right">Certificados</th>
                <th className="px-5 py-3 text-right">Meta anual</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {courses.map((c) => (
                <tr key={c.id} className={c.active ? "hover:bg-brand-50/40" : "bg-ink-50/50 text-ink-500"}>
                  <td className="px-5 py-3">
                    <Link href={`/cursos/${c.id}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">
                      {c.name}
                    </Link>
                    {!c.active && (
                      <span className="ml-2">
                        <Pill tone="muted">inativo</Pill>
                      </span>
                    )}
                    {c.program && <p className="text-xs text-ink-400">{c.program.name}</p>}
                  </td>
                  <td className="px-3 py-3 text-ink-600">
                    {[c.source?.name, c.area?.name].filter(Boolean).join(" · ") || "—"}
                  </td>
                  <td className="px-3 py-3 text-ink-600">
                    {[c.level && LEVELS[c.level], c.defaultModality && MODALITIES[c.defaultModality]].filter(Boolean).join(" · ") ||
                      "—"}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{formatHours(c.defaultHours)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">
                    {c.editions}
                    {c.openEditions > 0 && <span className="text-xs text-leaf-600"> ({c.openEditions} aberta{c.openEditions > 1 ? "s" : ""})</span>}
                  </td>
                  <td className="px-3 py-3 text-right tabular-nums">{c.certificates}</td>
                  <td className="px-5 py-3 text-right tabular-nums">{c.annualGoal ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
