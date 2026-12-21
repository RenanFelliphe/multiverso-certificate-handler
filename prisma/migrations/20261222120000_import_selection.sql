-- =====================================================================
-- Importação persistida (M5): regra de seleção salva no curso e registro
-- da seleção de cada importação.
-- docs/cursos-alunos-dashboards/design.md §12 · docs/banco-de-dados/design.md §12.1
-- =====================================================================

-- ---------------------------------------------------------------------
-- Regra de "quem recebe", salva no curso (design §12.5). A próxima
-- importação do curso vem com ela aplicada. `headers` = assinatura dos
-- cabeçalhos usados: se algum sumir da planilha nova, a condição fica
-- marcada para religar.
-- ---------------------------------------------------------------------

create table public.course_selection_rules (
  course_id   uuid primary key references public.courses (id) on delete cascade,
  rule        jsonb not null check (jsonb_typeof(rule) = 'object'),
  headers     text[] not null default '{}',
  updated_by  uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);

create trigger course_selection_rules_updated_at
  before update on public.course_selection_rules
  for each row execute function public.set_updated_at();

alter table public.course_selection_rules enable row level security;

-- ---------------------------------------------------------------------
-- imports: formato, aba e a seleção aplicada.
--   selection = {
--     "rule": {...} | null,          regra usada
--     "ruleText": "...",             a regra em frase
--     "headerRow": 1,
--     "ignored": [3, 4],             linhas marcadas para ignorar
--     "manual": [{ "line": 7, "decision": "receive", "rule": "reject" }],
--     "notReceived": [{ "line": 9, "name": "...", "reason": "..." }],
--     "duplicates": "keep_last"
--   }
-- Quem não recebe fica só aqui (com o motivo), não na edição: gravar na
-- edição para taxa de aprovação continua em aberto (design §12.6).
-- `rejected` (já existente) guarda as mesmas linhas não recebidas
-- ([{ line, reason }]), para as telas que só leem os totais.
-- ---------------------------------------------------------------------

alter table public.imports
  add column file_format text not null default 'csv' check (file_format in ('csv', 'xlsx')),
  add column sheet_name  text,
  add column selection   jsonb not null default '{}'::jsonb check (jsonb_typeof(selection) = 'object');

create index imports_created_idx on public.imports (created_at desc);
