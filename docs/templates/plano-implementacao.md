# Plano de implementação — Editor de templates

Como implementar o descrito em [`design.md`](design.md). A ordem prioriza
o **motor de layout** e o **PDF** antes do editor: assim o certificado
atual migra para o novo sistema cedo e sem mudança visível, e o editor é
construído sobre uma base já testada.

**Legenda:** ✅ feito · 🔜 próximo · ⬜ pendente · 🧪 verificação técnica

| Fase | Entrega | Depende de | Status |
|---|---|---|---|
| T0 | Estrutura de código compartilhado + verificações técnicas | — | ✅ ¹ |
| T1 | Migration de templates, fontes e assets | Banco fase 1 | ✅ ² |
| T2 | Motor de layout (`template-engine`) | T0 | ✅ ³ |
| T3 | Desenhista PDF + template padrão = certificado atual | T2 | ✅ ⁴ |
| T4 | API de templates, versões, assets e fontes | T1, T3, Banco fase 2 | ✅ ⁵ |
| T5 | Editor: base (tela, seleção, camadas, páginas, histórico) | T2, T4 | ✅ ⁷ |
| T6 | Editor: texto, imagens, fundo, formas, seletor de cor | T5 | ✅ ⁷ |
| T7 | Editor: tabelas (com mesclar) | T6 | ✅ ⁷ |
| T8 | Editor: alinhamento, distribuição, grupos, atalhos | T5 | ✅ ⁷ |
| T9 | Publicação, versões, cursos, duplicar/compartilhar | T4, T6 | ✅ ⁷ |
| T10 | Integração com emissão (lote e retorno assinado) | T9, Banco fases 6–7 | ✅ ⁶ |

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
- [x] 🧪 `fontkit` no navegador: medir texto com as mesmas fontes da API
      e confirmar larguras idênticas às da API. (22/12/2026: o bundle
      `fontkit.umd` no Chrome headless e o `@pdf-lib/fontkit` da API deram as
      mesmas larguras em Montserrat regular/negrito, com acentos, ligaduras e
      pontuação.)
- [x] 🧪 `react-moveable` + `selecto` com React 19 / React Compiler.
      (22/12/2026: não usados. Seleção, alças e guias foram feitas no
      próprio SVG — ver design §5.2.)
- [x] 🧪 TipTap com React 19: marcas + variável como nó inline.
      (22/12/2026: TipTap 3.35 funciona com React 19 e o React Compiler.)
- [x] 🧪 `pdf-lib`: rotação de texto/imagem/forma via matriz de
      transformação; fundo em PDF com `embedPdf`; transparência (`rotate` +
      `opacity` em texto, imagem e retângulo sobre `drawPage`: PDF válido no
      `qpdf --check`; conferência visual fica para a T3).
- [x] 🧪 `pdfjs-dist` no navegador para desenhar fundo em PDF no editor
      (v6, worker copiado para `public/`; já usado nas miniaturas do separador,
      inclusive com o PDF criptografado do Certisign).

Se alguma verificação falhar, registrar a alternativa no design antes de seguir.

## T1 — Migration ✅ ²

- [x] Tabelas `templates`, `template_versions`, `template_assets`, `fonts`
      + colunas `courses.template_id`, `editions.template_id` (opcional),
      `certificates.template_version_id`, `certificates.page_count`
      (design §12).
- [x] Variáveis do sistema novas: registro, edição e aluno (design §9.1).
- [x] Trigger: `template_versions` imutável; `version_number` sequencial
      por template.
- [x] Ajustar `certificates_in_signing_complete` para exigir
      `template_version_id` e `page_count`.
- [x] Bucket privado `template-assets`.
- [x] Seed das fontes fixas (`source = builtin`) + upload dos arquivos:
      na T1 só a Montserrat regular/negrito; as 10 famílias completas
      entraram na T6 (migration `20261226120000_builtin_fonts.sql`).
- [x] Validar no PGlite como na migration inicial.

² T1 (22/12/2026): `prisma/migrations/20261223120000_templates.sql`
(**👤 aplicar no Supabase**). Além do plano: `certificates_signed_complete`
também exige versão e páginas; versões não aceitam `delete`; a versão atual
precisa ser do próprio template; o lote cancelado limpa versão e páginas
junto com `printed_*`; a view `certificates_overview` foi recriada (tinha
`c.*` expandido). As variáveis do sistema novas estão no código
(`SYSTEM_VARIABLES` no motor, valores em `backend/src/templates/systemValues.ts`).

