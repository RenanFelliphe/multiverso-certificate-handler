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
| M6 | Motor de templates + certificado atual migrado | T1, T2, T3, T4 | 🔜 |
| M7 | Emissão oficial: lote (com registro) e retorno assinado | B6, B7, T10 | ⬜ |
| M8 | Consulta: páginas de curso e aluno, busca, segunda via, mesclar, excluir/restaurar | B8, C4, C5, C6, C7, A§2 | ⬜ |
| M9 | Editor de templates | T5, T6, T7, T8, T9 | ⬜ |
| M10 | Ferramentas com banco + histórico + exportações | F4, F5, F6, F7, C8 | ⬜ |
| M11 | Análise: dashboards, início com pendências, relatório da edição | C9, C10, C11 | ⬜ |
| M12 | Configurações: usuários, audit log, itens excluídos | B9 | ⬜ |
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
