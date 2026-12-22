# Roteiro único

Ordem de implementação que junta as fases dos quatro planos. Cada marco
entrega algo utilizável. Fases entre parênteses apontam para os planos:

- **B** — [banco de dados](banco-de-dados/plano-implementacao.md)
- **T** — [templates](templates/plano-implementacao.md)
- **F** — [ferramentas de PDF](ferramentas-pdf/plano-implementacao.md)
- **C** — [cursos, alunos e dashboards](cursos-alunos-dashboards/plano-implementacao.md)
- **A** — [arquitetura](arquitetura/design.md)

**Legenda:** ✅ feito · 🔜 próximo · ⬜ pendente · 👤 ação sua · ⏸ adiado

| Marco | Entrega | Fases | Status |
|---|---|---|---|
| M0 | Sistema funcionando pela interface, sem banco | — | ✅ |
| M1 | Documentação e schema | B0, C0 | ✅ |
| M2 | Ferramentas novas sem banco + base do código compartilhado | F1, F2, F3, T0 | ✅ ¹ |
| M3 | Supabase no ar + API com login, 2FA e processamento em partes | B1, B2, B3, A§1, A§3 | ✅ ² |
| M4 | Cadastros: cursos (atributos, listas), edições, alunos | B4, C1, C2 (cadastro) | ✅ ³ |
| M5 | Importação persistida (CSV e .xlsx, edições, homônimos, seleção de quem recebe) | B5, C2 (importação), C3 | ✅ ⁴ |
| M6 | Motor de templates + certificado atual migrado | T1, T2, T3, T4 | ✅ ⁵ |
| M7 | Emissão oficial: lote (com registro) e retorno assinado | B6, B7, T10 | ✅ ⁶ |
| M8 | Consulta: páginas de curso e aluno, busca, segunda via, mesclar, excluir/restaurar | B8, C4, C5, C6, C7, A§2 | ✅ ⁷ |
| M9 | Editor de templates | T5, T6, T7, T8, T9 | ✅ ⁸ |
| M10 | Ferramentas com banco + histórico + exportações | F4, F5, F6, F7, C8 | ✅ ⁹ |
| M11 | Análise: dashboards, início com pendências, relatório da edição | C9, C10, C11 | ✅ ¹⁰ |
| M12 | Configurações: usuários, audit log, itens excluídos | B9 | ✅ ¹¹ |
| — | Deploy, ambientes, monitoramento, backup, CI | B10 | ⏸ |

¹ M2 (21/12/2026): workspace pnpm, `@certificados/page-planner`, separador e
agrupador novos. Das verificações técnicas da T0 ficaram pendentes as que
só importam para o motor e o editor de templates: `fontkit` no navegador
(antes do M6), `react-moveable`/`selecto` e TipTap com React 19 (antes do M9).

² M3 (21/12/2026): código pronto e testado. API com login (token do
Supabase validado a cada requisição, usuário desativado barrado, sessão de
12 h, limite de requisições), 2FA obrigatório para owner (`aal2`),
auditoria e tradução de erros do banco. Front com `/login`, `/login/2fa`,
`/recuperar-senha`, `/conta`, saída após 2 h sem atividade. Gerar, separar
e agrupar rodam **em partes**, com progresso e retomada. Os testes rodam
sobre as migrations reais em Postgres em memória. **B1 feita**
(conferido em 21/12/2026): as duas migrations e os buckets
`certificates`/`tool-outputs` no Supabase, cadastro aberto desligado,
só o provedor Email, `.env` dos dois lados preenchidos e o owner ativo
com 2FA cadastrado (login + 2FA passou pela interface). **Falta conferir**
gerar, separar e agrupar contra o Storage real (nenhum trabalho rodou
ainda) e os ajustes do Auth que só aparecem no painel (senha mínima de 10,
senhas vazadas, limites de sessão).

