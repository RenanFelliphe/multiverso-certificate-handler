-- =====================================================================
-- Ordem dos logos dentro do grupo (arrastar e soltar na biblioteca).
--
-- position: 0, 1, 2… dentro do grupo. Logo novo (ou movido para outro
-- grupo) entra no fim. Os logos que já existem ficam na ordem em que
-- foram adicionados.
-- =====================================================================

alter table public.logos add column position integer not null default 0;

update public.logos l
   set position = o.n
  from (select id, row_number() over (partition by group_id order by created_at, id) - 1 as n from public.logos) o
 where o.id = l.id;

drop index public.logos_group_idx;
create index logos_group_idx on public.logos (group_id, position);
