# Plano de implementação — Banco de dados (Supabase)

> A ordem entre este plano e os demais está no [roteiro único](../roteiro.md).

Como sair do sistema sem estado atual para o descrito em
[`design.md`](design.md). Cada fase entrega algo utilizável e testável.

**Legenda:** ✅ feito · 🔜 próximo · ⬜ pendente · 👤 ação manual sua

| Fase | Entrega | Status |
|---|---|---|
| 0 | Schema + tratamento de nomes | ✅ |
| 1 | Projeto Supabase provisionado | 👤 ⬜ |
| 2 | Infra da API (conexão, auth, permissões, auditoria) | 🔜 |
| 3 | Login no front | ⬜ |
| 4 | Cursos | ⬜ |
| 5 | Importação persistida | ⬜ |
| 6 | Lotes de assinatura | ⬜ |
| 7 | Retorno assinado (separação pelo mapa do lote) | ⬜ |
| 8 | Consulta, download e cancelamento | ⬜ |
| 9 | Usuários e audit log (owner) | ⬜ |
| 10 | Deploy | ⬜ |

---

## Fase 0 — Base ✅

- [x] Migration `supabase/migrations/20261221120000_initial_schema.sql`
      (tabelas, enums, índices, triggers, RLS, bucket).
- [x] Validada em Postgres em memória (PGlite) simulando `auth`,
      `storage` e `extensions`: regras de unicidade, status, congelamento,
      volta de lote cancelado, último owner, formato e unicidade do código.
- [x] `backend/src/nameNormalizer.ts` (`nameKey`, `formatPersonName`,
      `courseKey`) + 11 testes (`npm test`).

## Fase 1 — Provisionar o Supabase 👤

1. Criar o projeto no Supabase (região São Paulo, `sa-east-1`).
2. Aplicar a migration: SQL Editor (colar o arquivo) **ou**
   `supabase link` + `supabase db push`.
3. Authentication → Providers: manter só **Email**; desligar
   "Allow new users to sign up".
4. Criar seu usuário (Authentication → Users → Add user, "Auto Confirm")
   e promover a owner (SQL no fim da migration).
5. Me passar, por variável de ambiente (nunca no código/commit):

| Variável | Onde | Uso |
|---|---|---|
| `SUPABASE_URL` | backend e frontend | endereço do projeto |
| `SUPABASE_SERVICE_ROLE_KEY` | **só backend** | acesso total — segredo |
| `SUPABASE_ANON_KEY` | frontend | só login |
| `DATABASE_URL` | **só backend** | conexão Postgres (pooler, modo transação) — segredo |

**Pronto quando:** consigo conectar pela API e ler `profiles` com o seu
usuário como owner.

## Fase 2 — Infra da API 🔜

**Decisão técnica — duas conexões:**
- **`postgres` (driver SQL) com `DATABASE_URL`** para dados. Motivo:
  importação, criação de lote e retorno assinado precisam de **transação**
  (tudo ou nada), que o `supabase-js` não oferece.
- **`@supabase/supabase-js` com service_role** para Auth (validar token,
  convidar usuários) e Storage.

Tarefas:
- [ ] `src/env.ts` — lê e valida as variáveis; falha na subida se faltar.
- [ ] `src/db.ts` — pool `postgres` + helper `tx(fn)`.
- [ ] `src/supabase.ts` — cliente service_role.
- [ ] Middleware `requireAuth`: lê `Authorization: Bearer`, valida com
      `auth.getUser(token)`, carrega `profiles`, recusa `active = false`,
      põe `req.user = { id, role, name }`.
- [ ] `requireRole('owner')` para rotas críticas.
- [ ] `audit(tx, user, action, entity, id, details)`.
- [ ] Tradução de erros do banco para mensagens do usuário (violação de
      `certificates_one_active_per_student_course` → "aluno já tem
      certificado ativo neste curso", erros dos triggers → mensagem do
      trigger).
- [ ] `GET /api/me`.
- [ ] As rotas atuais passam a exigir login.

**Testes:** token ausente/inválido → 401; usuário inativo → 403; admin em
rota de owner → 403.

## Fase 3 — Login no front ⬜

- [ ] `@supabase/supabase-js` no front, só com `SUPABASE_ANON_KEY`.
- [ ] Página `/login` (e-mail + senha, "esqueci a senha").
- [ ] Sessão: redirecionar para `/login` sem sessão; renovar token.
- [ ] `lib/api.ts` envia `Authorization: Bearer <access_token>` em toda
      chamada; 401 → volta ao login.
- [ ] Menu do usuário (nome, nível, sair); itens de owner ocultos para admin.
- [ ] **Segurança** ([arquitetura §3](../arquitetura/design.md)): senha
      mínima de 10 caracteres + bloqueio de senhas vazadas; **2FA (TOTP)
      obrigatório para owner** (cadastro no primeiro login; API exige
      `aal2` nas rotas de owner), opcional para admin; sessão de 12 h e
      2 h de inatividade; limite de tentativas; confirmação digitando o
      nome em ações críticas.
- [ ] Tela `/conta`: nome, senha, ativar/desativar 2FA (owner não desativa).

## Fase 4 — Cursos ⬜

- [ ] API: listar, criar (admin/owner), editar nome, ativar/desativar,
      alterar `default_hours` (**owner**, auditado).
- [ ] Front: tela "Cursos".
- [ ] Carga inicial: criar os cursos que já aparecem nos CSVs atuais.

## Fase 5 — Importação persistida ⬜

- [ ] `POST /api/imports/analyze` — lê o CSV, aplica `nameKey`/
      `formatPersonName`/`courseKey` e classifica cada linha (nova, já
      emitido, carga diferente, possível homônimo, rejeitada + motivo).
      Não grava nada.
