"use client";

// Course dashboard (plan C9; docs/cursos-alunos-dashboards/design.md §7.1):
// status, unique students, certified hours, time to signature, monthly
// evolution, goal × done, completion rate, per edition and the
// distribution by origin, program, area, level, modality and city.

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { BarList, ChartCard, ColumnChart, GoalMeter, NOT_INFORMED, StatusBar, Tile, bucketBars, compact, monthLabel, monthRange, monthsOf, percent } from "@/components/charts";
import { DashboardFilterBar, useDashboardFilters } from "@/components/DashboardFilters";
import { Alert, LinkButton, LoadingBlock } from "@/components/ui";
import { getCoursesDashboard, type Bucket, type CoursesDashboard, type DashboardFilters } from "@/lib/analysis";
import { RequireAuth } from "@/lib/auth";
import { LEVELS, MODALITIES, formatHours, formatPeriod } from "@/lib/catalog";

export default function CoursesDashboardPage() {
  return (
    <RequireAuth>
      <AppShell>
        <Suspense fallback={<LoadingBlock />}>
          <CoursesDashboardView />
        </Suspense>
      </AppShell>
    </RequireAuth>
  );
}

function CoursesDashboardView() {
  const filters = useDashboardFilters();
  const [data, setData] = useState<CoursesDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getCoursesDashboard(filters, controller.signal).then(
      (d) => {
        setData(d);
        setError(null);
      },
      (err: Error) => {
        if (err.name !== "AbortError") setError(err.message);
      }
    );
    return () => controller.abort();
  }, [filters]);

  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <>
      <PageHeader
        crumbs={[{ href: "/dashboards/cursos", label: "Análise" }]}
        title="Dashboard de cursos"
        description="Certificados, metas e conclusão. Concluinte = certificado não cancelado; o período é o da data de conclusão. Itens excluídos não entram."
        actions={
          <LinkButton href={`/dashboards/alunos${query ? `?${query}` : ""}`} variant="secondary">
            Dashboard de alunos →
          </LinkButton>
        }
      />
      <PageBody>
        <DashboardFilterBar filters={filters} />
        {error && <Alert kind="error">{error}</Alert>}
        {!data ? !error && <LoadingBlock /> : <CoursesContent data={data} filters={filters} />}
      </PageBody>
    </>
  );
}

