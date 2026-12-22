"use client";

// Start screen (plan C10; docs/cursos-alunos-dashboards/design.md §8,
// docs/navegacao.md §3): what needs attention and the shortcuts.
//   - signing batches awaiting signature for too long;
//   - pending certificates by course/edition (ready for a batch);
//   - recent imports with rows that didn't receive or manual decisions;
//   - open editions whose period already ended (close right here).
// The tools moved to /ferramentas; old links (/?secao=…) are forwarded.

import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AppShell, PageBody, PageHeader } from "@/components/AppShell";
import { Alert, Button, LinkButton, LoadingBlock, Pill } from "@/components/ui";
import { getHome, type HomeView } from "@/lib/analysis";
import { RequireAuth, useMe } from "@/lib/auth";
import { formatDate, setEditionStatus } from "@/lib/catalog";

export default function HomePage() {
  return (
    <RequireAuth>
      <Suspense>
        <ForwardOldToolLinks>
          <AppShell>
            <Home />
          </AppShell>
        </ForwardOldToolLinks>
      </Suspense>
    </RequireAuth>
  );
}

/** Until M11 the tools lived at "/": links with ?secao / ?repetir / ?origem go on to /ferramentas. */
function ForwardOldToolLinks({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  const router = useRouter();
  const old = ["secao", "repetir", "origem"].some((k) => params.has(k));
  useEffect(() => {
    if (old) router.replace(`/ferramentas?${params.toString()}`);
  }, [old, params, router]);
  return old ? <LoadingBlock /> : children;
}

const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function Block({
  title,
  count,
  tone,
  empty,
  action,
  children,
}: {
  title: string;
  count: number;
  tone: "warn" | "neutral";
  empty: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col rounded-2xl border border-ink-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(35,36,38,0.04)]">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-bold text-ink-900">
          {title}
          {count > 0 ? <Pill tone={tone === "warn" ? "warn" : "neutral"}>{count}</Pill> : <Pill tone="good">em dia</Pill>}
        </h2>
        {action}
      </div>
      {count === 0 ? <p className="py-3 text-sm text-ink-500">{empty}</p> : children}
    </section>
  );
}

function More({ shown, total, href, label }: { shown: number; total: number; href: string; label: string }) {
  if (total <= shown) return null;
  return (
    <Link href={href} className="mt-2 inline-block text-xs font-semibold text-brand-700 hover:underline">
      Mais {total - shown} {label} →
    </Link>
  );
}

