# Plano de implementação — Ferramentas de PDF

Como implementar o descrito em [`design.md`](design.md).

**Legenda:** ✅ feito · 🔜 próximo · ⬜ pendente

| Fase | Entrega | Depende de | Status |
|---|---|---|---|
| F0 | Base já existente (gerar, separar Certisign, unir — sem banco) | — | ✅ |
| F1 | Planejador de páginas + testes | — | ✅ |
| F2 | Separador novo (API + tela), sem banco | F1 | ✅ |
| F3 | Agrupador novo (miniaturas, ordenação), sem banco | — | ✅ |
| F4 | Histórico (`tool_runs`, Storage 7 dias, limpeza) | Banco fases 1–2 | ✅ (M10) |
| F5 | Predefinições salvas | F4 | ✅ (M10) |
| F6 | Gerador e agrupador com certificados do banco | Banco fase 8, Templates T3 | ✅ (M10) |
| F7 | Reconhecimento de nomes pelo banco | Banco fase 5 | ✅ (M10) |

F1–F3 não dependem do banco e podem ser feitas já.

---

## F0 — Base ✅
- [x] `POST /api/certificates/generate` (ZIP ou PDF único), `POST
      /api/certificates/separate` (regra Certisign fixa), `POST /api/pdfs/merge`.
- [x] Decrypt com qpdf, cópia de páginas com pdf-lib carregando a origem uma vez.

## F1 — Planejador de páginas ✅
Pacote `packages/page-planner` (`@certificados/page-planner`), no mesmo
workspace do `template-engine` (ver Templates T0). `pnpm --filter
@certificados/page-planner test` roda os testes.
- [x] Tipos da configuração: papel por página (`split` | `exclude` |
      `attach`), por anexada `{ ownFile, position }`, modo (`single` |
      `everyN` | `ranges`), saída (`zip` | `single`), nomes.
- [x] Referência relativa de página (`last-1`, `last`) para predefinições.
- [x] Seleção detectada `certisign-tail` (resolvida antes do `planSplit`
      a partir do texto das páginas) e correção do `separatePdf` atual,
      que ainda assumia 2 páginas finais (a API passou a usar `splitPdf`;
      o comando `separate --signed` usa `detectCertisignTail`).
- [x] `planSplit(totalPages, config)` → lista de saídas `{ pages[], label }`
      + erros de validação (intervalo fora do PDF, intervalos sobrepostos,
      nenhuma página para separar).
- [x] Testes: exemplo do design (com e sem arquivo próprio), antes/depois,
      várias anexadas, a cada N com sobra (7 páginas, N=2), intervalos,
      remover página (PDF único), predefinição Certisign com 22 páginas
      (deve gerar 20 arquivos, como o PDF real testado).
- [x] Também no pacote: nomes (`nameFiles`, `dedupeNames`), predefinições
      embutidas, validação do JSON (`parseSplitConfig`) e o reconhecimento
      pelo texto do template (`templateRecognizer`), usado pela prévia e pela API.

## F2 — Separador ✅
- [x] `POST /api/tools/split` (multipart `file` + `config` JSON): decrypt,
      `planSplit`, cópia, nomes, ZIP ou PDF.
- [x] Nomes: "reconhecer" (por enquanto pelo regex do template atual,
      como hoje; F7 troca pelo banco), "número das páginas", "padrão próprio".
- [x] Tela: miniaturas com `pdfjs-dist` (arquivo lido no navegador),
      papel por página (clique, seleção por arrasto, "selecionar todas"),
      painel de anexadas (checkbox + antes/depois), modo, saída, nomes,
      **prévia da lista de arquivos**, aviso de assinatura.
- [x] Predefinição embutida "Retorno Certisign", com a seleção
      **"bloco final do Certisign"** detectada pelo texto "PROTOCOLO DE
      ASSINATURA" até o fim (tamanho variável); sem o texto → marcação
      manual. Testado (planejador) com 1, 2 e 3 páginas de protocolo. A tela
      sugere a predefinição quando encontra o protocolo no PDF.
- [x] Substituir a aba atual "Separar PDF assinado" (rota antiga
      `/api/certificates/separate` removida).
- [x] Teste ponta a ponta com o PDF assinado real (22 páginas → 20 arquivos,
      bloco detectado nas páginas 21–22), pela API e pela tela.