³ M4 (21/12/2026): API de listas gerenciadas (owner cria, renomeia,
desativa; todos leem), cursos com atributos (carga padrão só owner),
edições (criar, editar, encerrar, reabrir) e alunos (busca por nome,
apelido ou e-mail; perfil; correção de nome, e-mail e atributos, com
homônimo seguinte ao renomear para um nome já usado). Tudo auditado.
Normalização dos atributos do aluno (`studentAttributes.ts`) pronta para a
importação do M5. Carga inicial: `pnpm --filter backend seed`. Telas
`/cursos`, `/cursos/novo`, `/cursos/[id]` (com edições),
`/cursos/[id]/editar`, `/alunos`, `/alunos/[id]` e
`/configuracoes/listas`, com a barra lateral do mapa de navegação.
Ficaram para depois: exclusão/restauração (owner, C10b — com os itens
excluídos do M12), indicadores e tabela de certificados por edição (C4,
M8), linha do tempo e mesclagem do aluno (C5/C7, M8). Ensino técnico não
tem nível próprio no schema: conta como médio completo.

⁴ M5 (21/12/2026): tela `/importar` e API `POST /api/imports/analyze` (não
grava) + `POST /api/imports` (confirma numa transação), código em
`backend/src/imports/`. CSV e .xlsx (aba escolhida, datas reais, porcentagem
lida como 75), linha do cabeçalho detectada ou escolhida, mapa de cabeçalhos
editável, edição por curso (criar na hora; encerrada bloqueia), seleção de
quem recebe com regra montada pelo admin (número, opção, preenchida, data,
pelo menos N/N%, média/soma, outra coluna, data da edição, grupos E/OU,
frase ao vivo), Revisar quando não dá para avaliar, decisão manual por
linha, linhas ignoradas, duplicadas (última/primeira/revisar), "já tem nesta
edição" bloqueia, "refazendo" avisa, homônimos e apelidos, carga diferente
com escolha, data ausente = fim da edição. Regra salva no curso com a
assinatura dos cabeçalhos (religar quando uma coluna some). Migration nova
`20261222120000_import_selection.sql` (**👤 aplicar no Supabase**).
**Decisão provisória do §12.6:** quem não recebe fica registrado só na
importação (`imports.selection`, com o motivo), não na edição. Datas de
texto ambíguas (05/11/2026) pedem a escolha dia/mês ou mês/dia em vez de
assumir o `M/D/AA` do Forms (Q2). A ferramenta avulsa "Emitir certificados"
continua com o leitor antigo (`csvReader.ts`), sem banco. Testes do .xlsx
usam planilha gerada pelo `exceljs`; falta conferir com uma exportada de
verdade do Forms/Excel.

⁵ M6 (22/12/2026): motor de layout `packages/template-engine` (esquema
zod, variáveis do sistema e personalizadas, texto com quebra/justificado/
reduzir até caber, formas, imagens, tabelas com mesclagem, grupos e
rotação → lista de desenho), desenhista PDF e API de templates em
`backend/src/templates/` (rascunho com revisão e conflito, publicar com
verificações, versões, restaurar, duplicar, arquivar, vínculo com curso e
edição, imagens/fundos, fontes, prévia). O certificado atual virou o
template "Certificado padrão Multiverso"; as ferramentas sem banco já
desenham por ele. Regressão visual contra o gerador antigo: ≤ 0,03% dos
pixels (tolerância de 2 px). Lote de 200 alunos num PDF só: 81,6 MB → 0,65 MB
e 42 s → 2,2 s. `fontkit` no navegador conferido (larguras idênticas no
Chrome). Migration `20261223120000_templates.sql` e carga
`pnpm --filter backend seed:templates` (**👤 aplicar/rodar no Supabase**).
Ficaram para depois: as outras nove fontes fixas (T6) e conferir o PDF
gerado num leitor de verdade além do pdf.js. Detalhes nas notas ²–⁵ do
[plano de templates](templates/plano-implementacao.md).

