-- =====================================================================
-- Templates de certificado (M6 · fase T1)
-- docs/templates/design.md §11–§12 · docs/banco-de-dados/design.md §14
--
-- templates 1──* template_versions (imutáveis, numeradas 1, 2, 3… por template)
-- courses.template_id   template usado pelo curso (vários cursos podem compartilhar)
-- editions.template_id  opcional: substitui o do curso só nesta edição
-- certificates.template_version_id + page_count: congelados ao entrar no lote
--
-- O certificado atual vira o template "Certificado padrão Multiverso",
-- criado pela carga `pnpm --filter backend seed:templates` (precisa do
-- Storage para o fundo em PDF), não por esta migration.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Fontes (design §10). Arquivos no bucket template-assets, em fonts/.
-- builtin  = lista fixa, com os arquivos também no repositório
--            (backend/design/fonts/) — a API lê de lá, o navegador do Storage
-- uploaded = família enviada por admin/owner
-- Variação ausente (path nulo) = botão desativado no editor.
-- ---------------------------------------------------------------------

create type public.font_source as enum ('builtin', 'uploaded');

create table public.fonts (
  id                uuid primary key default gen_random_uuid(),
  family            text not null check (btrim(family) <> ''),
  source            public.font_source not null,
  regular_path      text not null,
  bold_path         text,
  italic_path       text,
  bold_italic_path  text,
  -- Fonte em uso por algum template não é apagada, só desativada.
  active            boolean not null default true,
  uploaded_by       uuid references public.profiles (id) on delete set null,
  uploaded_at       timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create unique index fonts_family_unique on public.fonts (lower(family));

create trigger fonts_updated_at before update on public.fonts
  for each row execute function public.set_updated_at();

-- Fontes fixas disponíveis hoje: Montserrat regular e negrito (as do
-- certificado atual). As outras nove famílias da lista do design §10
-- entram com os arquivos estáticos na fase T6.
insert into public.fonts (family, source, regular_path, bold_path)
values ('Montserrat', 'builtin', 'fonts/builtin/Montserrat-Regular.ttf', 'fonts/builtin/Montserrat-Bold.ttf')
on conflict do nothing;

-- ---------------------------------------------------------------------
-- Imagens e fundos (design §6.2, §12). Fundo em PDF guarda só a 1ª página.
-- Dimensões: pixels para imagem, pontos para PDF.
-- ---------------------------------------------------------------------

create type public.template_asset_kind as enum ('image', 'pdf_background');

create table public.template_assets (
  id             uuid primary key default gen_random_uuid(),
  kind           public.template_asset_kind not null,
  storage_path   text not null unique,
  mime           text not null check (mime in ('image/png', 'image/jpeg', 'application/pdf')),
  original_name  text,
  width_px       numeric(10, 2) not null check (width_px > 0),
  height_px      numeric(10, 2) not null check (height_px > 0),
  size_bytes     bigint not null check (size_bytes > 0),
  -- Mesmo arquivo enviado duas vezes = o mesmo asset.
  sha256         text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by    uuid references public.profiles (id) on delete set null,
  uploaded_at    timestamptz not null default now(),
  constraint template_assets_kind_mime check ((kind = 'pdf_background') = (mime = 'application/pdf'))
);

-- ---------------------------------------------------------------------
-- Templates e versões
-- ---------------------------------------------------------------------

create table public.templates (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null check (btrim(name) <> ''),
  description         text,
  -- Rascunho em edição (salvo automaticamente; nunca usado para emitir).
  draft_document      jsonb not null check (jsonb_typeof(draft_document) = 'object'),
  -- Sobe a cada salvamento: quem salva por cima de uma revisão antiga
  -- recebe conflito (design §11, edição simultânea).
  draft_revision      integer not null default 1 check (draft_revision >= 1),
  draft_updated_at    timestamptz not null default now(),
  draft_updated_by    uuid references public.profiles (id) on delete set null,
  -- Última versão publicada (a que os cursos usam para emitir).
  current_version_id  uuid,
  archived_at         timestamptz,
  archived_by         uuid references public.profiles (id) on delete set null,
  created_by          uuid references public.profiles (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create trigger templates_updated_at before update on public.templates
  for each row execute function public.set_updated_at();

create table public.template_versions (
  id              uuid primary key default gen_random_uuid(),
  template_id     uuid not null references public.templates (id) on delete restrict,
  -- Atribuído pelo trigger: 1, 2, 3… por template.
  version_number  integer not null check (version_number >= 1),
  document        jsonb not null check (jsonb_typeof(document) = 'object'),
  page_size       text not null check (page_size in ('A4_LANDSCAPE', 'A4_PORTRAIT')),
  page_count      smallint not null check (page_count between 1 and 10),
  notes           text,
  created_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint template_versions_number_unique unique (template_id, version_number)
);

create index template_versions_template_idx on public.template_versions (template_id, version_number desc);

alter table public.templates
  add constraint templates_current_version_fk
  foreign key (current_version_id) references public.template_versions (id) on delete restrict;

-- Número sequencial por template (trava o template para duas publicações
-- simultâneas não pegarem o mesmo número).
create or replace function public.number_template_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform 1 from public.templates where id = new.template_id for update;
  select coalesce(max(v.version_number), 0) + 1 into new.version_number
    from public.template_versions v
   where v.template_id = new.template_id;
  return new;
end;
$$;

create trigger template_versions_number
  before insert on public.template_versions
  for each row execute function public.number_template_version();

-- Versão publicada é uma foto: não muda e não é apagada.
create or replace function public.template_versions_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'versão de template não pode ser alterada nem apagada (publique uma nova)';
end;
$$;

create trigger template_versions_no_change
  before update or delete on public.template_versions
  for each row execute function public.template_versions_immutable();

-- A versão atual precisa ser do próprio template.
create or replace function public.check_template_current_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.current_version_id is not null and not exists (
    select 1 from public.template_versions v
     where v.id = new.current_version_id and v.template_id = new.id
  ) then
    raise exception 'a versão atual precisa ser deste template';
  end if;
  return new;
end;
$$;

create trigger templates_current_version
  before insert or update of current_version_id on public.templates
  for each row execute function public.check_template_current_version();

-- ---------------------------------------------------------------------
-- Cursos, edições e certificados
-- ---------------------------------------------------------------------

alter table public.courses
  add column template_id uuid references public.templates (id) on delete restrict;
alter table public.editions
  add column template_id uuid references public.templates (id) on delete restrict;

create index courses_template_idx  on public.courses (template_id);
create index editions_template_idx on public.editions (template_id);

alter table public.certificates
  add column template_version_id uuid references public.template_versions (id) on delete restrict,
  add column page_count smallint check (page_count is null or page_count between 1 and 10);

create index certificates_template_version_idx on public.certificates (template_version_id);

-- No lote (e depois de assinado), o certificado diz com qual versão e
-- quantas páginas foi impresso: batch_page = 1ª página do aluno.
alter table public.certificates drop constraint certificates_in_signing_complete;
alter table public.certificates add constraint certificates_in_signing_complete check (
  status <> 'in_signing' or (
    signing_batch_id is not null and batch_page is not null and
    printed_name is not null and printed_course is not null and
    printed_hours is not null and printed_date is not null and
    template_version_id is not null and page_count is not null
  )
);
alter table public.certificates drop constraint certificates_signed_complete;
alter table public.certificates add constraint certificates_signed_complete check (
  status <> 'signed' or (
    signed_path is not null and signed_at is not null and
    printed_name is not null and printed_course is not null and
    printed_hours is not null and printed_date is not null and
    template_version_id is not null and page_count is not null
  )
);

-- Versão e páginas congelam junto com o texto impresso. Lote cancelado
-- (in_signing → pending) limpa as duas, como limpa printed_*.
create or replace function public.freeze_certificate_template()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'in_signing' and new.status = 'pending' then
    if new.template_version_id is not null or new.page_count is not null then
      raise exception 'ao voltar para pending, limpe template_version_id e page_count';
    end if;
    return new;
  end if;
  if old.status in ('in_signing', 'signed') and (
       new.template_version_id is distinct from old.template_version_id or
       new.page_count is distinct from old.page_count
     ) then
    raise exception 'certificado % já foi para assinatura; a versão do template não muda', old.id;
  end if;
  return new;
end;
$$;

create trigger certificates_freeze_template
  before update on public.certificates
  for each row execute function public.freeze_certificate_template();

-- A view lista c.* expandido na criação: recriar para incluir as colunas novas.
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
-- Segurança e Storage
-- ---------------------------------------------------------------------

alter table public.fonts             enable row level security;
alter table public.template_assets   enable row level security;
alter table public.templates         enable row level security;
alter table public.template_versions enable row level security;

revoke execute on function public.number_template_version() from public, anon, authenticated;

-- Bucket privado: images/, backgrounds/, fonts/ (entregues ao navegador por
-- URL assinada). Limite de 15 MB por arquivo (design §12).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'template-assets', 'template-assets', false, 15728640,
  array['image/png', 'image/jpeg', 'application/pdf', 'font/ttf', 'font/otf']
)
on conflict (id) do nothing;