## F3 — Agrupador ✅
- [x] Tela: miniatura da 1ª página, nº de páginas, tamanho; arrastar
      para ordenar; ordenar por nome/ordem de envio; remover/duplicar;
      nome do arquivo de saída.
- [x] API: `POST /api/tools/merge` aceita a ordem explícita (`order` =
      índices dos arquivos enviados; repetidos = duplicados, cada arquivo
      sobe uma vez); mantém o decrypt de cada entrada. Rota antiga
      `/api/pdfs/merge` removida.

## F4 — Histórico ✅
- [x] Todo trabalho concluído ou que falhou grava `tool_runs` (gancho
      `history` de cada handler + `RunRecorder` no motor; único por
      `job_id`). A saída fica onde o trabalho a montou
      (`tool-outputs/jobs/{id}/…`), com `expires_at` = 7 dias; o download
      é por URL assinada (`GET /api/tool-runs/:id/download`; 410 se expirou).
      Os arquivos enviados não são guardados — só nome, tamanho e páginas.
- [x] Rotina diária na API (`cleanupToolRuns`, junto da limpeza dos
      trabalhos, também ao subir): remove o arquivo e marca `deleted_at`;
      idempotente; erros com `ALERTA` no log.
- [x] Tela `/ferramentas/historico` (menu Ferramentas › Histórico):
      filtros na URL, baixar, repetir (gerador do banco: mesmos
      certificados; separador: mesma configuração após reenviar o PDF;
      agrupador: certificados do banco de volta + lista dos arquivos a
      reenviar; ZIP de assinados: volta à edição), detalhes, "expirado".
      Migration `20261227120000_tool_history.sql` (**👤 aplicar no Supabase**).
- [x] Remover o armazenamento temporário em memória atual
      (`downloads` Map em `server.ts`) — feito no M3: as três ferramentas
      rodam como trabalhos em partes (`processing_jobs`), com entradas,
      partes e resultado em `tool-outputs/jobs/{id}/` e limpeza após 7 dias.
      Falta aqui ligar cada trabalho concluído a um `tool_runs`.

## F5 — Predefinições ✅
- [x] Tabela `tool_presets` já na migration `20261221130000`.
- [x] "Salvar como predefinição" no separador: páginas marcadas fixas ou
      contadas do fim (`last-N`), e o bloco Certisign salvo como detecção
      (`rulesForPreset` no page-planner); lista "Salvas" no seletor;
      atualizar/apagar: owner qualquer uma, admin só as suas
      (`/api/tool-presets`, audit `tool_preset.*`).

## F6 — Com certificados do banco ✅
- [x] Gerador ("Gerar PDFs", aba "Certificados do banco"): por filtros
      (curso, edição, status, aluno) ou caixas de seleção, até 2000;
      assinados vêm do Storage; em lote saem da versão congelada; pendentes
      são desenhados com o template atual da edição e recebem
      `-sem-assinatura` (também no CSV avulso). Cancelados nunca entram.
      Atalho "Gerar PDFs destes certificados" na lista de certificados.
- [x] ZIP em pastas `Curso/Edição/`.
- [x] Agrupador: "+ Certificados do banco" mistura certificados e arquivos
      enviados; ordenar por curso/edição.

## F7 — Reconhecimento pelo banco ✅
- [x] Busca, no texto de cada página, `nameKey` de alunos (incluindo
      apelidos de mesclagem) e cursos; escolhe a melhor combinação;
      empate/ausência → nome por número de página + aviso
      (`tools/recognizer.ts`; o banco tem prioridade, o reconhecimento pelo
      modelo do certificado fica como reserva; a prévia usa
      `POST /api/tools/recognize`, a mesma busca do corte).

## Riscos

| Risco | Mitigação |
|---|---|
| Miniaturas lentas em PDFs grandes | renderizar só as visíveis (lazy) e em baixa resolução |
| PDF criptografado não abre no pdf.js | pdf.js abre PDFs com senha de usuário vazia (caso Certisign); se falhar, gerar miniaturas na API |
| Rotina de limpeza falhar e arquivos ficarem além de 7 dias | rotina idempotente, roda diariamente e ao subir a API; alerta no log |
| Nome reconhecido errado | prévia mostra os nomes antes de gerar; não reconhecido nunca vira nome inventado |
