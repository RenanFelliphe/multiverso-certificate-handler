"use client";

// Students: search by name (also former names of merged students) or
// e-mail, filter by course, paginated. Search and page live in the URL.

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { ExportButtons } from "@/components/ExportButtons";
import { Alert, Button, Card, EmptyState, LoadingBlock, Pill, fieldClass } from "@/components/ui";
import { RequireAuth } from "@/lib/auth";
import { formatDate, listCourses, listStudents, type Course, type StudentPage } from "@/lib/catalog";

export default function StudentsPage() {
  return (
    <RequireAuth>
      <AppShell>
        <PageHeader
          title="Alunos"
          description="Os alunos entram no sistema pela importação dos certificados. Aqui você encontra cada um e corrige os dados."
        />
        <PageBody>
          <Suspense fallback={<LoadingBlock />}>
            <StudentList />
          </Suspense>
        </PageBody>
      </AppShell>
    </RequireAuth>
  );
}

const PAGE_SIZE = 50;

function StudentList() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const key = params.toString();
  const page = Math.max(1, Number(params.get("page")) || 1);

  const [result, setResult] = useState<StudentPage | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState(params.get("q") ?? "");

  useEffect(() => {
    listCourses().then(setCourses, () => {});
  }, []);

  useEffect(() => {
    let alive = true;
    const p = new URLSearchParams(key);
    listStudents({
      q: p.get("q") ?? undefined,
      course: p.get("course") ?? undefined,
      page: Number(p.get("page")) || 1,
      pageSize: PAGE_SIZE,
    })
      .then((r) => alive && (setResult(r), setError(null)))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [key]);

  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const text = next.toString();
    router.replace(text ? `${pathname}?${text}` : pathname, { scroll: false });
  };

  useEffect(() => {
    if (search === (params.get("q") ?? "")) return;
    const timer = setTimeout(() => update({ q: search.trim(), page: "" }), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  const filtered = !!(params.get("q") || params.get("course"));

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="Buscar por nome ou e-mail…"
          aria-label="Buscar aluno"
          className={`${fieldClass} min-w-64 flex-1`}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          aria-label="Curso"
          className={fieldClass}
          value={params.get("course") ?? ""}
          onChange={(e) => update({ course: e.target.value, page: "" })}
        >
          <option value="">Todos os cursos</option>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <ExportButtons kind="students" filters={{ q: params.get("q"), course: params.get("course") }} />
      </div>
      <p className="text-xs text-ink-500">A exportação de alunos não inclui telefone nem data de nascimento (LGPD).</p>

      {error && <Alert kind="error">{error}</Alert>}

      {result === null ? (
        <LoadingBlock />
      ) : result.items.length === 0 ? (
        filtered ? (
          <EmptyState title="Nenhum aluno encontrado." />
        ) : (
          <EmptyState title="Nenhum aluno ainda.">Os alunos aparecem aqui depois da primeira importação de certificados.</EmptyState>
        )
      ) : (
        <>
          <Card className="overflow-x-auto !p-0">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="border-b border-ink-200 bg-ink-50/70 text-[11px] font-semibold tracking-wider text-ink-500 uppercase">
                <tr>
                  <th className="px-5 py-3">Aluno</th>
                  <th className="px-3 py-3">Cidade</th>
                  <th className="px-3 py-3 text-right">Certificados</th>
                  <th className="px-3 py-3 text-right">Cursos</th>
                  <th className="px-5 py-3 text-right">Desde</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink-100">
                {result.items.map((s) => (
                  <tr key={s.id} className="hover:bg-brand-50/40">
                    <td className="px-5 py-3">
                      <Link href={`/alunos/${s.id}`} className="font-semibold text-ink-900 hover:text-brand-700 hover:underline">
                        {s.name}
                      </Link>
                      {s.homonyms > 0 && (
                        <span className="ml-2">
                          <Pill tone="warn">homônimo {s.homonymSeq}</Pill>
                        </span>
                      )}
                      {s.email && <p className="text-xs text-ink-400">{s.email}</p>}
                    </td>
                    <td className="px-3 py-3 text-ink-600">{[s.city, s.state].filter(Boolean).join(" / ") || "—"}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.certificates}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{s.courses}</td>
                    <td className="px-5 py-3 text-right text-ink-500 tabular-nums">{formatDate(s.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <div className="flex items-center justify-between text-sm text-ink-500">
            <p>
              {result.total} aluno{result.total === 1 ? "" : "s"}
              {pages > 1 && ` · página ${page} de ${pages}`}
            </p>
            {pages > 1 && (
              <div className="flex gap-2">
                <Button variant="secondary" disabled={page <= 1} onClick={() => update({ page: page - 1 > 1 ? String(page - 1) : "" })}>
                  ← Anterior
                </Button>
                <Button variant="secondary" disabled={page >= pages} onClick={() => update({ page: String(page + 1) })}>
                  Próxima →
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </>
  );
}
