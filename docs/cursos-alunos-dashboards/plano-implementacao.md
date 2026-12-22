# Plano de implementação — Cursos, edições, alunos e dashboards

Como implementar o descrito em [`design.md`](design.md). Encaixa nas
fases do [plano do banco](../banco-de-dados/plano-implementacao.md):
as fases aqui (C1…) assumem que a infra da API e o login (banco fases
2–3) existem.

A ordem geral está no [roteiro único](../roteiro.md).

**Legenda:** ✅ feito · 🔜 próximo · ⬜ pendente

| Fase | Entrega | Depende de | Status |
|---|---|---|---|
| C0 | Migration (edições, atributos, listas, apelidos, histórico) | — | ✅ |
| C1 | Listas gerenciadas + atributos de curso | Banco 4 | ✅ |
| C2 | Edições + importação com edição | Banco 5 | ✅ ¹ |
| C3 | Importação de .xlsx | C2 | ✅ |
| C4 | Página do curso | C2 | ✅ ² |
| C5 | Página do aluno + linha do tempo | C2 | ✅ ² |
| C6 | Busca global | C4, C5 | ✅ ² |
| C7 | Segunda via + mesclar alunos | C5 | ✅ ² |
| C8 | Exportações e download em massa | C4 | ✅ (M10) |
| C9 | Dashboards de cursos e alunos | C4, C5 | ✅ ³ |
| C10 | Tela inicial de pendências | C9 | ✅ ³ |
| C11 | Relatório da edição (PDF) | C4 | ✅ ³ |

¹ Cadastro de edições (e de alunos) pronto no M4; a importação no M5 (`backend/src/imports/`, tela `/importar`).

² M8 (22/12/2026). A exclusão reversível (C10b) também entrou, com uma tela
simples de itens excluídos; ver nota ⁷ do [roteiro](../roteiro.md).

³ M11 (22/12/2026), código em `backend/src/dashboards/`; ver nota ¹⁰ do
[roteiro](../roteiro.md).

---

## C0 — Migration ✅
- [x] `20261221130000_courses_editions_tools.sql`: `course_sources`,
      `programs`, `subject_areas`, atributos em `courses`, `editions`,
      `certificates.edition_id` / `replaces_certificate_id`, unicidade por
      aluno + edição, `student_aliases`, `student_merges`, `tool_runs`,
      `tool_presets`, índices trigram, bucket `tool-outputs`.
- [x] Validada junto com a inicial (PGlite): listas, período, nome de
      edição único, refazer em outra edição, edição de outro curso, apelido
      × aluno, congelamento da edição, segunda via, busca, expiração 7 dias.
- [x] Acréscimos (21/12): atributos do aluno (cidade, UF, telefone,
      nascimento, gênero, escolaridade), `homonym_seq`, exclusão reversível
      de alunos/cursos/edições (nome reutilizável), número de registro
      (`registration_counters` + `next_registration_number`),
      `processing_jobs`. Validados (PGlite).
- [ ] `editions.template_id` entra na migration dos templates (T1).

## C1 — Listas e atributos ✅
- [x] API: CRUD das 3 listas (**owner**; leitura para todos), nome com
      `courseKey` para unicidade, desativar/reativar, audit (`src/catalog/lists.ts`).
- [x] API de cursos: atributos novos; validação (ativo na lista, meta > 0).
      Item desativado continua aceito no curso que já o usa.
- [x] Front: formulário do curso com os atributos; atalho "+ novo item"
      visível só para owner; tela "Listas" (owner, `/configuracoes/listas`).
- [x] Carga inicial das listas com os valores já conhecidos (`src/seed.ts`).

## C2 — Edições e importação ✅
- [x] API: CRUD de edições, encerrar/reabrir, audit (`src/catalog/editions.ts`);
      front na página do curso. Excluir edição fica com a C10b.
- [x] Cadastro de alunos: busca, perfil e correção de dados
      (`src/catalog/students.ts`, `/alunos`).
- [x] Importação: para cada curso do CSV, escolher/criar edição;
      bloquear edição encerrada; classificação "já tem certificado em outra
      edição" (aviso, não bloqueio) e "já tem nesta edição" (bloqueio).
- [x] Resolver aluno por `students.name_key` **ou** `student_aliases`;
      homônimos com escolha na conferência (banco design §7).
- [x] Atributos do aluno: mapa de sinônimos de cabeçalho + normalização
      (design §5.1), com testes; vazio não apaga valor salvo.
      (`src/studentAttributes.ts` + mapa de cabeçalhos em `src/imports/fields.ts`.)
