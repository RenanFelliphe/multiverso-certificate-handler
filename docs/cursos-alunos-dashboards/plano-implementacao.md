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
| C4 | Página do curso | C2 | ⬜ |
| C5 | Página do aluno + linha do tempo | C2 | ⬜ |
| C6 | Busca global | C4, C5 | ⬜ |
| C7 | Segunda via + mesclar alunos | C5 | ⬜ |
| C8 | Exportações e download em massa | C4 | ⬜ |
| C9 | Dashboards de cursos e alunos | C4, C5 | ⬜ |
| C10 | Tela inicial de pendências | C9 | ⬜ |
| C11 | Relatório da edição (PDF) | C4 | ⬜ |

¹ Cadastro de edições (e de alunos) pronto no M4; a importação no M5 (`backend/src/imports/`, tela `/importar`).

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

## C4 — Página do curso ⬜
- [ ] `GET /api/courses/:id` (atributos + indicadores) e
      `GET /api/courses/:id/editions` (com indicadores por edição e
      certificados paginados).
- [ ] Front: cabeçalho, edições recolhíveis, tabela por edição, ações.

## C5 — Página do aluno ⬜
- [ ] `GET /api/students/:id` (dados, apelidos, indicadores, certificados).
- [ ] `GET /api/students/:id/timeline` (audit_log + importações + lotes).
- [ ] Front: perfil, certificados com ações, linha do tempo, editar.

## C6 — Busca global ⬜
- [ ] `GET /api/search?q=` — alunos (nome + apelidos, trigram sobre
      `nameKey(q)`), cursos, edições, código exato/parcial; limite por tipo.
- [ ] Front: campo no topo, atalho `/` ou Ctrl+K, resultados agrupados.

## C7 — Segunda via e mesclagem ⬜
- [ ] `POST /api/certificates/:id/reissue` (motivo): transação cancela +
      cria novo com `replaces_certificate_id`, mesma edição e dados;
      assinado → owner.
- [ ] `POST /api/students/:id/merge` (**owner**): transação — conferir
      conflito de edição, mover certificados, criar apelidos (nome do
      removido + apelidos dele), registrar `student_merges`, apagar aluno
      removido, audit.
- [ ] Front: botão na página do aluno com busca do outro aluno e prévia
      do que vai acontecer.

## C8 — Exportações e download em massa ⬜
- [ ] Export genérico CSV/Excel a partir dos mesmos filtros das listas.
- [ ] ZIP por curso/edição (streaming dos PDFs do Storage, sem carregar
      tudo em memória), como trabalho em partes. Grava em `tool_runs`
      (histórico de 7 dias).
- [ ] Exportação de alunos sem telefone e nascimento (LGPD).

## C9 — Dashboards ⬜
- [ ] Indicadores por cidade/UF, faixa etária, gênero e escolaridade
      ("não informado" visível); ignorar itens excluídos.
- [ ] Consultas SQL por indicador (design §7), com filtros comuns;
      testes com dados de exemplo.
- [ ] API: `GET /api/dashboards/courses` e `/students`.
- [ ] Front: gráficos (seguir a skill de dataviz do projeto ao
      implementar), cartões, tabelas, exportação CSV por gráfico.
- [ ] Medir tempo com volume simulado (ex.: 20 mil certificados).

## C10b — Exclusão reversível ⬜
- [ ] API (**owner**): excluir/restaurar aluno, curso e edição; audit.
- [ ] Filtrar `deleted_at is null` em todas as listas, busca e importação.
- [ ] Tela Configurações › Itens excluídos.

## C10 — Pendências ⬜
- [ ] `GET /api/home` com os blocos do design §8; prazo de lote
      configurável por variável de ambiente.

## C11 — Relatório da edição ⬜
- [ ] Layout fixo com pdf-lib (fontes do sistema), capa + indicadores +
      tabela de alunos com quebra de página.

## Riscos

| Risco | Mitigação |
|---|---|
| Mesclagem errada (pessoas diferentes) | prévia antes de confirmar; só owner; registro completo em `student_merges` para correção manual |
| Dashboards lentos com o tempo | índices já criados; views materializadas se necessário |
| Edição esquecida aberta | aviso na tela de pendências |
| Inscritos não informados → taxa de conclusão vazia | indicador mostra "sem dados" em vez de 0% |
