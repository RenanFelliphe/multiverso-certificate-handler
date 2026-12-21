-- =====================================================================
-- Certificados Multiverso — cursos, edições, alunos, registro e ferramentas
--
-- Depende de 20261221120000_initial_schema.sql.
-- Design: docs/cursos-alunos-dashboards/design.md
--         docs/ferramentas-pdf/design.md
--         docs/arquitetura/design.md (processamento em partes, soft delete)
-- =====================================================================

create extension if not exists pg_trgm with schema extensions;

-- ---------------------------------------------------------------------
-- Listas gerenciadas (owner adiciona/edita; admin só seleciona)
-- ---------------------------------------------------------------------

create table public.course_sources (        -- origem/provedor: Multiverso, IBM SkillsBuild…
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  name_key    text not null unique check (name_key <> ''),
  active      boolean not null default true,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.programs (              -- programa/iniciativa: Rio Pomba Valley…
  like public.course_sources including all
);

create table public.subject_areas (         -- área temática: IA, Empregabilidade…
  like public.course_sources including all
);

-- "like … including all" não copia chaves estrangeiras.
alter table public.programs
  add foreign key (created_by) references public.profiles (id) on delete set null;
alter table public.subject_areas
  add foreign key (created_by) references public.profiles (id) on delete set null;

create trigger course_sources_updated_at before update on public.course_sources
  for each row execute function public.set_updated_at();
create trigger programs_updated_at before update on public.programs
  for each row execute function public.set_updated_at();
create trigger subject_areas_updated_at before update on public.subject_areas
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Atributos de curso (não aparecem no certificado; servem às análises)
-- ---------------------------------------------------------------------

create type public.course_level as enum ('introductory', 'intermediate', 'advanced');
create type public.modality as enum ('in_person', 'live_online', 'self_paced', 'hybrid');

alter table public.courses
  add column source_id         uuid references public.course_sources (id) on delete restrict,
  add column program_id        uuid references public.programs (id) on delete restrict,
  add column subject_area_id   uuid references public.subject_areas (id) on delete restrict,
  add column level             public.course_level,
  add column default_modality  public.modality,
  add column annual_goal       integer check (annual_goal is null or annual_goal > 0),
  add column description       text,
  add column link              text,
  add column tags              text[] not null default '{}',
  add column deleted_at        timestamptz,
  add column deleted_by        uuid references public.profiles (id) on delete set null;

-- Exclusão reversível (soft delete): o nome só precisa ser único entre os
-- cursos não excluídos.
alter table public.courses drop constraint courses_name_key_key;
create unique index courses_name_key_active on public.courses (name_key) where deleted_at is null;

create index courses_source_idx   on public.courses (source_id);
create index courses_program_idx  on public.courses (program_id);
create index courses_area_idx     on public.courses (subject_area_id);
create index courses_tags_idx     on public.courses using gin (tags);
create index courses_name_trgm    on public.courses using gin (name_key extensions.gin_trgm_ops);

-- ---------------------------------------------------------------------
-- Edições (remessa/turma de um curso)
-- ---------------------------------------------------------------------

create type public.edition_status as enum ('open', 'closed');

create table public.editions (
  id                uuid primary key default gen_random_uuid(),
  course_id         uuid not null references public.courses (id) on delete restrict,
  name              text not null check (btrim(name) <> ''),     -- "Turma Nov/2026"
  starts_on         date not null,
  ends_on           date not null,
  modality          public.modality not null,                    -- sugerida pelo curso, pode mudar
  city              text,                                        -- presencial
  instructors       text,
  goal              integer check (goal is null or goal > 0),    -- meta de concluintes
  enrolled_count    integer check (enrolled_count is null or enrolled_count >= 0), -- inscritos
  status            public.edition_status not null default 'open',
  -- Template próprio desta edição (substitui o do curso): coluna
  -- template_id adicionada na migration de templates (T1).
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  deleted_at        timestamptz,
  deleted_by        uuid references public.profiles (id) on delete set null,

  constraint editions_period check (ends_on >= starts_on)
);

create unique index editions_name_active on public.editions (course_id, name) where deleted_at is null;
create index editions_course_idx on public.editions (course_id, starts_on desc);

create trigger editions_updated_at before update on public.editions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Certificados: edição, segunda via, nova regra de unicidade
-- ---------------------------------------------------------------------

alter table public.certificates
  add column edition_id              uuid not null references public.editions (id) on delete restrict,
  add column replaces_certificate_id uuid references public.certificates (id) on delete restrict;

-- Antes: um certificado ativo por aluno + curso.
-- Agora: um por aluno + EDIÇÃO (refazer o curso em outra edição é permitido).
drop index public.certificates_one_active_per_student_course;

create unique index certificates_one_active_per_student_edition
  on public.certificates (student_id, edition_id)
  where status <> 'canceled';

create index certificates_edition_idx on public.certificates (edition_id);
create index certificates_student_idx on public.certificates (student_id);
create index certificates_code_trgm   on public.certificates using gin (verification_code extensions.gin_trgm_ops);

-- A edição precisa ser do mesmo curso do certificado.
create or replace function public.check_certificate_edition_course()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.edition_id is null then
    return new;  -- a restrição NOT NULL dá a mensagem certa
  end if;
  if not exists (
    select 1 from public.editions e where e.id = new.edition_id and e.course_id = new.course_id
  ) then
    raise exception 'a edição informada não pertence ao curso do certificado';
  end if;
  return new;
end;
$$;

create trigger certificates_edition_course
  before insert or update of edition_id, course_id on public.certificates
  for each row execute function public.check_certificate_edition_course();

-- ---------------------------------------------------------------------
-- Número de registro: "0042/2026" — sequencial por curso e por ano
-- (ano da data de conclusão). Atribuído quando o certificado entra num
-- lote; nunca é reutilizado (cancelados deixam lacuna).
-- ---------------------------------------------------------------------

create table public.registration_counters (
  course_id    uuid not null references public.courses (id) on delete restrict,
  year         smallint not null,
  last_number  integer not null default 0 check (last_number >= 0),
  primary key (course_id, year)
);

create or replace function public.next_registration_number(p_course_id uuid, p_year smallint)
returns integer
language sql
set search_path = ''
as $$
  insert into public.registration_counters as rc (course_id, year, last_number)
  values (p_course_id, p_year, 1)
  on conflict (course_id, year) do update set last_number = rc.last_number + 1
  returning last_number;
$$;

revoke execute on function public.next_registration_number(uuid, smallint) from public, anon, authenticated;

alter table public.certificates
  add column registration_number integer check (registration_number is null or registration_number > 0),
  add column registration_year   smallint,
  add constraint certificates_registration_pair
    check ((registration_number is null) = (registration_year is null)),
  add constraint certificates_registration_unique
    unique (course_id, registration_year, registration_number),
  add constraint certificates_registration_required
    check (status not in ('in_signing', 'signed') or registration_number is not null);

-- Edição, segunda via e registro também congelam depois do lote.
-- (Lote cancelado → volta a pending mantendo o número de registro.)
create or replace function public.freeze_certificate_edition()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('in_signing', 'signed') and (
       new.edition_id is distinct from old.edition_id or
       new.replaces_certificate_id is distinct from old.replaces_certificate_id or
       new.registration_number is distinct from old.registration_number or
       new.registration_year is distinct from old.registration_year
     ) then
    raise exception 'certificado % já foi para assinatura; edição e registro não podem mudar', old.id;
  end if;
  return new;
end;
$$;

create trigger certificates_freeze_edition
  before update on public.certificates
  for each row execute function public.freeze_certificate_edition();

-- ---------------------------------------------------------------------
-- Alunos: atributos, homônimos, exclusão reversível, busca, mesclagem
-- ---------------------------------------------------------------------

-- Atributos opcionais (vêm da planilha, quando houver; usados nos
-- dashboards). CPF NÃO é guardado no aluno: se vier na planilha, fica só
-- na linha de origem do certificado (certificates.source_data).
create type public.gender as enum ('female', 'male', 'non_binary', 'other', 'not_informed');
create type public.education_level as enum (
  'elementary_incomplete', 'elementary', 'high_school_incomplete', 'high_school',
  'higher_incomplete', 'higher', 'postgraduate'
);

alter table public.students
  add column city             text,
  add column state            text check (state is null or state ~ '^[A-Z]{2}$'),
  add column phone            text,
  add column birth_date       date check (birth_date is null or birth_date between '1900-01-01' and current_date),
  add column gender           public.gender,
  add column education_level  public.education_level,
  -- Homônimos: pessoas diferentes com o mesmo nome tratado recebem
  -- 1, 2, 3… A importação pergunta qual delas é (ou se é uma nova).
  add column homonym_seq      smallint not null default 1 check (homonym_seq >= 1),
  add column deleted_at       timestamptz,
  add column deleted_by       uuid references public.profiles (id) on delete set null;

alter table public.students drop constraint students_name_key_key;
alter table public.students add constraint students_name_key_homonym_unique unique (name_key, homonym_seq);

create index students_name_trgm on public.students using gin (name_key extensions.gin_trgm_ops);
create index students_city_idx  on public.students (state, city);

-- Nomes antigos de alunos mesclados. Uma importação futura com o nome
-- antigo cai no aluno que ficou, em vez de recriar o duplicado.
create table public.student_aliases (
  name_key     text primary key check (name_key <> ''),
  student_id   uuid not null references public.students (id) on delete cascade,
  created_at   timestamptz not null default now()
);

create index student_aliases_student_idx on public.student_aliases (student_id);

-- Um name_key não pode ser ao mesmo tempo aluno e apelido.
create or replace function public.check_name_key_free()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'students' then
    if exists (select 1 from public.student_aliases a where a.name_key = new.name_key) then
      raise exception 'o nome "%" pertence a um aluno mesclado', new.name_key;
    end if;
  else
    if exists (select 1 from public.students s where s.name_key = new.name_key) then
      raise exception 'o nome "%" já é de um aluno existente', new.name_key;
    end if;
  end if;
  return new;
end;
$$;

create trigger students_name_key_free
  before insert or update of name_key on public.students
  for each row execute function public.check_name_key_free();
create trigger student_aliases_name_key_free
  before insert or update of name_key on public.student_aliases
  for each row execute function public.check_name_key_free();

-- Histórico das mesclagens (o aluno removido deixa de existir).
create table public.student_merges (
  id                 uuid primary key default gen_random_uuid(),
  kept_student_id    uuid not null references public.students (id) on delete cascade,
  removed_name_key   text not null,
  removed_name       text not null,
  removed_email      text,
  moved_certificates integer not null default 0,
  merged_by          uuid references public.profiles (id) on delete set null,
  merged_at          timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- View de consulta
-- ---------------------------------------------------------------------

drop view public.certificates_overview;
create view public.certificates_overview
with (security_invoker = true)
as
select
  c.*,
  s.name                                        as student_name,
  s.email                                       as student_email,
  co.name                                       as course_name,
  e.name                                        as edition_name,
  coalesce(c.hours_override, co.default_hours)  as effective_hours,
  case when c.registration_number is not null
       then lpad(c.registration_number::text, 4, '0') || '/' || c.registration_year
  end                                           as registration_label,
  (s.deleted_at is not null or co.deleted_at is not null or e.deleted_at is not null)
                                                as hidden_by_deletion
from public.certificates c
join public.students s  on s.id = c.student_id
join public.courses co  on co.id = c.course_id
join public.editions e  on e.id = c.edition_id;

revoke all on public.certificates_overview from anon, authenticated;

-- ---------------------------------------------------------------------
-- Histórico das ferramentas de PDF (arquivos por 7 dias)
-- ---------------------------------------------------------------------

create type public.tool_kind as enum ('split', 'merge', 'generate');

create table public.tool_runs (
  id            uuid primary key default gen_random_uuid(),
  tool          public.tool_kind not null,
  settings      jsonb not null default '{}'::jsonb,   -- configuração usada (para "repetir")
  inputs        jsonb not null default '[]'::jsonb,   -- [{ name, size, pages }] — entradas NÃO são guardadas
  output_path   text,                                 -- bucket "tool-outputs"
  output_name   text,
  output_size   bigint,
  summary       jsonb not null default '{}'::jsonb,   -- arquivos gerados, falhas…
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  expires_at    timestamptz not null default now() + interval '7 days',
  deleted_at    timestamptz                            -- arquivo apagado (registro fica)
);

create index tool_runs_created_idx on public.tool_runs (created_at desc);
create index tool_runs_expiring_idx on public.tool_runs (expires_at) where deleted_at is null;

-- Configurações salvas das ferramentas (ex.: "Retorno Certisign").
create table public.tool_presets (
  id          uuid primary key default gen_random_uuid(),
  tool        public.tool_kind not null,
  name        text not null check (btrim(name) <> ''),
  config      jsonb not null,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint tool_presets_name_unique unique (tool, name)
);

create trigger tool_presets_updated_at before update on public.tool_presets
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Processamento em partes: trabalhos grandes são divididos em partes;
-- cada parte é uma requisição; ao final, uma requisição junta tudo.
-- Partes ficam em tool-outputs/jobs/{job_id}/.
-- ---------------------------------------------------------------------

create type public.job_kind as enum (
  'batch_generate', 'signed_return', 'tool_generate', 'tool_split', 'tool_merge', 'bulk_download'
);
create type public.job_status as enum ('pending', 'running', 'assembling', 'done', 'failed', 'canceled');

create table public.processing_jobs (
  id            uuid primary key default gen_random_uuid(),
  kind          public.job_kind not null,
  status        public.job_status not null default 'pending',
  input         jsonb not null default '{}'::jsonb,     -- parâmetros (ids, configuração, arquivo de origem)
  total_items   integer not null check (total_items >= 0),
  chunk_size    integer not null check (chunk_size > 0),
  parts_total   integer not null check (parts_total >= 0),
  parts_done    integer not null default 0 check (parts_done >= 0),
  parts         jsonb not null default '[]'::jsonb,     -- [{ index, status, path, attempts, error }]
  result        jsonb,                                   -- resumo final + arquivo final
  error         text,
  batch_id      uuid references public.signing_batches (id) on delete set null,
  tool_run_id   uuid references public.tool_runs (id) on delete set null,
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  finished_at   timestamptz,
  constraint processing_jobs_parts check (parts_done <= parts_total)
);

create index processing_jobs_active_idx on public.processing_jobs (status, created_at)
  where status in ('pending', 'running', 'assembling');

create trigger processing_jobs_updated_at before update on public.processing_jobs
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- Segurança
-- ---------------------------------------------------------------------

alter table public.course_sources        enable row level security;
alter table public.programs              enable row level security;
alter table public.subject_areas         enable row level security;
alter table public.editions              enable row level security;
alter table public.registration_counters enable row level security;
alter table public.student_aliases       enable row level security;
alter table public.student_merges        enable row level security;
alter table public.tool_runs             enable row level security;
alter table public.tool_presets          enable row level security;
alter table public.processing_jobs       enable row level security;

insert into storage.buckets (id, name, public, file_size_limit)
values ('tool-outputs', 'tool-outputs', false, 524288000)
on conflict (id) do nothing;