- [x] Data de conclusão ausente → fim da edição.
- [x] Fluxo de importação do plano do banco (fase 5): leitor novo em
      `src/imports/`; o `analyzeCsv` antigo fica só para a ferramenta avulsa.
- [x] **Seleção de quem recebe** (design §12):
  - [x] Leitura: linha do cabeçalho (detectar ou escolher), ignorar linhas
        vazias, marcar linhas para ignorar, tipo deduzido por coluna,
        normalização de número/%/texto/vazio/data.
  - [x] Avaliador de regras puro (sem banco), com testes: número, opção,
        preenchida, data, "pelo menos N / N%"; média e soma; valor = outra
        coluna; valor = data da edição; grupos E/OU; resultado Recebe /
        Não recebe / Revisar com motivo.
  - [x] Verificações fixas: dados do certificado, linha duplicada (manter
        última/primeira/revisar), já tem certificado nesta edição.
  - [x] Ajuste manual linha a linha (vale mais que a regra, registrado).
  - [x] Regra salva no curso com a assinatura dos cabeçalhos; coluna
        ausente → religar antes de avançar; alteração auditada
        (migration nova).
  - [x] Front: tabela, construtor de regra, frase ao vivo, três grupos,
        botão "Importar N" bloqueado enquanto houver Revisar.
  - [ ] 👤 Decidir se quem não recebe é gravado na edição (design §12.6).
        Provisório: fica só em `imports.selection.notReceived`, com o motivo.

## C3 — .xlsx ✅
- [x] Ler .xlsx com `exceljs` (primeira aba ou escolha); células de data
      como data; mesmos mapeamentos de cabeçalho do CSV.
- [x] Porcentagem formatada no Excel (guardada como `0,75`) lida como 75
      na seleção (design §12.1).
- [x] Testes com planilha gerada pelo `exceljs` (aba, datas reais, %, título
      acima do cabeçalho).
- [ ] 👤 Conferir com uma planilha real exportada do Forms/Excel.

## C4 — Página do curso ✅
- [x] `GET /api/courses/:id` (atributos + `indicators`) e
      `GET /api/courses/:id/editions` (com `indicators` por edição); os
      certificados paginados vêm de `GET /api/certificates?edition=`
      (`src/catalog/indicators.ts`).
- [x] Front: cabeçalho com meta do ano, edições recolhíveis, tabela por
      edição com as ações. ZIP, relatório e exportar ficam com C8/C11.

## C5 — Página do aluno ✅
- [x] `GET /api/students/:id` (dados, apelidos, indicadores, certificados).
- [x] `GET /api/students/:id/timeline` (audit_log do aluno, dos alunos
      mesclados nele e dos certificados + importações + lotes + assinatura;
      `src/catalog/timeline.ts`).
- [x] Front: perfil, certificados com ações, linha do tempo, editar.

## C6 — Busca global ✅
- [x] `GET /api/search?q=` — alunos (nome + apelidos, `word_similarity`
      sobre `nameKey(q)`), cursos, edições, código exato/parcial; 6 por
      tipo (`src/search.ts`).
- [x] Front: campo no topo do menu, atalho `/` ou Ctrl+K, resultados
      agrupados, Enter abre o primeiro (`components/GlobalSearch.tsx`).

## C7 — Segunda via e mesclagem ✅
- [x] `POST /api/certificates/:id/reissue` (motivo): transação cancela +
      cria novo com `replaces_certificate_id`, mesma edição e dados;
      assinado → owner; em lote → recusado.
- [x] `GET /api/students/:id/merge-preview?other=` e
      `POST /api/students/:id/merge` (**owner**): transação — conferir
      conflito de edição, mover certificados (inclusive assinados, com
      `app.student_merge` liberando o congelamento só nessa transação),
      criar apelidos (nome do removido + apelidos dele; não quando outro
      homônimo ainda usa o nome), completar dados que faltam, registrar
      `student_merges`, apagar aluno removido, audit (`src/catalog/merge.ts`).
- [x] Front: botão na página do aluno com busca do outro aluno, prévia e
      confirmação digitando o nome.

