# Plano de implementação — Editor de templates

Como implementar o descrito em [`design.md`](design.md). A ordem prioriza
o **motor de layout** e o **PDF** antes do editor: assim o certificado
atual migra para o novo sistema cedo e sem mudança visível, e o editor é
construído sobre uma base já testada.

**Legenda:** ✅ feito · 🔜 próximo · ⬜ pendente · 🧪 verificação técnica

| Fase | Entrega | Depende de | Status |
|---|---|---|---|
| T0 | Estrutura de código compartilhado + verificações técnicas | — | ✅ ¹ |
| T1 | Migration de templates, fontes e assets | Banco fase 1 | ⬜ |
| T2 | Motor de layout (`template-engine`) | T0 | ⬜ |
| T3 | Desenhista PDF + template padrão = certificado atual | T2 | ⬜ |
| T4 | API de templates, versões, assets e fontes | T1, T3, Banco fase 2 | ⬜ |
| T5 | Editor: base (tela, seleção, camadas, páginas, histórico) | T2, T4 | ⬜ |
| T6 | Editor: texto, imagens, fundo, formas, seletor de cor | T5 | ⬜ |
| T7 | Editor: tabelas (com mesclar) | T6 | ⬜ |
| T8 | Editor: alinhamento, distribuição, grupos, atalhos | T5 | ⬜ |
| T9 | Publicação, versões, cursos, duplicar/compartilhar | T4, T6 | ⬜ |
| T10 | Integração com emissão (lote e retorno assinado) | T9, Banco fases 6–7 | ⬜ |

---

## T0 — Estrutura e verificações ✅ ¹

¹ Estrutura pronta no M2; três verificações (marcadas abaixo) ficam para
antes de T2 (fontkit) e de T5 (react-moveable/selecto, TipTap).

**Código compartilhado.** Hoje `backend/` (npm) e `frontend/` (pnpm) são
projetos separados. O motor precisa rodar nos dois.
- [x] Workspace pnpm na raiz com `backend/`, `frontend/` e
      `packages/template-engine/`; migrar o backend de npm para pnpm.
- [x] `template-engine` compila para ESM + CJS (o backend é CommonJS);
      o Next consome via `transpilePackages`.
- [x] Atualizar READMEs com os novos comandos.
- Feito: `pnpm-workspace.yaml` e `package.json` na raiz; pacotes em
  `packages/*` compilam com `tsc` duas vezes (`dist/esm` e `dist/cjs`,
  `scripts/mark-dual-package.mjs`). `page-planner` já é usado pelo backend
  (CJS) e pelo Next (ESM, `transpilePackages`); `template-engine` é só o
  esqueleto até a T2.

**Verificações técnicas (antes de escrever o editor):**
- [ ] 🧪 `fontkit` no navegador: medir texto com as mesmas fontes da API
      e confirmar larguras idênticas às da API.
- [ ] 🧪 `react-moveable` + `selecto` com React 19 / React Compiler.
- [ ] 🧪 TipTap com React 19: marcas + variável como nó inline.
- [x] 🧪 `pdf-lib`: rotação de texto/imagem/forma via matriz de
      transformação; fundo em PDF com `embedPdf`; transparência (`rotate` +
      `opacity` em texto, imagem e retângulo sobre `drawPage`: PDF válido no
      `qpdf --check`; conferência visual fica para a T3).
- [x] 🧪 `pdfjs-dist` no navegador para desenhar fundo em PDF no editor
      (v6, worker copiado para `public/`; já usado nas miniaturas do separador,
      inclusive com o PDF criptografado do Certisign).

Se alguma verificação falhar, registrar a alternativa no design antes de seguir.

## T1 — Migration ⬜

- [ ] Tabelas `templates`, `template_versions`, `template_assets`, `fonts`
      + colunas `courses.template_id`, `editions.template_id` (opcional),
      `certificates.template_version_id`, `certificates.page_count`
      (design §12).
- [ ] Variáveis do sistema novas: registro, edição e aluno (design §9.1).
- [ ] Trigger: `template_versions` imutável; `version_number` sequencial
      por template.
- [ ] Ajustar `certificates_in_signing_complete` para exigir
      `template_version_id` e `page_count`.
- [ ] Bucket privado `template-assets`.
- [ ] Seed das fontes fixas (`source = builtin`) + upload dos arquivos.
- [ ] Validar no PGlite como na migration inicial.

