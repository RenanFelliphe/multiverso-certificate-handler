-- =====================================================================
-- M12 (B9): usuários, registro de ações (audit log) e itens excluídos.
--
-- Nada muda nas regras: convidar, mudar nível e desativar usam
-- public.profiles (a regra "sempre um owner ativo" já vem do trigger
-- profiles_keep_one_owner). Aqui só entram os índices das telas novas:
--   - Registro de ações: filtros por quem fez e por ação, do mais recente;
--   - Itens excluídos: listas por data de exclusão.
-- =====================================================================

create index if not exists audit_log_actor_idx  on public.audit_log (actor_id, created_at desc);
create index if not exists audit_log_action_idx on public.audit_log (action, created_at desc);

create index if not exists students_deleted_idx on public.students (deleted_at desc) where deleted_at is not null;
create index if not exists courses_deleted_idx  on public.courses (deleted_at desc) where deleted_at is not null;
create index if not exists editions_deleted_idx on public.editions (deleted_at desc) where deleted_at is not null;