## C8 — Exportações e download em massa ✅
- [x] `GET /api/exports/{certificates|students|courses|editions}?format=csv|xlsx`
      com os mesmos filtros das listas (CSV com `;`, BOM e fórmulas
      neutralizadas; Excel com cabeçalho fixo e filtro; até 50 mil linhas;
      audit `export.download`). Botões nas listas de certificados, alunos,
      cursos e na página do curso (certificados do curso, edições, lista de
      cada edição) (`src/exports/exports.ts`).
- [x] ZIP dos assinados por curso/edição como trabalho em partes
      (`POST /api/jobs/bulk-download`, 50 PDFs por parte,
      `JOB_CHUNK_BULK`), em pastas `Curso/Edição/`; grava em `tool_runs`.
      Cada parte lê só os seus PDFs; a montagem final ainda junta os ZIPs
      das partes em memória (aceitável até ~20 mil; streaming fica para
      quando o volume pedir).
- [x] Exportação de alunos sem telefone e nascimento (LGPD).

## C9 — Dashboards ✅
- [x] Indicadores por cidade/UF, faixa etária, gênero e escolaridade
      ("não informado" visível, por último); ignorar itens excluídos.
- [x] Consultas SQL por indicador (design §7), com filtros comuns
      (`dashboards/filters.ts`: período pela data de conclusão — padrão o
      ano corrente —, curso, edição, origem, programa, área, nível e
      modalidade da edição); testes com dados de exemplo
      (`dashboards/dashboards.test.ts`).
- [x] API: `GET /api/dashboards/courses` e `/students` (`dashboards/dashboards.ts`).
- [x] Front: `/dashboards/cursos` e `/dashboards/alunos` (filtros na URL):
      cartões, barra de status, colunas por mês, barras, meta × realizado,
      tabela por edição; cada gráfico com "Tabela" e CSV
      (`components/charts.tsx`; cores conferidas com o validador da skill
      de dataviz).
- [x] Tempo com volume simulado (20 mil certificados, 2 mil alunos, PGlite
      em memória — mais lento que o Postgres): cursos ~1,2 s, alunos
      ~1,5 s, início ~0,13 s. Views materializadas só se o Supabase passar
      de ~1 s com dados reais (design §11).

Definições adotadas: **novo aluno** = primeiro certificado (qualquer curso)
dentro do período; **faixa etária** = idade na conclusão mais recente do
aluno no período; **meta anual** usa o ano do fim do período; a cidade da
distribuição de cursos é a da edição, a do perfil dos alunos é a do aluno.

## C10b — Exclusão reversível ✅ (M8)
- [x] API (**owner**): excluir/restaurar aluno, curso e edição; audit;
      recusa com certificado aguardando assinatura; restaurar com nome em
      uso é recusado (`src/catalog/deletion.ts`).
- [x] Filtrar `deleted_at is null` em todas as listas, busca e importação.
- [x] Tela Configurações › Itens excluídos (versão simples; o M12 completa).
- [x] M12: abas por tipo com totais, busca por nome (sem acento) ou
      e-mail, quem excluiu, período, paginação, edições que voltam com o
      curso e link para o histórico do item (`src/catalog/deletedItems.ts`).

## C10 — Pendências ✅
- [x] `GET /api/home` com os blocos do design §8 (`dashboards/home.ts`);
      prazo de lote em `BATCH_STALE_DAYS` (padrão 7). "Importações com
      avisos" = últimos 30 dias com linhas que não receberam ou decisões
      manuais (os avisos por linha da conferência não são gravados).
- [x] Front: `/` virou o Início (pendências, atalhos, encerrar edição ali
      mesmo); as ferramentas foram para `/ferramentas` (links antigos
      `/?secao=…` são redirecionados). Menu com Início e o grupo Análise.

## C11 — Relatório da edição ✅
- [x] Layout fixo com pdf-lib e Montserrat (`dashboards/editionReport.ts`):
      capa com dados da edição e do curso + indicadores; tabela dos alunos
      (sem cancelados) com nome em até 3 linhas, cabeçalho repetido em cada
      página, rodapé "gerado em … por …" e "Página X de Y". Botão
      "Relatório (PDF)" em cada edição da página do curso; auditado
      (`edition.report`).

## Riscos

| Risco | Mitigação |
|---|---|
| Mesclagem errada (pessoas diferentes) | prévia antes de confirmar; só owner; registro completo em `student_merges` para correção manual |
| Dashboards lentos com o tempo | índices já criados; views materializadas se necessário |
| Edição esquecida aberta | aviso na tela de pendências |
| Inscritos não informados → taxa de conclusão vazia | indicador mostra "sem dados" em vez de 0% |
