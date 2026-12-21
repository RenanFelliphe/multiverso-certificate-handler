-- =====================================================================
-- Certificados Multiverso — schema inicial
--
-- Acesso: SOMENTE pela API (backend/), com a service_role key. Todas as
-- tabelas têm RLS ligado e nenhuma policy: as chaves anon/authenticated
-- não leem nem escrevem nada direto. Os níveis de acesso (owner/admin)
-- são verificados na API.
--
-- Identidade do aluno: students.name_key (nome tratado — ver
-- backend/src/nameNormalizer.ts). E-mail é opcional e só informativo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tipos
-- ---------------------------------------------------------------------

create type public.user_role as enum ('owner', 'admin');

-- pending     importado, ainda não entrou em lote de assinatura (editável)
-- in_signing  dentro de um lote aguardando assinatura (texto congelado)
-- signed      PDF assinado guardado no Storage
-- canceled    cancelado (libera o aluno+curso para nova emissão)
create type public.certificate_status as enum ('pending', 'in_signing', 'signed', 'canceled');

create type public.signing_batch_status as enum ('awaiting_signature', 'signed', 'canceled');

-- ---------------------------------------------------------------------
-- Funções auxiliares
-- ---------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Código de verificação: 8 caracteres de um alfabeto sem ambíguos
-- (sem 0/O, 1/I/L), formato XXXX-XXXX. ~1,1 trilhão de combinações.
create or replace function public.generate_verification_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  alphabet constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  bytes bytea := extensions.gen_random_bytes(8);
  code text := '';
begin
  for i in 0..7 loop
    code := code || substr(alphabet, (get_byte(bytes, i) % length(alphabet)) + 1, 1);
    if i = 3 then
      code := code || '-';
    end if;
  end loop;
  return code;
end;
$$;

-- ---------------------------------------------------------------------
-- profiles — um por usuário do Supabase Auth
-- ---------------------------------------------------------------------

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  role        public.user_role not null default 'admin',
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

-- Cria o profile automaticamente quando um usuário é criado/convidado.
-- O nível vem de raw_app_meta_data.role (só a service_role consegue
-- definir app_metadata — um usuário não se autopromove). Padrão: admin.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when new.raw_app_meta_data ->> 'role' = 'owner' then 'owner'::public.user_role
         else 'admin'::public.user_role end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Nunca deixar o sistema sem um owner ativo.
create or replace function public.ensure_active_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles where role = 'owner' and active
  ) then
    raise exception 'operação deixaria o sistema sem nenhum owner ativo';
  end if;
  return null;
end;
$$;

create constraint trigger profiles_keep_one_owner
  after update or delete on public.profiles
  deferrable initially deferred
  for each row execute function public.ensure_active_owner();

-- ---------------------------------------------------------------------
-- courses
-- ---------------------------------------------------------------------