## T2 — Motor de layout ✅ ³

Pacote puro TS, sem DOM e sem pdf-lib.
- [x] Esquema do documento em `zod` (design §7) + tipos exportados.
- [x] Variáveis (design §9): resolução das do sistema e personalizadas
      (coluna do CSV com cabeçalho normalizado, valor fixo, composição),
      formatos, valor padrão, detecção de ciclo, lista de colunas
      exigidas pelo template. Testes para cada origem e para ciclos.
- [x] `FontProvider` (interface): devolve métricas de uma família/variação.
- [x] Texto: trechos com estilos, variáveis substituídas, quebra por
      palavra (palavra maior que a caixa quebra por caractere), alinhamento
      incluindo justificado, recuos, altura de linha, espaço após
      parágrafo, alinhamento vertical, sublinhado/tachado como linhas.
- [x] Ajuste "reduzir até caber" (busca binária do tamanho) e modo "avisar"
      (devolve aviso por elemento).
- [x] Formas: linha, elipse, polígono regular (vértices calculados).
- [x] Imagem: preencher/caber/esticar (recorte por máscara).
- [x] Tabela: larguras de coluna, alturas mínimas que crescem com o
      conteúdo, `rowSpan`/`colSpan`, padding, bordas, fundo.
- [x] Grupos e rotação (matriz acumulada); caixa envolvente girada.
- [x] Saída: **lista de desenho** por página (operações com coordenadas
      finais) + avisos.
- [x] Testes: casos de quebra de linha, justificado, variáveis longas,
      reduzir até caber, mesclagem de células, rotação. Testes de
      "fotografia" da lista de desenho.

³ T2 (21/12/2026): `packages/template-engine` (zod 4). Decisões: a
linha tem altura = maior fonte × `lineHeight`, com a linha de base
centralizada como no CSS (meia entrelinha acima); o espaço entre palavras é
medido na fonte do próprio trecho; "reduzir até caber" também tenta evitar
palavra quebrada por caractere; variável usada só dentro de uma composição
só vira problema se a composição não tiver padrão. Regras de nome
(`nameNormalizer`) passaram para o motor (`names.ts`), por causa do formato
"Nome Próprio"; a API reexporta. 44 testes, com duas fotografias da lista de
desenho (`src/__snapshots__`, `UPDATE_SNAPSHOTS=1` para regravar).

## T3 — PDF + template padrão ✅ ⁴

- [x] Desenhista PDF (API): lista de desenho → `pdf-lib`; fontes e
      imagens embutidas **uma vez por documento**.
- [x] `renderCertificates(versionDoc, alunos[])` → um único PDF (lote) ou
      um por aluno (prévia/ZIP).
- [x] Converter o certificado atual no documento "Certificado padrão
      Multiverso" (fundo `template.pdf`, textos de `config.ts`; cidade,
      assinante e cargo como variáveis de valor fixo).
- [x] **Teste de regressão visual:** gerar os 5 alunos do CSV de exemplo
      pelo gerador antigo e pelo novo, rasterizar (pdftoppm/pdf.js) e
      comparar pixel a pixel (tolerância pequena).
- [x] Trocar `certificateGenerator` pelo motor; manter `config.ts` só
      como fonte da migração.
- [x] Medir: tamanho do PDF de lote (antigo × novo) e tempo para 200 alunos.

⁴ T3 (22/12/2026): `backend/src/templates/` (`pdfPainter.ts`,
`render.ts`, `defaultTemplate.ts`, `resources.ts`). O `pdf-lib` embute a
página de um PDF supondo que a mediabox começa em (0, 0); o `template.pdf`
começa em y = 8,58 e o fundo subia — o desenhista passa a caixa real.
**Regressão visual** (`regression.test.ts`): os 5 alunos do CSV de exemplo,
rasterizados a 108 dpi, diferem em ≤ 0,03% dos pixels com tolerância de
2 px (resíduo: página A4 842 × 595 contra 842,25 × 595,5 do `template.pdf`,
e o espaço entre palavras em negrito agora é o do negrito, ~0,3 pt mais
largo). Nome/curso longo demais continua virando problema nos mesmos casos.
**Medição (200 alunos, um PDF):** antes 81,6 MB em 42 s (200 PDFs unidos);
agora 0,65 MB em 2,2 s. `generateJob` desenha cada parte num PDF só. O
gerador antigo ficou em `backend/src/legacy/` só para o teste.

