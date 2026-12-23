-- =====================================================================
-- Excluir template de vez (publicado ou não).
--
-- O template é só o design do certificado: o certificado não precisa
-- guardar com qual versão foi impresso. Excluir o template apaga o
-- rascunho e todas as versões; quem apontava para ele fica sem:
--   courses.template_id / editions.template_id  → null (sem template, a
--     edição não emite até escolher outro)
--   certificates.template_version_id            → null (o PDF assinado e o
--     texto impresso continuam; um lote ainda em assinatura não consegue
--     redesenhar o PDF desses certificados)
-- =====================================================================

-- Quem aponta para o template ou para uma versão: vira null.
alter table public.courses drop constraint courses_template_id_fkey;
alter table public.courses
  add constraint courses_template_id_fkey foreign key (template_id) references public.templates (id) on delete set null;

alter table public.editions drop constraint editions_template_id_fkey;
alter table public.editions
  add constraint editions_template_id_fkey foreign key (template_id) references public.templates (id) on delete set null;

alter table public.certificates drop constraint certificates_template_version_id_fkey;
alter table public.certificates
  add constraint certificates_template_version_id_fkey foreign key (template_version_id) references public.template_versions (id) on delete set null;

-- As versões saem junto com o template.
alter table public.template_versions drop constraint template_versions_template_id_fkey;
alter table public.template_versions
  add constraint template_versions_template_id_fkey foreign key (template_id) references public.templates (id) on delete cascade;

-- Versão publicada continua imutável; só é apagada junto com o template.
create or replace function public.template_versions_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.templates t where t.id = old.template_id) then
    return old;
  end if;
  raise exception 'versão de template não pode ser alterada nem apagada (publique uma nova)';
end;
$$;

-- Em assinatura ou assinado, o certificado não precisa mais da versão.
alter table public.certificates drop constraint certificates_in_signing_complete;
alter table public.certificates add constraint certificates_in_signing_complete check (
  status <> 'in_signing' or (
    signing_batch_id is not null and batch_page is not null and
    printed_name is not null and printed_course is not null and
    printed_hours is not null and printed_date is not null and
    page_count is not null
  )
);
alter table public.certificates drop constraint certificates_signed_complete;
alter table public.certificates add constraint certificates_signed_complete check (
  status <> 'signed' or (
    signed_path is not null and signed_at is not null and
    printed_name is not null and printed_course is not null and
    printed_hours is not null and printed_date is not null and
    page_count is not null
  )
);

-- A versão congelada ainda não troca por outra, mas pode ser limpa
-- (template excluído).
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
       (new.template_version_id is distinct from old.template_version_id and new.template_version_id is not null) or
       new.page_count is distinct from old.page_count
     ) then
    raise exception 'certificado % já foi para assinatura; a versão do template não muda', old.id;
  end if;
  return new;
end;
$$;