function CoursesContent({ data, filters }: { data: CoursesDashboard; filters: DashboardFilters }) {
  const t = data.totals;
  const byMonth = new Map(data.byMonth.map((m) => [m.month, m]));
  const months = monthsOf(filters, data.byMonth.map((m) => m.month));
  const goals = data.byCourse.filter((c) => c.annualGoal);
  const d = data.distribution;

  const distribution = (title: string, rows: Bucket[], label: (b: Bucket) => string, fileBase: string, subtitle?: string) => (
    <ChartCard
      title={title}
      subtitle={subtitle ?? "Concluintes"}
      csv={{
        fileBase,
        headers: [title, "Concluintes", "Alunos únicos"],
        rows: rows.map((b) => [b.key === null ? NOT_INFORMED : label(b), b.count, b.students ?? null]),
      }}
    >
      <BarList items={bucketBars(rows, label).map((item, i) => ({ ...item, detail: `${rows[i].students ?? 0} aluno(s) único(s)` }))} />
    </ChartCard>
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Tile label="Concluintes" value={compact(t.certificates)} note={`${t.courses} curso(s) · ${t.editions} edição(ões)`} />
        <Tile label="Alunos únicos" value={compact(t.students)} />
        <Tile label="Assinados" value={compact(t.byStatus.signed)} note={t.certificates ? `${percent(t.byStatus.signed / t.certificates)} dos concluintes` : undefined} />
        <Tile label="Horas certificadas" value={formatHours(t.signedHours)} note="soma dos assinados" />
        <Tile
          label="Tempo até assinar"
          value={t.daysToSign === null ? "—" : `${t.daysToSign.toLocaleString("pt-BR")} d`}
          note="média da conclusão à assinatura"
        />
        <Tile
          label="Taxa de conclusão"
          value={data.completionRate.rate === null ? "sem dados" : percent(data.completionRate.rate)}
          note={
            data.completionRate.editions
              ? `${data.completionRate.concluintes} de ${data.completionRate.enrolled} inscritos (${data.completionRate.editions} edição(ões))`
              : "nenhuma edição informou inscritos"
          }
        />
      </div>

      <ChartCard
        title="Certificados por status"
        subtitle="Cancelados ficam fora do total"
        csv={{
          fileBase: "certificados-por-status",
          headers: ["Status", "Certificados"],
          rows: [
            ["Assinados", t.byStatus.signed],
            ["Aguardando assinatura", t.byStatus.inSigning],
            ["Pendentes", t.byStatus.pending],
            ["Cancelados", t.byStatus.canceled],
          ],
        }}
      >
        <StatusBar byStatus={t.byStatus} />
      </ChartCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Concluintes por mês"
          subtitle="Pelo mês da data de conclusão"
          csv={{
            fileBase: "concluintes-por-mes",
            headers: ["Mês", "Concluintes", "Assinados no mês"],
            rows: months.map((m) => [m, byMonth.get(m)?.concluintes ?? 0, byMonth.get(m)?.signed ?? 0]),
          }}
        >
          <ColumnChart valueLabel="concluinte(s)" items={months.map((m) => ({ key: m, label: monthLabel(m), value: byMonth.get(m)?.concluintes ?? 0 }))} />
        </ChartCard>
        <ChartCard
          title="Assinados por mês"
          subtitle="Pelo mês da assinatura (dos certificados do período)"
          csv={{
            fileBase: "assinados-por-mes",
            headers: ["Mês", "Assinados"],
            rows: data.byMonth.filter((m) => m.signed > 0).map((m) => [m.month, m.signed]),
          }}
        >
          <ColumnChart
            valueLabel="assinado(s)"
            items={(() => {
              const signed = data.byMonth.filter((m) => m.signed > 0).map((m) => m.month);
              const range = signed.length ? monthRange(signed[0], signed[signed.length - 1]) : [];
              return range.map((m) => ({ key: m, label: monthLabel(m), value: byMonth.get(m)?.signed ?? 0 }));
            })()}
          />
        </ChartCard>
      </div>

      <ChartCard
        title={`Meta anual × realizado (${data.goalYear})`}
        subtitle={`Concluintes com conclusão em ${data.goalYear}, nos cursos com meta anual`}
        csv={{
          fileBase: `meta-anual-${data.goalYear}`,
          headers: ["Curso", "Meta anual", `Concluintes ${data.goalYear}`, "% da meta"],
          rows: goals.map((c) => [c.name, c.annualGoal, c.goalDone, c.annualGoal ? Math.round((c.goalDone / c.annualGoal) * 100) : null]),
        }}
      >
        <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
          {goals.map((c) => (
            <li key={c.id} className="grid grid-cols-[1fr_auto] items-center gap-3">
              <Link href={`/cursos/${c.id}`} className="truncate text-sm text-ink-700 hover:text-brand-700 hover:underline" title={c.name}>
                {c.name}
              </Link>
              <GoalMeter done={c.goalDone} goal={c.annualGoal!} />
            </li>
          ))}
        </ul>
      </ChartCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Concluintes por curso"
          csv={{
            fileBase: "concluintes-por-curso",
            headers: ["Curso", "Concluintes", "Assinados", "Alunos únicos", "Horas certificadas"],
            rows: data.byCourse.map((c) => [c.name, c.concluintes, c.signed, c.students, c.signedHours]),
          }}
        >
          <BarList
            items={data.byCourse.slice(0, 15).map((c) => ({
              key: c.id,
              label: c.name,
              value: c.concluintes,
              href: `/cursos/${c.id}`,
              detail: `${c.signed} assinado(s) · ${c.students} aluno(s) · ${formatHours(c.signedHours)}`,
            }))}
          />
          {data.byCourse.length > 15 && <p className="mt-2 text-xs text-ink-400">Mais {data.byCourse.length - 15} curso(s) na tabela e no CSV.</p>}
        </ChartCard>
        <ChartCard
          title="Horas certificadas por curso"
          subtitle="Soma da carga dos assinados"
          csv={{
            fileBase: "horas-por-curso",
            headers: ["Curso", "Horas certificadas"],
            rows: data.byCourse.filter((c) => c.signedHours > 0).map((c) => [c.name, c.signedHours]),
          }}
        >
          <BarList
            format={(v) => formatHours(v)}
            items={[...data.byCourse]
              .filter((c) => c.signedHours > 0)
              .sort((a, b) => b.signedHours - a.signedHours)
              .slice(0, 15)
              .map((c) => ({ key: c.id, label: c.name, value: c.signedHours, href: `/cursos/${c.id}` }))}
          />
        </ChartCard>
      </div>

      <ChartCard
        title="Por edição"
        subtitle="Concluintes × meta da edição; conclusão só nas edições que informaram inscritos"
        csv={{
          fileBase: "por-edicao",
          headers: ["Curso", "Edição", "Início", "Fim", "Concluintes", "Assinados", "Meta", "Inscritos", "Taxa de conclusão (%)"],
          rows: data.byEdition.map((e) => [
            e.courseName,
            e.name,
            e.startsOn,
            e.endsOn,
            e.concluintes,
            e.signed,
            e.goal,
            e.enrolled,
            e.completionRate === null ? null : Math.round(e.completionRate * 100),
          ]),
        }}
      >
        <div className="max-h-[28rem] overflow-auto">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-white text-xs text-ink-500">
              <tr className="border-b border-ink-100">
                <th className="py-2 pr-3 font-semibold">Edição</th>
                <th className="py-2 pr-3 text-right font-semibold">Concluintes</th>
                <th className="py-2 pr-3 font-semibold">Meta</th>
                <th className="py-2 text-right font-semibold">Conclusão</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {data.byEdition.map((e) => (
                <tr key={e.id}>
                  <td className="py-2 pr-3">
                    <Link href={`/cursos/${e.courseId}#edicao-${e.id}`} className="font-medium text-ink-800 hover:text-brand-700 hover:underline">
                      {e.name}
                    </Link>
                    <span className="block text-xs text-ink-500">
                      {e.courseName} · {formatPeriod(e.startsOn, e.endsOn)}
                    </span>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {e.concluintes}
                    <span className="block text-xs text-ink-400">{e.signed} assinado(s)</span>
                  </td>
                  <td className="py-2 pr-3">{e.goal ? <GoalMeter done={e.concluintes} goal={e.goal} /> : <span className="text-xs text-ink-400">sem meta</span>}</td>
                  <td className="py-2 text-right tabular-nums">
                    {e.completionRate === null ? (
                      <span className="text-xs text-ink-400">sem dados</span>
                    ) : (
                      <>
                        {percent(e.completionRate)}
                        <span className="block text-xs text-ink-400">de {e.enrolled} inscritos</span>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ChartCard>

      <h2 className="pt-2 text-lg font-bold text-ink-900">Distribuição</h2>
      <div className="grid gap-6 lg:grid-cols-2">
        {distribution("Origem", d.source, (b) => b.label ?? "", "por-origem")}
        {distribution("Programa", d.program, (b) => b.label ?? "", "por-programa")}
        {distribution("Área temática", d.area, (b) => b.label ?? "", "por-area")}
        {distribution("Nível", d.level, (b) => LEVELS[b.key as keyof typeof LEVELS] ?? b.key ?? "", "por-nivel")}
        {distribution("Modalidade", d.modality, (b) => MODALITIES[b.key as keyof typeof MODALITIES] ?? b.key ?? "", "por-modalidade", "Concluintes, pela modalidade da edição")}
        {distribution("Cidade", d.city, (b) => b.label ?? "", "por-cidade", "Concluintes, pelo local da edição")}
      </div>
    </>
  );
}
