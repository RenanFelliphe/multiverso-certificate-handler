"use client";

// Student dashboard (plan C9; docs/cursos-alunos-dashboards/design.md §7.2):
// total and new students by month, students with more than one course,
// with a pending certificate, hours ranking, most taken courses and the
// distribution by state/city, age band, gender and education. Empty
// attributes show as "Não informado", so each chart tells how much of the
// base has the data. Only aggregates (LGPD): no phone, no birth date.

import { Suspense, useEffect, useState } from "react";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { BarList, ChartCard, ColumnChart, NOT_INFORMED, Tile, bucketBars, compact, monthLabel, monthsOf, percent } from "@/components/charts";
import { DashboardFilterBar, useDashboardFilters } from "@/components/DashboardFilters";
import { Alert, LinkButton, LoadingBlock } from "@/components/ui";
import { AGE_BANDS, getStudentsDashboard, type Bucket, type StudentsDashboard } from "@/lib/analysis";
import { RequireAuth } from "@/lib/auth";
import { EDUCATION_LEVELS, GENDERS, formatHours } from "@/lib/catalog";

export default function StudentsDashboardPage() {
  return (
    <RequireAuth>
      <AppShell>
        <Suspense fallback={<LoadingBlock />}>
          <StudentsDashboardView />
        </Suspense>
      </AppShell>
    </RequireAuth>
  );
}

function StudentsDashboardView() {
  const filters = useDashboardFilters();
  const [data, setData] = useState<StudentsDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getStudentsDashboard(filters, controller.signal).then(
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
        crumbs={[{ href: "/dashboards/alunos", label: "Análise" }]}
        title="Dashboard de alunos"
        description="Alunos com certificado (não cancelado) no período e filtros escolhidos. Atributos vêm das planilhas; o que falta aparece como “não informado”."
        actions={
          <LinkButton href={`/dashboards/cursos${query ? `?${query}` : ""}`} variant="secondary">
            Dashboard de cursos →
          </LinkButton>
        }
      />
      <PageBody>
        <DashboardFilterBar filters={filters} />
        {error && <Alert kind="error">{error}</Alert>}
        {!data ? !error && <LoadingBlock /> : <StudentsContent data={data} filters={filters} />}
      </PageBody>
    </>
  );
}

/** "12 de 40 (30%) informaram" */
function coverage(rows: Bucket[], total: number): string {
  const missing = rows.find((b) => b.key === null)?.count ?? 0;
  const informed = total - missing;
  return total ? `${informed} de ${total} aluno(s) informaram (${percent(informed / total)})` : "";
}

function StudentsContent({ data, filters }: { data: StudentsDashboard; filters: ReturnType<typeof useDashboardFilters> }) {
  const t = data.totals;
  const byMonth = new Map(data.newByMonth.map((m) => [m.month, m.students]));
  const months = monthsOf(filters, data.newByMonth.map((m) => m.month));

  const attribute = (title: string, rows: Bucket[], label: (b: Bucket) => string, fileBase: string) => (
    <ChartCard
      title={title}
      subtitle={coverage(rows, t.students)}
      csv={{ fileBase, headers: [title, "Alunos"], rows: rows.map((b) => [b.key === null ? NOT_INFORMED : label(b), b.count]) }}
    >
      <BarList
        items={bucketBars(rows, label).map((item) => ({
          ...item,
          detail: t.students ? `${percent(item.value / t.students)} dos alunos` : undefined,
        }))}
      />
    </ChartCard>
  );

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Alunos" value={compact(t.students)} note="com certificado no período" />
        <Tile label="Novos" value={compact(t.newStudents)} note="primeiro certificado no período" />
        <Tile
          label="Com mais de um curso"
          value={compact(t.multiCourse)}
          note={t.students ? `${percent(t.multiCourse / t.students)} dos alunos` : undefined}
        />
        <Tile label="Com certificado pendente" value={compact(t.withPending)} note="pendente ou aguardando assinatura" />
      </div>

      <ChartCard
        title="Novos alunos por mês"
        subtitle="Pelo mês do primeiro certificado do aluno (em qualquer curso)"
        csv={{ fileBase: "novos-alunos-por-mes", headers: ["Mês", "Novos alunos"], rows: months.map((m) => [m, byMonth.get(m) ?? 0]) }}
      >
        <ColumnChart valueLabel="aluno(s) novo(s)" items={months.map((m) => ({ key: m, label: monthLabel(m), value: byMonth.get(m) ?? 0 }))} />
      </ChartCard>

      <div className="grid gap-6 lg:grid-cols-2">
        <ChartCard
          title="Cursos mais feitos"
          subtitle="Concluintes por curso"
          csv={{
            fileBase: "cursos-mais-feitos",
            headers: ["Curso", "Concluintes", "Alunos únicos"],
            rows: data.topCourses.map((c) => [c.name, c.certificates, c.students]),
          }}
        >
          <BarList
            items={data.topCourses.map((c) => ({
              key: c.id,
              label: c.name,
              value: c.certificates,
              href: `/cursos/${c.id}`,
              detail: `${c.students} aluno(s) único(s)`,
            }))}
          />
        </ChartCard>
        <ChartCard
          title="Horas acumuladas"
          subtitle="Os 20 alunos com mais horas certificadas (assinados)"
          csv={{
            fileBase: "horas-por-aluno",
            headers: ["Aluno", "Horas certificadas", "Certificados assinados"],
            rows: data.topHours.map((s) => [s.name, s.hours, s.certificates]),
          }}
        >
          <BarList
            format={(v) => formatHours(v)}
            items={data.topHours.map((s) => ({
              key: s.id,
              label: s.name,
              value: s.hours,
              href: `/alunos/${s.id}`,
              detail: `${s.certificates} certificado(s) assinado(s)`,
            }))}
          />
        </ChartCard>
      </div>

      <h2 className="pt-2 text-lg font-bold text-ink-900">Perfil dos alunos</h2>
      <div className="grid gap-6 lg:grid-cols-2">
        {attribute("UF", data.state, (b) => b.label ?? "", "alunos-por-uf")}
        {attribute("Cidade", data.city, (b) => b.label ?? "", "alunos-por-cidade")}
        {attribute("Faixa etária", data.ageBand, (b) => AGE_BANDS[b.key ?? ""] ?? b.key ?? "", "alunos-por-faixa-etaria")}
        {attribute("Gênero", data.gender, (b) => GENDERS[b.key as keyof typeof GENDERS] ?? b.key ?? "", "alunos-por-genero")}
        {attribute(
          "Escolaridade",
          data.education,
          (b) => EDUCATION_LEVELS[b.key as keyof typeof EDUCATION_LEVELS] ?? b.key ?? "",
          "alunos-por-escolaridade"
        )}
      </div>
      <p className="text-xs text-ink-400">
        Faixa etária: idade na data de conclusão mais recente do aluno no período. Telefone e data de nascimento não aparecem nos dashboards
        nem nos CSVs.
      </p>
    </>
  );
}
