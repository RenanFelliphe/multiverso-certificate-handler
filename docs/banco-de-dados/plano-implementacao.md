# Plano de implementação — Banco de dados (Supabase)

> A ordem entre este plano e os demais está no [roteiro único](../roteiro.md).

Como sair do sistema sem estado atual para o descrito em
[`design.md`](design.md). Cada fase entrega algo utilizável e testável.

**Legenda:** ✅ feito · 🔜 próximo · ⬜ pendente · 👤 ação manual sua

| Fase | Entrega | Status |
|---|---|---|
| 0 | Schema + tratamento de nomes | ✅ |
| 1 | Projeto Supabase provisionado | ✅ ² |
| 2 | Infra da API (conexão, auth, permissões, auditoria) | ✅ ¹ |
| 3 | Login no front | ✅ ¹ |
| 4 | Cursos | ✅ |
| 5 | Importação persistida | ✅ ³ |
| 6 | Lotes de assinatura | ✅ ⁴ |
| 7 | Retorno assinado (separação pelo mapa do lote) | ✅ ⁴ |
| 8 | Consulta, download e cancelamento | ✅ |
| 9 | Usuários e audit log (owner) | ✅ ⁵ |
| 10 | Deploy | ⬜ |

¹ Código pronto e testado contra o schema real em Postgres em memória
(21/12/2026); falta o teste de ponta a ponta com o Supabase de verdade,
que depende da fase 1.

³ Migration `20261222120000_import_selection.sql` ainda precisa ser
aplicada no Supabase (👤).

⁴ Migration `20261224120000_signing_batches.sql` ainda precisa ser
aplicada no Supabase (👤).

⁵ M12 (22/12/2026). Migration `20261228120000_users_audit.sql` (só índices)
ainda precisa ser aplicada no Supabase (👤), e `APP_URL` + a URL
`APP_URL/recuperar-senha` em Authentication › URL Configuration ›
Redirect URLs, para o link do convite.

² Conferido em 21/12/2026: migrations e buckets aplicados, cadastro
aberto desligado, só Email, owner ativo com 2FA. Os ajustes do passo 4
que só aparecem no painel (senha, senhas vazadas, sessões) não foram
conferidos daqui.

---

## Fase 0 — Base ✅

- [x] Migration `prisma/migrations/20261221120000_initial_schema.sql`
      (tabelas, enums, índices, triggers, RLS, bucket).
- [x] Validada em Postgres em memória (PGlite) simulando `auth`,
      `storage` e `extensions`: regras de unicidade, status, congelamento,
      volta de lote cancelado, último owner, formato e unicidade do código.
- [x] `backend/src/nameNormalizer.ts` (`nameKey`, `formatPersonName`,
      `courseKey`) + 11 testes (`npm test`).

## Fase 1 — Provisionar o Supabase ✅

1. Criar o projeto no Supabase (região São Paulo, `sa-east-1`).
2. Aplicar as **duas** migrations de `prisma/migrations/`, em ordem: SQL
   Editor (colar cada arquivo) **ou** `supabase link` + `supabase db push`.
3. Authentication → Providers: manter só **Email**; desligar
   "Allow new users to sign up".
4. Segurança do login ([arquitetura §3](../arquitetura/design.md)):
   - Authentication → Providers → Email: senha com **mínimo de 10**
     caracteres e **"Prevent use of leaked passwords"** ligado;
   - Authentication → Multi-Factor: **TOTP** habilitado;
   - Authentication → Sessions: "Time-box user sessions" = **12 h** e
     "Inactivity timeout" = **2 h**, se o plano tiver. Os dois limites
     também são aplicados pelo sistema: a API recusa sessões com mais de
     12 h desde o login, e a interface encerra a sessão após 2 h sem
     atividade;
   - Authentication → Rate Limits: manter os limites de login.
5. Authentication → URL Configuration: **Site URL** = endereço da
   interface (`http://localhost:3000` por enquanto) e, em Redirect URLs,
   `http://localhost:3000/recuperar-senha`. Sem isso o link de "esqueci a
   senha" não volta para o sistema.
6. Criar seu usuário (Authentication → Users → Add user, "Auto Confirm")
   e promover a owner (SQL no fim da primeira migration). No primeiro
   login o sistema pede o cadastro do aplicativo autenticador (2FA
   obrigatório para owner).
7. Preencher `backend/.env` e `frontend/.env.local` a partir dos
   `.env.example` (nunca no código/commit):