create table public.courses (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (btrim(name) <> ''),
  -- courseKey() da API: minúsculo, sem acento/pontuação. Evita "Excel 2"
  -- e "EXCEL 2." virarem dois cursos.
  name_key       text not null unique check (name_key <> ''),
  default_hours  numeric(6, 2) not null check (default_hours > 0),
  active         boolean not null default true,
  created_by     uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create trigger courses_updated_at
  before update on public.courses
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- students — identidade = nome tratado
-- ---------------------------------------------------------------------

create table public.students (
  id          uuid primary key default gen_random_uuid(),
  -- nameKey() da API: "claudia cristina da silva"
  name_key    text not null unique check (name_key <> ''),
  -- formatPersonName() da API: "Cláudia Cristina da Silva"
  name        text not null check (btrim(name) <> ''),
  -- opcional; último e-mail recebido para esse aluno
  email       text check (email is null or email = lower(btrim(email))),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger students_updated_at
  before update on public.students
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------
-- imports — cada CSV enviado
-- ---------------------------------------------------------------------

create table public.imports (
  id             uuid primary key default gen_random_uuid(),
  file_name      text not null,
  imported_by    uuid references public.profiles (id) on delete set null,
  total_rows     integer not null default 0 check (total_rows >= 0),
  accepted_rows  integer not null default 0 check (accepted_rows >= 0),
  rejected_rows  integer not null default 0 check (rejected_rows >= 0),
  -- [{ "line": 4, "reason": "..." }]
  rejected       jsonb not null default '[]'::jsonb,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- signing_batches — cada PDF único enviado ao Certisign
-- ---------------------------------------------------------------------

create table public.signing_batches (
  id                  uuid primary key default gen_random_uuid(),
  status              public.signing_batch_status not null default 'awaiting_signature',
  -- caminhos dentro do bucket "certificates"
  merged_path         text,
  signed_source_path  text,
  certificate_count   integer not null default 0 check (certificate_count >= 0),
  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  signed_at           timestamptz,
  canceled_at         timestamptz,
  canceled_by         uuid references public.profiles (id) on delete set null,
  updated_at          timestamptz not null default now(),

  constraint signing_batches_signed_has_source
    check (status <> 'signed' or (signed_source_path is not null and signed_at is not null)),
  constraint signing_batches_canceled_has_date
    check (status <> 'canceled' or canceled_at is not null)
);

create trigger signing_batches_updated_at
  before update on public.signing_batches
  for each row execute function public.set_updated_at();

create index signing_batches_status_idx on public.signing_batches (status, created_at desc);

-- ---------------------------------------------------------------------
-- certificates — tabela central
-- ---------------------------------------------------------------------

create table public.certificates (
  id                 uuid primary key default gen_random_uuid(),
  student_id         uuid not null references public.students (id) on delete restrict,
  course_id          uuid not null references public.courses (id) on delete restrict,
  import_id          uuid references public.imports (id) on delete set null,

  completion_date    date not null,
  -- Linha inteira do CSV de origem ({ "Cabeçalho": "valor", ... }).
  -- Fonte das variáveis personalizadas do template ligadas a colunas.
  source_data        jsonb not null default '{}'::jsonb
                     check (jsonb_typeof(source_data) = 'object'),
  -- NULL = usa courses.default_hours (certificado parcial = valor aqui)
  hours_override     numeric(6, 2) check (hours_override is null or hours_override > 0),

  -- Gerado na criação e nunca muda. Ainda não é impresso no PDF.
  verification_code  text not null unique default public.generate_verification_code(),

  status             public.certificate_status not null default 'pending',

  -- Texto exatamente como impresso. Preenchido ao entrar num lote de
  -- assinatura; a partir daí não muda.
  printed_name       text,
  printed_course     text,
  printed_hours      numeric(6, 2),
  printed_date       text,           -- "7 de agosto de 2026"
  -- Valores finais de todas as variáveis usadas pelo template
  -- ({ "nome": "...", "cidade": "Cataguases", ... }), congelados no lote.
  printed_variables  jsonb
                     check (printed_variables is null or jsonb_typeof(printed_variables) = 'object'),

  signing_batch_id   uuid references public.signing_batches (id) on delete restrict,
  batch_page         integer check (batch_page is null or batch_page >= 1),

  signed_path        text,           -- caminho no bucket "certificates"
  signed_at          timestamptz,

  canceled_at        timestamptz,
  canceled_by        uuid references public.profiles (id) on delete set null,
  cancel_reason      text,

  created_by         uuid references public.profiles (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),

  -- Coerência de cada status
  constraint certificates_in_signing_complete check (
    status <> 'in_signing' or (
      signing_batch_id is not null and batch_page is not null and
      printed_name is not null and printed_course is not null and
      printed_hours is not null and printed_date is not null
    )
  ),
  constraint certificates_signed_complete check (
    status <> 'signed' or (
      signed_path is not null and signed_at is not null and
      printed_name is not null and printed_course is not null and
      printed_hours is not null and printed_date is not null
    )
  ),
  constraint certificates_canceled_complete check (
    status <> 'canceled' or canceled_at is not null
  ),
  -- Uma página de um lote pertence a um só certificado
  constraint certificates_batch_page_unique unique (signing_batch_id, batch_page)
);

-- Regra: no máximo UM certificado não cancelado por aluno + curso.
create unique index certificates_one_active_per_student_course
  on public.certificates (student_id, course_id)
  where status <> 'canceled';

create index certificates_status_idx   on public.certificates (status, created_at desc);
create index certificates_course_idx   on public.certificates (course_id);
create index certificates_import_idx   on public.certificates (import_id);
create index certificates_batch_idx    on public.certificates (signing_batch_id);

create trigger certificates_updated_at
  before update on public.certificates
  for each row execute function public.set_updated_at();

-- Depois de entrar num lote, o texto impresso, a carga e a data não
-- mudam mais (para corrigir: cancelar e emitir outro).
create or replace function public.freeze_printed_certificate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Única saída permitida de in_signing para trás: o lote foi cancelado e
  -- o certificado volta a pending, limpando tudo que veio do lote.
  if old.status = 'in_signing' and new.status = 'pending' then
    if new.signing_batch_id is not null or new.batch_page is not null or
       new.printed_name is not null or new.printed_course is not null or
       new.printed_hours is not null or new.printed_date is not null or
       new.printed_variables is not null then
      raise exception 'ao voltar para pending, limpe os dados do lote (signing_batch_id, batch_page, printed_*)';
    end if;
    if new.student_id is distinct from old.student_id or
       new.course_id is distinct from old.course_id or
       new.verification_code is distinct from old.verification_code then
      raise exception 'certificado % : aluno, curso e código não mudam ao sair do lote', old.id;
    end if;
    return new;
  end if;

  if old.status = 'signed' and new.status not in ('signed', 'canceled') then
    raise exception 'certificado % já está assinado; só pode ser cancelado', old.id;
  end if;

  if old.status in ('in_signing', 'signed') and (
       new.printed_name      is distinct from old.printed_name or
       new.printed_course    is distinct from old.printed_course or
       new.printed_hours     is distinct from old.printed_hours or
       new.printed_date      is distinct from old.printed_date or
       new.printed_variables is distinct from old.printed_variables or
       new.source_data       is distinct from old.source_data or
       new.hours_override    is distinct from old.hours_override or
       new.completion_date   is distinct from old.completion_date or
       new.student_id        is distinct from old.student_id or
       new.course_id         is distinct from old.course_id or
       new.verification_code is distinct from old.verification_code
     ) then
    raise exception 'certificado % já foi para assinatura; cancele e emita outro para alterar', old.id;
  end if;
  if old.status = 'canceled' and new.status <> 'canceled' then
    raise exception 'certificado % está cancelado e não pode ser reativado', old.id;
  end if;
  return new;
end;
$$;

create trigger certificates_freeze_printed
  before update on public.certificates
  for each row execute function public.freeze_printed_certificate();

-- Carga horária efetiva (o que será/foi impresso)
create view public.certificates_overview
with (security_invoker = true)
as
select
  c.*,
  s.name                                        as student_name,
  s.email                                       as student_email,
  co.name                                       as course_name,
  coalesce(c.hours_override, co.default_hours)  as effective_hours
from public.certificates c
join public.students s on s.id = c.student_id
join public.courses co on co.id = c.course_id;

-- ---------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------

create table public.audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid references public.profiles (id) on delete set null,
  action      text not null,            -- ex.: "certificate.cancel", "course.update_hours"
  entity      text not null,            -- ex.: "certificate"
  entity_id   text,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index audit_log_created_idx on public.audit_log (created_at desc);
create index audit_log_entity_idx  on public.audit_log (entity, entity_id);

-- ---------------------------------------------------------------------
-- Segurança: RLS ligado, sem policies (acesso só via service_role/API)
-- ---------------------------------------------------------------------

alter table public.profiles        enable row level security;
alter table public.courses         enable row level security;
alter table public.students        enable row level security;
alter table public.imports         enable row level security;
alter table public.signing_batches enable row level security;
alter table public.certificates    enable row level security;
alter table public.audit_log       enable row level security;

revoke all on public.certificates_overview from anon, authenticated;
revoke execute on function public.generate_verification_code() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Storage: bucket privado para os PDFs
--   batches/{batch_id}/merged.pdf        PDF único enviado ao Certisign
--   batches/{batch_id}/signed-source.pdf PDF devolvido assinado
--   signed/{certificate_id}.pdf          certificado final (cert + protocolo + QR)
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificates', 'certificates', false, 209715200, array['application/pdf'])
on conflict (id) do nothing;

-- =====================================================================
-- PRIMEIRO OWNER (fazer uma vez, depois de aplicar a migration):
--   1. Supabase Dashboard → Authentication → Users → "Add user"
--      (e-mail + senha, marcar "Auto Confirm User").
--   2. SQL Editor:
--        update public.profiles set role = 'owner', full_name = 'Seu Nome'
--        where id = (select id from auth.users where email = 'seu@email');
-- =====================================================================