⁶ M7 (22/12/2026): lotes de assinatura em `backend/src/batches/` e telas
"Lotes de assinatura", "Gerar lote" e a do lote (gerar/baixar o PDF,
enviar o assinado, cancelar). O lote congela número de registro, dados
impressos, versão do template e páginas; o PDF é gerado em partes, e falha
definitiva cancela o lote sozinha. O retorno assinado confere páginas do
Certisign e nomes antes de gravar qualquer coisa e separa pelo mapa do
lote. A importação já usa o template do curso (T10). Adiantado da T9: um
seletor simples de template na página do curso; curso novo nasce com o
template padrão. Migration `20261224120000_signing_batches.sql` (**👤
aplicar no Supabase**). Falta conferir com um PDF assinado de verdade pelo
Certisign com template de mais de uma página. Detalhes nas fases 6 e 7 do
[plano do banco](banco-de-dados/plano-implementacao.md).

⁷ M8 (22/12/2026): tela "Certificados" (`/certificados`, filtros na URL,
totais por status) e a do certificado (`/certificados/[id]`: dados, texto
congelado, linha da planilha, histórico), com corrigir pendente (carga e
data), cancelar com motivo (pendente: admin/owner; assinado: owner; em
lote: nunca — cancela-se o lote), **segunda via** (cancela e cria outro
pendente na mesma edição, apontando para o antigo) e download do assinado.
Página do curso com indicadores (status, alunos, horas certificadas, meta
do ano, tempo até assinatura) e edições recolhíveis com indicadores
(concluintes × meta, taxa de conclusão só com inscritos informados) e a
tabela de certificados. Página do aluno com ações nos certificados, **linha
do tempo** e, para o owner, **mesclar** (prévia, bloqueio por edição em
comum, apelidos, dados que faltam completados) e **excluir**. **Busca
global** no topo do menu (Ctrl+K ou `/`): alunos e apelidos com tolerância
a erro de digitação, cursos, edições e código. **Exclusão reversível** de
aluno, curso e edição (owner), recusada com certificado em lote aguardando
assinatura; restaurar em Configurações › Itens excluídos (a tela simples
já entrou; filtros e o restante ficam no M12). Código em
`backend/src/certificates/`, `catalog/{merge,timeline,deletion,indicators}.ts`
e `search.ts`. Migration `20261225120000_student_merge.sql` (**👤 aplicar no
Supabase**): o congelamento aceita trocar o aluno de um certificado em lote
ou assinado **só dentro da transação da mesclagem**. Ficaram para o M10:
ZIP por curso/edição e exportação de listas; relatório da edição no M11.
A rota `/cursos/[id]/edicoes/[edicaoId]` não foi criada: a edição abre
recolhível na página do curso (link `#edicao-…`).

⁸ M9 (22/12/2026): editor de templates em `/templates` e `/templates/[id]`
(menu Cadastros › Templates): páginas, camadas, propriedades, texto com
variáveis e formatação, imagens, fundo (imagem ou PDF), formas, tabelas com
mesclar, cores, fontes (com envio), variáveis, alinhar/distribuir/agrupar,
copiar/colar entre templates, atalhos, salvamento automático, publicar com
resumo, versões, duplicar e prévia com aluno real. Seleção e alças feitas
no próprio SVG (sem `react-moveable`/`selecto`). As 10 fontes fixas:
migration `20261226120000_builtin_fonts.sql` (**👤 aplicar no Supabase e
rodar `pnpm --filter backend seed:templates` de novo**). Detalhes na nota ⁷
do [plano dos templates](templates/plano-implementacao.md).

