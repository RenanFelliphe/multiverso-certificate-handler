-- ---------------------------------------------------------------------
-- Data/Duração da edição: dias de aula ou intervalo
-- ---------------------------------------------------------------------
-- A variável {edicao_data} (docs/templates/design.md §9.1) escreve
-- "dias 04, 11 e 18 de dezembro de 2026" ou "entre os dias 21 e 25 de
-- março de 2026". A edição escolhe:
--   - 'interval': início e fim (starts_on, ends_on), como até hoje;
--   - 'days': os dias marcados no calendário (class_days); starts_on e
--     ends_on passam a ser o primeiro e o último deles.
-- Só acrescenta colunas: as edições existentes ficam como intervalo.

alter table public.editions
  add column date_mode text not null default 'interval'
    check (date_mode in ('interval', 'days')),
  add column class_days date[];

alter table public.editions
  add constraint editions_class_days check (
    date_mode <> 'days' or (class_days is not null and cardinality(class_days) between 1 and 366)
  );
