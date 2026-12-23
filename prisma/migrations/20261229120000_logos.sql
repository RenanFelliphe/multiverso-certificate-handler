-- =====================================================================
-- Biblioteca de logos dos templates.
--
-- logo_groups 1──* logos ──1 template_assets (imagem PNG/JPG)
--
-- Um grupo é uma empresa ou marca ("Rio Pomba Valley"); cada logo é uma
-- variação dela ("Padrão", "Sem texto", "Branco"…). O logo só aponta para
-- uma imagem já enviada (template_assets, imutável e única por sha256):
-- trocar a imagem de um logo aponta para outro asset, e remover um logo ou
-- um grupo não apaga a imagem — templates que já a usam continuam iguais.
-- =====================================================================

create table public.logo_groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create unique index logo_groups_name_unique on public.logo_groups (lower(name));

create trigger logo_groups_updated_at before update on public.logo_groups
  for each row execute function public.set_updated_at();

create table public.logos (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.logo_groups (id) on delete cascade,
  asset_id    uuid not null references public.template_assets (id) on delete restrict,
  name        text not null check (btrim(name) <> ''),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index logos_group_idx on public.logos (group_id, created_at);
create index logos_asset_idx on public.logos (asset_id);

create trigger logos_updated_at before update on public.logos
  for each row execute function public.set_updated_at();

-- Logo é sempre imagem (fundo em PDF não entra na biblioteca).
create or replace function public.check_logo_asset()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from public.template_assets a where a.id = new.asset_id and a.kind = 'image') then
    raise exception 'o logo precisa ser uma imagem PNG ou JPG';
  end if;
  return new;
end;
$$;

create trigger logos_asset_is_image
  before insert or update of asset_id on public.logos
  for each row execute function public.check_logo_asset();

alter table public.logo_groups enable row level security;
alter table public.logos       enable row level security;