## T4 — API ✅ ⁵

- [x] `GET/POST /api/templates`, `GET/PATCH /api/templates/:id`
      (rascunho com `draft_revision`; conflito → 409).
- [x] `POST /api/templates/:id/publish` (valida esquema, exige `{nome}`,
      testa nomes longos; cria versão; audit).
- [x] `GET /api/templates/:id/versions`, `POST …/restore/:versionId`.
- [x] `POST /api/templates/:id/duplicate` (opcional: `courseId`).
- [x] `POST /api/templates/:id/archive`.
- [x] `PUT /api/courses/:id/template` (audit).
- [x] `POST /api/template-assets` (PNG/JPG/PDF; dedupe por `sha256`;
      extrai dimensões; para PDF guarda a 1ª página) e URL assinada.
- [x] `GET/POST /api/fonts` (envio de família com variações; valida
      que o arquivo é fonte de verdade via fontkit).
- [x] `POST /api/templates/preview` (documento + aluno → PDF).

⁵ T4 (22/12/2026): `backend/src/templates/routes.ts` (rotas no README do
backend). Além do plano: `POST /api/templates/:id/check` (verificações sem
publicar, para o resumo da T9), `GET /api/templates/:id/versions/:id`,
`/unarchive`, `PUT /api/editions/:id/template`, `GET /api/template-assets`,
`PATCH /api/fonts/:id` (desativar) e `GET /api/fonts/:id/files` (links para
o `FontFace`). A prévia não bloqueia: os problemas vêm no cabeçalho
`X-Certificate-Problems`. Antes do lote não há número de registro: a prévia
imprime `0000/AAAA`. `GET /api/courses/:id` traz `template`. **Carga**
`pnpm --filter backend seed:templates` (**👤 rodar no Supabase** depois da
migration): fontes fixas e fundo no bucket, template padrão publicado e
vinculado aos cursos sem template. Curso criado depois fica sem template
até a tela da T9 (ou `PUT /api/courses/:id/template`, ou rodar a carga de
novo). 17 testes da API.

## T5 — Editor: base ✅ ⁷

- [x] Rota `/templates` (lista: nome, cursos que usam, última
      publicação, ações) e `/templates/[id]` (editor).
- [x] Store do documento + histórico (desfazer/refazer, 50 passos) +
      salvamento automático (~2 s) com indicador "salvo / salvando / erro".
- [x] Tela SVG: desenhista SVG da lista de desenho, zoom (caber, 100%,
      Ctrl+roda), rolagem, carregamento das fontes (FontFace).
- [x] Seleção: clique, Shift+clique, seleção por área; mover,
      redimensionar, girar; guias magnéticas (página, centro, outros
      elementos); Alt desliga.
- [x] Painel de páginas: adicionar, duplicar, reordenar, apagar, tamanho.
- [x] Painel de camadas: árvore, ocultar, bloquear, renomear,
      duplicar, apagar, reordenar por arrasto, frente/trás.
- [x] Painel de propriedades: posição, tamanho (mm), rotação, opacidade.

## T6 — Editor: elementos ✅ ⁷

- [x] Texto: criar, editar no lugar (TipTap sobreposto), barra de
      formatação, menu de variáveis, propriedades de parágrafo, modo de
      estouro (reduzir/avisar, tamanho mínimo).
- [x] Seletor de cor (matiz, área, opacidade, HEX, recentes, cores do
      template) usado em texto, preenchimento e borda.
- [x] Imagem: enviar (ou escolher já enviada), ajuste, manter proporção.
- [x] Fundo da página: imagem ou PDF, ajuste.
- [x] Formas: linha, círculo/elipse, polígono (número de lados),
      preenchimento e borda (cor, espessura, estilo).
- [x] Fontes: seletor com prévia; envio de nova família. Seed das 10
      fontes fixas (design §10).