| Variável | Onde | Uso |
|---|---|---|
| `SUPABASE_URL` | backend (`NEXT_PUBLIC_SUPABASE_URL` no frontend) | endereço do projeto |
| `SUPABASE_SERVICE_ROLE_KEY` | **só backend** | acesso total — segredo |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | frontend | só login |
| `DATABASE_URL` | **só backend** | conexão Postgres (pooler, modo transação) — segredo |

**Pronto quando:** `pnpm dev:api` sobe sem o aviso "nenhum owner ativo"
(a API lê `profiles` na subida) e você entra pela interface com senha +
código do autenticador.

## Fase 2 — Infra da API ✅

**Decisão técnica — duas conexões:**
- **`postgres` (driver SQL) com `DATABASE_URL`** para dados. Motivo:
  importação, criação de lote e retorno assinado precisam de **transação**
  (tudo ou nada), que o `supabase-js` não oferece.
- **`@supabase/supabase-js` com service_role** para Auth (validar token,
  convidar usuários) e Storage.

Tarefas:
- [x] `src/env.ts` — lê e valida as variáveis; falha na subida se faltar.
- [x] `src/db.ts` — pool `postgres` + helper `tx(fn)`.
- [x] `src/supabase.ts` — cliente service_role.
- [x] Middleware `requireAuth`: lê `Authorization: Bearer`, valida com
      `auth.getUser(token)`, carrega `profiles`, recusa `active = false`,
      põe `req.user = { id, role, name }`.
- [x] `requireRole('owner')` para rotas críticas.
- [x] `audit(tx, user, action, entity, id, details)`.
- [x] Tradução de erros do banco para mensagens do usuário (violação de
      `certificates_one_active_per_student_course` → "aluno já tem
      certificado ativo neste curso", erros dos triggers → mensagem do
      trigger).
- [x] `GET /api/me`.
- [x] As rotas atuais passam a exigir login.

- [x] Também: `PATCH /api/me` (nome, auditado), limite de requisições por
      usuário (`src/rateLimit.ts`), sessão com mais de 12 h → 401, regras de
      2FA (`mfa_required` / `mfa_enroll_required`), checagem do `qpdf` e do
      banco na subida.
- Notas: a unicidade vigente é `certificates_one_active_per_student_edition`
  (por edição, migration 2); as duas mensagens estão em `src/dbErrors.ts`.
  Rotas de owner exigem `aal2`; o owner sem 2FA cadastrado é barrado em
  todas as rotas, menos `GET /api/me`.

**Testes** (`src/auth.test.ts`, PGlite com as migrations reais): token
ausente/inválido → 401; usuário inativo → 403; admin em rota de owner →
403; owner sem 2FA → 403; 2FA pendente → 403; sessão de 13 h → 401;
`PATCH /api/me` grava no audit log; tradução de unicidade e de trigger. ✅

## Fase 3 — Login no front ✅

- [x] `@supabase/supabase-js` no front, só com `SUPABASE_ANON_KEY`.
- [x] Página `/login` (e-mail + senha, "esqueci a senha").
- [x] Sessão: redirecionar para `/login` sem sessão; renovar token.
- [x] `lib/api.ts` envia `Authorization: Bearer <access_token>` em toda
      chamada; 401 → volta ao login.
- [x] Menu do usuário (nome, nível, sair); itens de owner ocultos para admin.
- [x] **Segurança** ([arquitetura §3](../arquitetura/design.md)): senha
      mínima de 10 caracteres + bloqueio de senhas vazadas; **2FA (TOTP)
      obrigatório para owner** (cadastro no primeiro login; API exige
      `aal2` nas rotas de owner), opcional para admin; sessão de 12 h e
      2 h de inatividade; limite de tentativas; confirmação digitando o
      nome em ações críticas.
- [x] Tela `/conta`: nome, senha, ativar/desativar 2FA (owner não desativa).
- [x] `/login/2fa` (código ou cadastro com QR Code) e `/recuperar-senha`
      (pedido do link e nova senha; contas com 2FA confirmam o código antes).
- Pendente: a **confirmação digitando o nome** do item fica para as
  primeiras ações críticas (M8 e M12), que ainda não existem. Ainda não
  há itens de owner no menu. O limite de tentativas de login é o do
  Supabase (fase 1, passo 4).

## Fase 4 — Cursos ✅

- [x] API: listar, criar (admin/owner), editar nome, ativar/desativar,
      alterar `default_hours` (**owner**, auditado) — `src/catalog/courses.ts`.
- [x] Front: tela "Cursos" (`/cursos`, `/cursos/novo`, `/cursos/[id]`,
      `/cursos/[id]/editar`).