function Home() {
  const me = useMe();
  const [data, setData] = useState<HomeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [closing, setClosing] = useState<string | null>(null);

  const load = useCallback(() => getHome().then(setData, (err: Error) => setError(err.message)), []);
  useEffect(() => {
    void load();
  }, [load]);

  const close = async (id: string) => {
    setClosing(id);
    setError(null);
    try {
      await setEditionStatus(id, "closed");
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setClosing(null);
    }
  };

  const firstName = me.name.split(" ")[0];
  const row = "flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5";

  return (
    <>
      <PageHeader
        title={`Olá, ${firstName}`}
        description="O que pede atenção agora. Os números se atualizam a cada visita."
        actions={
          <>
            <LinkButton href="/importar">Importar planilha</LinkButton>
            <LinkButton href="/lotes/novo" variant="secondary">
              Criar lote
            </LinkButton>
            <LinkButton href="/lotes?status=awaiting_signature" variant="secondary">
              Enviar retorno assinado
            </LinkButton>
          </>
        }
      />
      <PageBody>
        {error && <Alert kind="error">{error}</Alert>}
        {!data ? (
          !error && <LoadingBlock />
        ) : (
          <div className="grid gap-6 lg:grid-cols-2">
            <Block
              title={`Lotes aguardando assinatura há mais de ${data.staleBatchDays} dias`}
              count={data.staleBatches.total}
              tone="warn"
              empty={
                data.awaitingBatches > 0
                  ? `Nenhum atrasado. ${data.awaitingBatches} lote(s) aguardando assinatura dentro do prazo.`
                  : "Nenhum lote aguardando assinatura."
              }
              action={
                <Link href="/lotes?status=awaiting_signature" className="text-xs font-semibold text-brand-700 hover:underline">
                  Ver lotes
                </Link>
              }
            >
              <ul className="divide-y divide-ink-100">
                {data.staleBatches.items.map((b) => (
                  <li key={b.id} className={row}>
                    <Link href={`/lotes/${b.id}`} className="font-semibold text-ink-800 hover:text-brand-700 hover:underline">
                      Lote #{b.number}
                    </Link>
                    <span className="text-sm text-ink-500">
                      {b.certificates} certificado(s) · criado em {formatDate(b.createdAt)} · <strong className="text-amber-800">há {b.days} dias</strong>
                    </span>
                  </li>
                ))}
              </ul>
              <More shown={data.staleBatches.items.length} total={data.staleBatches.total} href="/lotes?status=awaiting_signature" label="lote(s)" />
            </Block>

            <Block
              title="Certificados pendentes"
              count={data.pending.total}
              tone="neutral"
              empty="Nenhum certificado pendente: tudo já foi para assinatura."
              action={
                <Link href="/lotes/novo" className="text-xs font-semibold text-brand-700 hover:underline">
                  Criar lote
                </Link>
              }
            >
              <p className="mb-1 text-xs text-ink-500">
                {data.pending.total} certificado(s) em {data.pending.editions} edição(ões), prontos para um lote. Mais antigos primeiro.
              </p>
              <ul className="divide-y divide-ink-100">
                {data.pending.items.map((p) => (
                  <li key={p.editionId} className={row}>
                    <span className="min-w-0">
                      <Link
                        href={`/certificados?edition=${p.editionId}&status=pending`}
                        className="font-semibold text-ink-800 hover:text-brand-700 hover:underline"
                      >
                        {p.courseName}
                      </Link>
                      <span className="block text-xs text-ink-500">
                        {p.editionName} · desde {formatDate(p.oldest)}
                      </span>
                    </span>
                    <span className="text-sm font-semibold text-ink-800 tabular-nums">{p.count}</span>
                  </li>
                ))}
              </ul>
              <More shown={data.pending.items.length} total={data.pending.editions} href="/certificados?status=pending" label="edição(ões)" />
            </Block>

            <Block
              title="Importações recentes com avisos"
              count={data.imports.total}
              tone="neutral"
              empty="Nenhuma importação dos últimos 30 dias com linhas que não receberam ou decisões manuais."
            >
              <ul className="divide-y divide-ink-100">
                {data.imports.items.map((i) => (
                  <li key={i.id} className={row}>
                    <span className="min-w-0">
                      <Link href={`/certificados?import=${i.id}`} className="font-semibold break-all text-ink-800 hover:text-brand-700 hover:underline">
                        {i.fileName}
                      </Link>
                      <span className="block text-xs text-ink-500">
                        {dateTime(i.createdAt)}
                        {i.importedBy && ` · por ${i.importedBy}`} · {i.accepted} de {i.totalRows} linha(s) viraram certificado
                      </span>
                    </span>
                    <span className="flex flex-wrap gap-1">
                      {i.notReceived > 0 && <Pill tone="warn">{i.notReceived} não receberam</Pill>}
                      {i.manual > 0 && <Pill>{i.manual} decisão(ões) manual(is)</Pill>}
                    </span>
                  </li>
                ))}
              </ul>
              <More shown={data.imports.items.length} total={data.imports.total} href="/certificados" label="importação(ões)" />
            </Block>

            <Block
              title="Edições abertas com o período encerrado"
              count={data.editionsToClose.total}
              tone="neutral"
              empty="Nenhuma edição aberta depois do fim do período."
            >
              <p className="mb-1 text-xs text-ink-500">Encerrar impede novas importações nela; dá para reabrir depois.</p>
              <ul className="divide-y divide-ink-100">
                {data.editionsToClose.items.map((e) => (
                  <li key={e.id} className={row}>
                    <span className="min-w-0">
                      <Link href={`/cursos/${e.courseId}#edicao-${e.id}`} className="font-semibold text-ink-800 hover:text-brand-700 hover:underline">
                        {e.courseName} · {e.name}
                      </Link>
                      <span className="block text-xs text-ink-500">
                        terminou em {formatDate(e.endsOn)}
                        {e.pending > 0 && ` · ${e.pending} certificado(s) ainda pendente(s)`}
                      </span>
                    </span>
                    <Button variant="ghost" loading={closing === e.id} onClick={() => void close(e.id)}>
                      Encerrar
                    </Button>
                  </li>
                ))}
              </ul>
              <More shown={data.editionsToClose.items.length} total={data.editionsToClose.total} href="/cursos" label="edição(ões)" />
            </Block>
          </div>
        )}

        <div className="flex flex-wrap gap-3 text-sm">
          <Link href="/dashboards/cursos" className="font-semibold text-brand-700 hover:underline">
            Dashboard de cursos →
          </Link>
          <Link href="/dashboards/alunos" className="font-semibold text-brand-700 hover:underline">
            Dashboard de alunos →
          </Link>
          <Link href="/ferramentas" className="font-semibold text-brand-700 hover:underline">
            Ferramentas de PDF →
          </Link>
        </div>
      </PageBody>
    </>
  );
}