- [ ] `POST /api/imports` — recebe as linhas confirmadas e as decisões de
      carga; em uma transação cria `imports`, faz upsert de `students` e
      cria `certificates` `pending` com a linha inteira do CSV em
      `source_data`. Conflito de unicidade em corrida
      (duas importações ao mesmo tempo) vira "já emitido", não erro 500.
- [ ] `csvReader`: e-mail deixa de ser obrigatório; nome passa pelo tratamento;
      lê atributos opcionais do aluno (cidade, UF, telefone, nascimento,
      gênero, escolaridade) com mapeamento de cabeçalhos e normalização
      (valor não reconhecido → vazio + aviso). CPF não vira campo do aluno.
- [ ] **Edição obrigatória** por curso do arquivo (escolher ou criar);
      data de conclusão ausente → data de fim da edição.
- [ ] **Homônimos** (design §7): resolução por `name_key` + apelidos;
      pergunta quando ambíguo; "nova pessoa" cria o próximo `homonym_seq`.
- [ ] Aluno excluído (soft delete) não é reutilizado: cria novo + aviso.
- [ ] Front: a etapa "Confira os alunos" mostra a classificação e as
      decisões de carga; botão "Importar".

**Testes:** CSV com homônimo, curso inexistente, carga diferente, linha
duplicada no mesmo CSV, reimportação do mesmo CSV (nada novo criado).

## Fase 6 — Lotes de assinatura ⬜

- [ ] `POST /api/signing-batches` — certificados `pending` selecionados
      (pode misturar cursos e edições); transação: trava as linhas
      (`for update`), cria o lote, atribui **número de registro**
      (`next_registration_number`), grava `printed_*`, `template_version_id`,
      `batch_page`/`page_count`, muda para `in_signing`.
- [ ] Geração do PDF único como **trabalho em partes**
      ([arquitetura §1](../arquitetura/design.md)); falha definitiva →
      lote cancelado automaticamente.
- [ ] `GET /api/signing-batches` / `:id` — lista e detalhe.
- [ ] `POST /api/signing-batches/:id/cancel` (**owner**) — volta os
      certificados para `pending`, limpa dados do lote, auditado.
- [ ] Front: tela "Lotes" (aguardando assinatura / assinados) e "Gerar
      lote" a partir dos pendentes.

## Fase 7 — Retorno assinado ⬜

- [ ] `POST /api/signing-batches/:id/signed` — recebe o PDF assinado:
      1. qpdf (decrypt);
      2. páginas finais do Certisign = tudo depois das `soma(page_count)`
         páginas de certificados (quantidade **variável**, ≥ 1); a primeira
         delas precisa conter "PROTOCOLO DE ASSINATURA", senão erro claro;
      3. confere o nome extraído de cada página com `printed_name`
         (comparando por `nameKey`); qualquer divergência → erro com a
         lista, nada gravado;
      4. salva `signed-source.pdf` e cada `signed/{id}.pdf`;
      5. transação: certificados → `signed`, lote → `signed`.
      Passos 3–4 rodam **em partes**; o 5 acontece ao juntar.
- [ ] Se o upload do Storage falhar no meio: apagar os arquivos já
      enviados e não mudar status (reenvio seguro).
- [ ] Front: na tela do lote, "Enviar PDF assinado". A aba atual
      "Separar PDF assinado" continua como ferramenta avulsa, sem banco.

## Fase 8 — Consulta, download e cancelamento ⬜

- [ ] `GET /api/certificates` — filtros: curso, status, nome, lote,
      importação, período; paginação.
- [ ] Download individual (URL assinada) e em lote (ZIP).
- [ ] Editar `pending` (carga, data, nome do aluno).
- [ ] Cancelar: `pending` (admin/owner), `signed` (**owner**), com motivo.
- [ ] Front: tela "Certificados".

## Fase 9 — Usuários e audit log ⬜

- [ ] Owner: convidar (`auth.admin.inviteUserByEmail`), mudar nível,
      desativar/reativar. A regra "sempre um owner ativo" vem do banco.
- [ ] Owner: tela de audit log com filtros.

## Fase 10 — Deploy ⬜

- [ ] API em container (Docker com `qpdf`) — Render, Railway ou Fly.
- [ ] Front na Vercel com `API_URL` definida no build.
- [ ] Variáveis de ambiente nos dois serviços; segredos só na API.
- [ ] Remover o armazenamento temporário de downloads em memória (as
      rotas sem banco passam a usar Storage ou continuam efêmeras, a decidir).

---

## Dependência com Templates

A feature de templates (próxima) muda o schema: `templates`,
`template_versions`, `courses.template_id`,
`certificates.template_version_id` e `page_count`. **Ordem sugerida:**
fases 1–5 podem andar antes; as fases 6–7 (lote e retorno assinado)
devem usar o template do curso, então ficam depois do modelo de dados de
templates estar definido.

## Riscos

| Risco | Mitigação |
|---|---|
| Homônimos viram o mesmo aluno | aviso na importação; desambiguação se ocorrer (Q1 do design) |
| PDF devolvido pelo Certisign com páginas reordenadas | conferência de nome por página antes de gravar |
| Falha no meio do retorno assinado | gravar arquivos primeiro, status por último em transação; limpar em caso de erro |
| Vazamento da service_role key | só no backend, só em variável de ambiente; nunca no front ou no git |
| qpdf ausente no servidor | imagem Docker com qpdf; checagem na subida da API |

## Questões em aberto

Ver [design §15](design.md#15-questões-em-aberto).