## T2 — Motor de layout ⬜

Pacote puro TS, sem DOM e sem pdf-lib.
- [ ] Esquema do documento em `zod` (design §7) + tipos exportados.
- [ ] Variáveis (design §9): resolução das do sistema e personalizadas
      (coluna do CSV com cabeçalho normalizado, valor fixo, composição),
      formatos, valor padrão, detecção de ciclo, lista de colunas
      exigidas pelo template. Testes para cada origem e para ciclos.
- [ ] `FontProvider` (interface): devolve métricas de uma família/variação.
- [ ] Texto: trechos com estilos, variáveis substituídas, quebra por
      palavra (palavra maior que a caixa quebra por caractere), alinhamento
      incluindo justificado, recuos, altura de linha, espaço após
      parágrafo, alinhamento vertical, sublinhado/tachado como linhas.
- [ ] Ajuste "reduzir até caber" (busca binária do tamanho) e modo "avisar"
      (devolve aviso por elemento).
- [ ] Formas: linha, elipse, polígono regular (vértices calculados).
- [ ] Imagem: preencher/caber/esticar (recorte por máscara).
- [ ] Tabela: larguras de coluna, alturas mínimas que crescem com o
      conteúdo, `rowSpan`/`colSpan`, padding, bordas, fundo.
- [ ] Grupos e rotação (matriz acumulada); caixa envolvente girada.
- [ ] Saída: **lista de desenho** por página (operações com coordenadas
      finais) + avisos.
- [ ] Testes: casos de quebra de linha, justificado, variáveis longas,
      reduzir até caber, mesclagem de células, rotação. Testes de
      "fotografia" da lista de desenho.

## T3 — PDF + template padrão ⬜

- [ ] Desenhista PDF (API): lista de desenho → `pdf-lib`; fontes e
      imagens embutidas **uma vez por documento**.
- [ ] `renderCertificates(versionDoc, alunos[])` → um único PDF (lote) ou
      um por aluno (prévia/ZIP).
- [ ] Converter o certificado atual no documento "Certificado padrão
      Multiverso" (fundo `template.pdf`, textos de `config.ts`; cidade,
      assinante e cargo como variáveis de valor fixo).
- [ ] **Teste de regressão visual:** gerar os 5 alunos do CSV de exemplo
      pelo gerador antigo e pelo novo, rasterizar (pdftoppm/pdf.js) e
      comparar pixel a pixel (tolerância pequena).
- [ ] Trocar `certificateGenerator` pelo motor; manter `config.ts` só
      como fonte da migração.
- [ ] Medir: tamanho do PDF de lote (antigo × novo) e tempo para 200 alunos.

## T4 — API ⬜

- [ ] `GET/POST /api/templates`, `GET/PATCH /api/templates/:id`
      (rascunho com `draft_revision`; conflito → 409).
- [ ] `POST /api/templates/:id/publish` (valida esquema, exige `{nome}`,
      testa nomes longos; cria versão; audit).
- [ ] `GET /api/templates/:id/versions`, `POST …/restore/:versionId`.
- [ ] `POST /api/templates/:id/duplicate` (opcional: `courseId`).
- [ ] `POST /api/templates/:id/archive`.
- [ ] `PUT /api/courses/:id/template` (audit).
- [ ] `POST /api/template-assets` (PNG/JPG/PDF; dedupe por `sha256`;
      extrai dimensões; para PDF guarda a 1ª página) e URL assinada.
- [ ] `GET/POST /api/fonts` (envio de família com variações; valida
      que o arquivo é fonte de verdade via fontkit).
- [ ] `POST /api/templates/preview` (documento + aluno → PDF).

## T5 — Editor: base ⬜

- [ ] Rota `/templates` (lista: nome, cursos que usam, última
      publicação, ações) e `/templates/[id]` (editor).
- [ ] Store do documento + histórico (desfazer/refazer, 50 passos) +
      salvamento automático (~2 s) com indicador "salvo / salvando / erro".
- [ ] Tela SVG: desenhista SVG da lista de desenho, zoom (caber, 100%,
      Ctrl+roda), rolagem, carregamento das fontes (FontFace).