- [x] Painel de variáveis: criar/editar/apagar, origem, formato, padrão,
      inserir no texto pelo menu, renomear atualizando as etiquetas.

## T7 — Editor: tabelas ✅ ⁷

- [x] Criar com N×M; selecionar célula(s) por clique/arrasto.
- [x] Inserir/remover linha e coluna; redimensionar arrastando a divisa.
- [x] Mesclar e desfazer mesclagem.
- [x] Texto nas células (mesmo editor de texto); fundo, bordas e padding
      por célula; borda padrão da tabela.

## T8 — Alinhamento, grupos, atalhos ✅ ⁷

- [x] Alinhar (6 botões) com a regra 1 item → página, 2+ → entre si.
- [x] Distribuir horizontal/vertical (3+).
- [x] Agrupar/desagrupar (preservando posição visual e rotação).
- [x] Copiar/colar (inclusive entre templates), atalhos do design §15.

## T9 — Publicação e cursos ✅ ⁷

- [x] Botão Publicar com resumo (avisos de estouro, cursos afetados).
- [x] Histórico de versões e restaurar.
- [x] Duplicar template (com escolha de curso).
- [x] Na tela de cursos: escolher template, "editar template", aviso
      de compartilhamento.
- [x] Prévia com um aluno real (busca por nome) ou dados de exemplo.

⁷ T5–T9 (22/12/2026), marco M9. Telas `/templates` (em uso / arquivados,
novo, duplicar, arquivar com aviso dos cursos) e `/templates/[id]` (só
desktop). Código em `frontend/src/components/template-editor/` e
`frontend/src/lib/templates.ts`. As operações de edição (mover, redimensionar
com rotação, agrupar/desagrupar, alinhar, distribuir, ordem, duplicar,
tabelas, renomear variável) ficam no motor, em
`packages/template-engine/src/editing.ts`, com 17 testes. Diferenças do
plano: seleção, alças e guias próprias em SVG (sem `react-moveable`/`selecto`);
o texto na tela é desenhado com os contornos dos glifos do `fontkit` (as
mesmas medidas do PDF), e o TipTap só aparece ao editar. Fundo em PDF é
rasterizado com `pdfjs` só para a tela. Conflito de rascunho (`409`)
pergunta se recarrega ou sobrescreve. Fontes fixas: as 10 do design §10
(arquivos estáticos em `backend/design/fonts/`, migration
`20261226120000_builtin_fonts.sql`, **👤 aplicar no Supabase e rodar
`pnpm --filter backend seed:templates` de novo**). API nova para o editor:
`GET /api/template-assets/:id`, `…/:id/file` e `GET /api/fonts/:id/files/:variant`
(arquivos pela API, com o token). A tela do curso (`CourseTemplate`) ganhou
"Editar template", "Duplicar para este curso" e o aviso de compartilhamento.

## T10 — Integração com emissão ✅ ⁶

- [x] Importação: prévia usa o template do curso; curso sem template
      publicado bloqueia a linha; colunas exigidas pelas variáveis do
      template ausentes ou vazias (sem padrão) marcam a linha.
- [x] Lote: congela `printed_variables` (valores finais de todas as
      variáveis usadas).
- [x] Lote: grava `template_version_id` e `page_count`; PDF único com
      as N páginas de cada aluno.
- [x] Retorno assinado: páginas finais do Certisign = total − soma de
      `page_count` (≥ 1, variável; 1ª contém "PROTOCOLO DE ASSINATURA");
      recorte por mapa; conferência de `{nome}` na 1ª página.
- [x] Ferramenta avulsa "Separar PDF assinado" (sem banco): passa a
      pedir o template/número de páginas por aluno.

⁶ T10 (22/12/2026), junto com o M7 e antes da T9: a análise da importação
mostra o template e as colunas usadas por curso e desenha cada linha que
recebe (texto que não cabe ou variável sem valor → Revisar). O lote grava
`printed_variables`, `template_version_id` e `page_count` e desenha
pela versão congelada. Na ferramenta avulsa, o modelo "Retorno Certisign"
pergunta as páginas por aluno (substitui o "N páginas"). Seletor de
template simples na página do curso; a tela completa continua na T9.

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
