-- =====================================================================
-- Consulta, segunda via e mesclagem de alunos (M8: B8, C4–C7, A§2)
-- docs/cursos-alunos-dashboards/design.md §9.2, §9.7
-- =====================================================================
--
-- Mesclar alunos move TODOS os certificados do aluno removido para o que
-- fica, inclusive os que já foram para assinatura ou estão assinados. O
-- congelamento (certificates_freeze_printed) proíbe trocar o aluno desses
-- certificados; aqui ele passa a aceitar a troca só dentro da transação
-- da mesclagem, que declara antes qual aluno vai para qual:
--
--   select set_config('app.student_merge', '<removido>><fica>', true);
--
-- O texto impresso não muda: o certificado continua dizendo o que foi
-- assinado. Fora da mesclagem, nada muda na regra.
--
-- `student_merges` passa a guardar também o id do aluno removido (sem
-- chave estrangeira: ele deixa de existir), para ligar o registro de
-- ações dele ao aluno que ficou.

create or replace function public.freeze_printed_certificate()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  merging boolean := coalesce(current_setting('app.student_merge', true), '')
                     = old.student_id::text || '>' || new.student_id::text;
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
       (new.student_id       is distinct from old.student_id and not merging) or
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

alter table public.student_merges
  add column removed_student_id uuid;

create index student_merges_kept_idx on public.student_merges (kept_student_id, merged_at desc);
create index certificates_replaces_idx on public.certificates (replaces_certificate_id) where replaces_certificate_id is not null;
