-- =====================================================================
-- M10 — Histórico das ferramentas, predefinições e download em massa
-- (docs/ferramentas-pdf/design.md §7, plano F4/F5; docs/cursos-alunos-dashboards
-- plano C8).
--
-- tool_runs já existe (20261221130000). Aqui:
--   * tool_kind ganha 'bulk_download' (ZIP dos assinados de um curso/edição);
--   * a execução guarda o resultado ('done' | 'failed'), a mensagem de erro
--     e o trabalho em partes que a produziu;
--   * índices para os filtros da tela "Histórico" (ferramenta, usuário).
-- O arquivo gerado continua em tool-outputs/jobs/{job_id}/result/… (o mesmo
-- caminho do trabalho); output_path aponta para ele e a rotina diária apaga
-- o arquivo e marca deleted_at quando expires_at passa.
-- =====================================================================

alter type public.tool_kind add value if not exists 'bulk_download';

alter table public.tool_runs
  add column status text not null default 'done' check (status in ('done', 'failed')),
  add column error  text,
  add column job_id uuid references public.processing_jobs (id) on delete set null;

create index tool_runs_tool_idx    on public.tool_runs (tool, created_at desc);
create index tool_runs_creator_idx on public.tool_runs (created_by, created_at desc);
create unique index tool_runs_job_unique on public.tool_runs (job_id) where job_id is not null;

create index tool_presets_tool_idx on public.tool_presets (tool, name);