⁹ M10 (22/12/2026): **histórico** das ferramentas em
`/ferramentas/historico` (toda execução, com falhas; arquivo por 7 dias;
repetir; limpeza diária), **predefinições salvas** no separador,
**"Gerar PDFs"** a partir dos certificados do banco (assinados do Storage;
pendentes desenhados pelo template com sufixo `-sem-assinatura`; ZIP em
`Curso/Edição/`), **agrupador** misturando arquivos e certificados do
banco, **reconhecimento de nomes pelo banco** (alunos, apelidos e cursos;
empate → número da página + aviso), **exportações CSV/Excel** das listas
(alunos sem telefone/nascimento) e **ZIP dos assinados** por curso/edição.
Código em `backend/src/tools/`, `backend/src/exports/` e
`jobs/*Job.ts`. Migration `20261227120000_tool_history.sql` (**👤 aplicar
no Supabase**). Detalhes nos planos das
[ferramentas](ferramentas-pdf/plano-implementacao.md) e de
[cursos e alunos](cursos-alunos-dashboards/plano-implementacao.md) (C8).

¹⁰ M11 (22/12/2026): **dashboards** de cursos (`/dashboards/cursos`) e de
alunos (`/dashboards/alunos`), com filtros na URL (período pela data de
conclusão — padrão o ano corrente —, curso, edição, origem, programa,
área, nível, modalidade): cartões, status, evolução mensal, meta anual ×
realizado, taxa de conclusão ("sem dados" quando não há inscritos), por
edição, distribuições e perfil dos alunos (UF, cidade, faixa etária,
gênero, escolaridade, com "não informado"); cada gráfico com tabela e CSV.
**Início** em `/`: lotes atrasados (`BATCH_STALE_DAYS`, padrão 7),
pendentes por edição, importações com avisos e edições para encerrar; as
ferramentas foram para `/ferramentas` (links antigos redirecionados).
**Relatório da edição** em PDF (layout fixo, pdf-lib) na página do curso.
Código em `backend/src/dashboards/`; sem migration nova. Volume simulado
(20 mil certificados, PGlite): ~1,5 s no dashboard mais pesado. **Falta
conferir** o tempo no Supabase com dados reais. Detalhes nas fases C9–C11
do [plano de cursos e alunos](cursos-alunos-dashboards/plano-implementacao.md).

¹¹ M12 (22/12/2026): **Usuários** em `/configuracoes/usuarios` (convidar
por e-mail com nível, tornar owner/admin, desativar/reativar com
confirmação digitando o nome; convite pendente, 2FA, último acesso e última
ação). Desativar corta a API na hora e bloqueia o login no Supabase Auth.
O owner não altera a própria conta; "sempre um owner ativo" continua no
banco. O convite leva a `/recuperar-senha`, onde a pessoa escolhe a senha.
**Registro de ações** em `/configuracoes/registro` (filtros na URL: quem,
tipo de item, ação, item, período, texto; detalhes; link para o item;
CSV/Excel). **Itens excluídos** completos (abas com totais, busca, quem
excluiu, período, paginação). Código em `backend/src/settings/` e
`catalog/deletedItems.ts`. Migration `20261228120000_users_audit.sql` (só
índices) e variável `APP_URL` (**👤 aplicar no Supabase; incluir
`APP_URL/recuperar-senha` nas Redirect URLs do Auth**). **Falta conferir**
o convite de ponta a ponta com o Supabase real (e-mail, link, ban).

## Por que essa ordem

- **M2 antes do banco:** as ferramentas novas não dependem do Supabase e
  substituem as telas atuais; enquanto isso o Supabase é provisionado (👤).
- **M6 antes de M7:** o lote oficial já nasce usando templates, número de
  registro e variáveis — não vale construir a emissão duas vezes.
- **M6 (motor) antes de M9 (editor):** o certificado atual migra cedo e
  sem mudança visível; o editor é construído sobre uma base testada.
- **M8 antes dos dashboards:** os dashboards precisam de dados reais
  emitidos pelo fluxo novo.

## Fora do roteiro

- Certificados antigos **não** são importados: o sistema começa do zero.
- Integração por API com o Certisign: em verificação; envio/retorno
  continuam manuais.
- Página pública de validação: não planejada; o template decide se
  imprime o código.