- [ ] Seleção: clique, Shift+clique, seleção por área; mover,
      redimensionar, girar; guias magnéticas (página, centro, outros
      elementos); Alt desliga.
- [ ] Painel de páginas: adicionar, duplicar, reordenar, apagar, tamanho.
- [ ] Painel de camadas: árvore, ocultar, bloquear, renomear,
      duplicar, apagar, reordenar por arrasto, frente/trás.
- [ ] Painel de propriedades: posição, tamanho (mm), rotação, opacidade.

## T6 — Editor: elementos ⬜

- [ ] Texto: criar, editar no lugar (TipTap sobreposto), barra de
      formatação, menu de variáveis, propriedades de parágrafo, modo de
      estouro (reduzir/avisar, tamanho mínimo).
- [ ] Seletor de cor (matiz, área, opacidade, HEX, recentes, cores do
      template) usado em texto, preenchimento e borda.
- [ ] Imagem: enviar (ou escolher já enviada), ajuste, manter proporção.
- [ ] Fundo da página: imagem ou PDF, ajuste.
- [ ] Formas: linha, círculo/elipse, polígono (número de lados),
      preenchimento e borda (cor, espessura, estilo).
- [ ] Fontes: seletor com prévia; envio de nova família. Seed das 10
      fontes fixas (design §10).
- [ ] Painel de variáveis: criar/editar/apagar, origem, formato, padrão,
      inserir no texto pelo menu, renomear atualizando as etiquetas.

## T7 — Editor: tabelas ⬜

- [ ] Criar com N×M; selecionar célula(s) por clique/arrasto.
- [ ] Inserir/remover linha e coluna; redimensionar arrastando a divisa.
- [ ] Mesclar e desfazer mesclagem.
- [ ] Texto nas células (mesmo editor de texto); fundo, bordas e padding
      por célula; borda padrão da tabela.

## T8 — Alinhamento, grupos, atalhos ⬜

- [ ] Alinhar (6 botões) com a regra 1 item → página, 2+ → entre si.
- [ ] Distribuir horizontal/vertical (3+).
- [ ] Agrupar/desagrupar (preservando posição visual e rotação).
- [ ] Copiar/colar (inclusive entre templates), atalhos do design §15.

## T9 — Publicação e cursos ⬜

- [ ] Botão Publicar com resumo (avisos de estouro, cursos afetados).
- [ ] Histórico de versões e restaurar.
- [ ] Duplicar template (com escolha de curso).
- [ ] Na tela de cursos: escolher template, "editar template", aviso
      de compartilhamento.
- [ ] Prévia com um aluno real (busca por nome) ou dados de exemplo.

## T10 — Integração com emissão ⬜

- [ ] Importação: prévia usa o template do curso; curso sem template
      publicado bloqueia a linha; colunas exigidas pelas variáveis do
      template ausentes ou vazias (sem padrão) marcam a linha.
- [ ] Lote: congela `printed_variables` (valores finais de todas as
      variáveis usadas).
- [ ] Lote: grava `template_version_id` e `page_count`; PDF único com
      as N páginas de cada aluno.
- [ ] Retorno assinado: páginas finais do Certisign = total − soma de
      `page_count` (≥ 1, variável; 1ª contém "PROTOCOLO DE ASSINATURA");
      recorte por mapa; conferência de `{nome}` na 1ª página.
- [ ] Ferramenta avulsa "Separar PDF assinado" (sem banco): passa a
      pedir o template/número de páginas por aluno.

---

## Riscos

| Risco | Mitigação |
|---|---|
| Diferença de quebra de linha entre tela e PDF | motor único; testes de fotografia; regressão visual do template padrão |
| Edição de texto no lugar diverge enquanto digita | aceito no design (§5.1); ao sair da edição, volta ao desenho do motor |
| Bibliotecas do editor incompatíveis com React 19 | verificações em T0 antes de construir |
| PDF de lote grande com imagens pesadas | recursos embutidos uma vez; avisar imagem > 300 dpi desnecessária |
| Fonte enviada sem licença de uso | aviso no envio; responsabilidade de quem envia; registro no audit log |
| Escopo crescer para "Canva" | lista "Fora" do design §3 é o limite; novos pedidos entram como mudança de design |

## Estimativa relativa

T2 e T5–T7 concentram a maior parte do trabalho. T3 é a fase mais
importante para não quebrar a emissão atual.