- [x] Carga inicial: `pnpm --filter backend seed` (`src/seed.ts`) cria as
      listas e os cursos que já aparecem nos CSVs atuais; idempotente.

**Testes** (`src/catalog/catalog.test.ts`): nome duplicado, carga só
owner, filtros, curso excluído some e libera o nome, contadores. ✅

## Fase 5 — Importação persistida ✅

- [x] `POST /api/imports/analyze` — lê o CSV, aplica `nameKey`/
      `formatPersonName`/`courseKey` e classifica cada linha (nova, já
      emitido, carga diferente, possível homônimo, rejeitada + motivo).
      Não grava nada.
- [x] `POST /api/imports` — recebe as linhas confirmadas e as decisões de
      carga; em uma transação cria `imports`, faz upsert de `students` e
      cria `certificates` `pending` com a linha inteira do CSV em
      `source_data`. Conflito de unicidade em corrida
      (duas importações ao mesmo tempo) vira "já emitido", não erro 500.
- [x] Leitor da importação (`src/imports/`, no lugar do `csvReader`, que
      fica só para a ferramenta avulsa): e-mail deixa de ser obrigatório; nome passa pelo tratamento;
      lê atributos opcionais do aluno (cidade, UF, telefone, nascimento,
      gênero, escolaridade) com mapeamento de cabeçalhos e normalização
      (valor não reconhecido → vazio + aviso). CPF não vira campo do aluno.
- [x] **Edição obrigatória** por curso do arquivo (escolher ou criar);
      data de conclusão ausente → data de fim da edição.
- [x] **Homônimos** (design §7): resolução por `name_key` + apelidos;
      pergunta quando ambíguo; "nova pessoa" cria o próximo `homonym_seq`.
- [x] Aluno excluído (soft delete) não é reutilizado: cria novo + aviso.
- [x] **Seleção de quem recebe** antes da classificação: só as linhas do
      grupo "Recebe" seguem para a importação
      ([cursos design §12](../cursos-alunos-dashboards/design.md)).
- [x] Front: a etapa "Confira os alunos" mostra a classificação e as
      decisões de carga; botão "Importar".

**Testes** (`src/imports/imports.test.ts`, PGlite com as migrations reais;
`src/imports/rules.test.ts` para o avaliador e a leitura): homônimo, apelido,
aluno excluído, curso inexistente (com sugestão), carga diferente, linha
duplicada no mesmo CSV, reimportação do mesmo CSV (nada novo criado),
edição encerrada, regra salva e coluna sumida, .xlsx. ✅

Notas: as duas rotas recebem a planilha de novo (multipart `file` +
`options`); a confirmação reanalisa e só grava sem nada em Revisar nem
escolha pendente. Migration `20261222120000_import_selection.sql`:
`course_selection_rules` e `imports.file_format`/`sheet_name`/`selection`.

## Fase 6 — Lotes de assinatura ✅

- [x] `POST /api/signing-batches` — certificados `pending` selecionados
      (pode misturar cursos e edições); transação: trava as linhas
      (`for update`), cria o lote, atribui **número de registro**
      (`next_registration_number`), grava `printed_*`, `template_version_id`,
      `batch_page`/`page_count`, muda para `in_signing`.
- [x] Geração do PDF único como **trabalho em partes**
      ([arquitetura §1](../arquitetura/design.md)); falha definitiva →
      lote cancelado automaticamente.
- [x] `GET /api/signing-batches` / `:id` — lista e detalhe.
- [x] `POST /api/signing-batches/:id/cancel` (**owner**) — volta os
      certificados para `pending`, limpa dados do lote, auditado.
- [x] Front: tela "Lotes" (aguardando assinatura / assinados) e "Gerar
      lote" a partir dos pendentes.

## Fase 7 — Retorno assinado ✅

- [x] `POST /api/signing-batches/:id/signed` — recebe o PDF assinado:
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
- [x] Se o upload do Storage falhar no meio: apagar os arquivos já
      enviados e não mudar status (reenvio seguro).
- [x] Front: na tela do lote, "Enviar PDF assinado". A aba atual
      "Separar PDF assinado" continua como ferramenta avulsa, sem banco.


**Testes** (`src/batches/batches.test.ts`): lote bloqueado sem gravar
nada, ordem e congelamento dos dados, número de registro reaproveitado
depois do cancelamento, outro admin tocando o trabalho, cancelamento só do
owner, retorno com nome divergente e sem protocolo, retorno completo com
duas páginas de protocolo, cancelamento automático depois de 3 falhas. ✅

Notas: migration `20261224120000_signing_batches.sql` (`number` do lote,
`page_count`, `merged_size`, `cancel_reason`, índice por lote em
`processing_jobs`). Lote com até 500 certificados, ordenado por curso,
edição e aluno. O nome é comparado por `nameKey` sem espaços (o
pdf-parse às vezes junta ou separa palavras). Os trabalhos de lote não têm
`retry` nem `cancel`; quem cancela é o owner, pelo lote. O lote cancelado
guarda o PDF gerado; os assinados enviados são apagados.

## Fase 8 — Consulta, download e cancelamento ✅

- [x] `GET /api/certificates` — filtros: curso, edição, aluno, status
      (um ou vários), nome ou código, lote, importação, período de
      conclusão; paginação; totais por status (`src/certificates/`).
- [x] Download individual (URL assinada, 15 min). O ZIP fica com a C8 (M10).
- [x] Editar `pending`: carga (`hoursOverride`; igual à padrão = sem
      override) e data. O nome impresso vem do aluno: corrige-se na página
      do aluno.
- [x] Cancelar: `pending` (admin/owner), `signed` (**owner** com 2FA), com
      motivo; `in_signing` recusado (cancelar o lote).
- [x] Front: telas "Certificados" e a do certificado.

**Testes** (`src/certificates/consultation.test.ts`, 18): filtros e
totais, correção, permissões de cancelar e segunda via, histórico, linha do
tempo, indicadores, busca, mesclagem (conflito, assinado movido, apelido,
homônimo) e exclusão/restauração. ✅

## Fase 9 — Usuários e audit log ✅

- [x] Owner: convidar (`auth.admin.inviteUserByEmail`), mudar nível,
      desativar/reativar. A regra "sempre um owner ativo" vem do banco.
      `/api/users` (`src/settings/users.ts`); tela `/configuracoes/usuarios`.
- [x] Owner: tela de audit log com filtros (`/api/audit-log`,
      `src/settings/auditLog.ts`; tela `/configuracoes/registro`).

Notas:
- O nível fica em `profiles.role` (o que a API lê) e em
  `app_metadata.role` no Supabase Auth; desativar também **bloqueia o login**
  (ban no Auth) além de a API recusar na hora. O Auth é atualizado depois
  do commit: se falhar, a resposta traz `warning` e o banco vale.
- O owner não muda nível nem desativa a própria conta (outro owner faz).
- O convite cai em `/recuperar-senha` (`type=invite`), onde a pessoa
  escolhe a senha; o endereço vem de `APP_URL` ou, sem ela, da origem do
  navegador do owner. Owner convidado ativa o 2FA no primeiro acesso.
- Lista mostra convite pendente (nunca entrou), 2FA, último acesso e
  última ação (link para o registro filtrado). Lê `auth.users` e
  `auth.mfa_factors` pela conexão do banco.
- Registro de ações: filtros por quem fez (ou "sistema"), tipo de item,
  ação, item, período (dia em Brasília) e texto nos detalhes; rótulo em
  português, nome atual do item e link para a página dele; exportação
  CSV/Excel (`/api/audit-log/export`, ela mesma auditada).

**Testes** (`src/settings/settings.test.ts`, 14): permissões (admin e owner
sem aal2 barrados), convite (e-mail único, nível, link), mudar nível e
desativar com acesso cortado na hora, própria conta, último owner, falha do
Auth vira aviso, filtros e exportação do registro, itens excluídos com
filtros. ✅

## Fase 10 — Deploy ⬜

- [x] Imagem da API: `Dockerfile` na raiz (Node 24 + `qpdf`, só dependências
      de produção, usuário sem privilégios, healthcheck em `/api/health`).
      Construir da raiz: `docker build -t certificados-api .`. Fora da imagem
      (`.dockerignore`): `.env`, `backend/data`, `backend/output`, frontend e
      docs. Cargas iniciais no container: `node dist/seed.js` e
      `node dist/templates/seed.js`.
- [ ] Hospedar a API (Render, Railway ou Fly), **uma instância só**: o limite
      de requisições e a limpeza diária ficam na memória do processo.
- [ ] Front na Vercel com `API_URL` definida no build.
- [ ] Variáveis de ambiente nos dois serviços; segredos só na API.
- [x] Remover o armazenamento temporário de downloads em memória (M3: as
      ferramentas passaram a rodar como trabalhos em partes, com arquivos no
      Storage).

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
