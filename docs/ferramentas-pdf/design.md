# Design — Ferramentas de PDF (gerar, separar, agrupar)

| | |
|---|---|
| **Status** | F1–F3 implementadas (M2, 21/12/2026); F4–F7 implementadas (M10, 22/12/2026) |
| **Plano de implementação** | [`plano-implementacao.md`](plano-implementacao.md) |
| **Migration** | [`20261221130000_courses_editions_tools.sql`](../../prisma/migrations/20261221130000_courses_editions_tools.sql) (`tool_runs`, `tool_presets`, bucket `tool-outputs`) |
| **Relacionados** | [Banco](../banco-de-dados/design.md) · [Templates](../templates/design.md) · [Cursos, alunos e dashboards](../cursos-alunos-dashboards/design.md) |
| **Última atualização** | 21/12/2026 |

---

## 1. Contexto

Hoje existem três telas fixas: gerar (CSV → PDF), separar o PDF assinado
(regra fixa: 1 certificado por página + 2 páginas finais anexadas) e unir
PDFs. A separação só serve ao caso Certisign — e a regra das "2 páginas
finais" está errada: o bloco do Certisign (protocolo + QR) **tem tamanho
variável** (cresce com o número de assinaturas). O código atual
(`services.ts`, `separatePdf`) ainda assume 2 e será corrigido na F1.

## 2. Objetivo

Transformar essas telas em ferramentas no estilo iLovePDF:

1. **Gerador** — certificados **separados** (um PDF por aluno, em ZIP) ou
   **unificados** (um PDF só), a partir dos certificados do banco ou de um CSV.
2. **Separador** — divide **qualquer** PDF com controle total de páginas:
   escolher quais, excluir, anexar uma página a todos os arquivos, dividir
   em grupos.
3. **Agrupador** — junta PDFs (enviados ou do banco) na ordem escolhida.
4. **Histórico** — toda execução fica registrada; o arquivo gerado fica
   disponível por **7 dias** e depois é apagado.

## 3. Escopo

### Dentro
- Miniaturas das páginas e dos arquivos.
- Predefinições (ex.: "Retorno Certisign").
- Arquivos de entrada: upload (até 200 MB cada) ou certificados do banco.
- PDFs criptografados (como os do Certisign) são tratados automaticamente.

### Fora
Girar, recortar ou editar o conteúdo de páginas · comprimir · converter
formatos (Word/imagem → PDF) · OCR · assinar digitalmente · proteger com senha.

## 4. Gerador

| Origem | Como seleciona | Resultado |
|---|---|---|
| **Certificados do banco** | filtros: curso, edição, status, aluno; seleção por caixa | assinados: os PDFs finais do Storage. Pendentes: gerados na hora a partir do template (ver §4.1) |
| **CSV avulso** | upload (fluxo atual, sem gravar no banco) | gerado na hora |

**Saída** (escolha do usuário):
- **Separados** — ZIP, um PDF por certificado, organizado em pastas por
  curso (e edição, quando vier do banco).
- **Unificados** — um PDF, na ordem escolhida (alfabética por aluno,
  por curso/edição, ou manual).

### 4.1 Certificados sem assinatura
PDFs gerados de certificados `pending` (ou de CSV avulso) **não são
documentos oficiais**: recebem o sufixo `-sem-assinatura` no nome do
arquivo. O fluxo oficial (lote → Certisign → retorno) continua no
banco, separado das ferramentas.

## 5. Separador

### 5.1 Tela

```
┌─────────────────────────────────────────────────────────────────────────┐
│ arquivo.pdf · 5 páginas                       Predefinição: [Nenhuma ▾] │
├─────────────────────────────────────────────────────────┬───────────────┤
│  ┌───┐  ┌───┐  ┌───┐  ┌───┐  ┌───┐                     │ MODO          │
│  │ 1 │  │ 2 │  │ 3 │  │ 4 │  │ 5 │                     │ ● Uma página  │
│  └───┘  └───┘  └───┘  └───┘  └───┘                     │   por arquivo │
│  [Separar] [Separar] [Separar] [Anexar▾] [Separar]      │ ○ A cada N    │
│                                                         │ ○ Intervalos  │
│  Página 4 — anexada a todos                             │               │
│   ☐ também gerar arquivo só com ela                     │ SAÍDA         │
│   Posição: ○ antes  ● depois                            │ ● ZIP         │
│                                                         │ ○ PDF único   │
│                                                         │ NOMES         │
│                                                         │ [Reconhecer ▾]│
└─────────────────────────────────────────────────────────┴───────────────┘
           Prévia: 1+4 · 2+4 · 3+4 · 5+4        [ Separar ]
```

### 5.2 Papel de cada página
Cada página recebe um papel (clique na miniatura ou seleção em massa):

| Papel | Efeito |
|---|---|
| **Separar** (padrão) | entra na divisão normal |
| **Excluir** | não aparece em nenhum arquivo |
| **Anexar a todos** | é acrescentada a **todos** os arquivos gerados |

Para cada página **anexada**:
- ☐ **Também gerar arquivo só com ela** (desmarcado por padrão);
- **Posição:** antes ou depois do conteúdo de cada arquivo;
- Várias anexadas na mesma posição entram na ordem original das páginas.

Exemplo do pedido (5 páginas, a 4 anexada depois):

| Página 4: "também gerar arquivo só com ela" | Arquivos |
|---|---|
| desmarcado | `1+4`, `2+4`, `3+4`, `5+4` |
| marcado | `1+4`, `2+4`, `3+4`, `4`, `5+4` |

### 5.3 Modo de divisão
Aplica-se às páginas com papel **Separar**:

| Modo | Exemplo (páginas 1–6) |
|---|---|
| **Uma página por arquivo** | 1 · 2 · 3 · 4 · 5 · 6 |
| **A cada N páginas** (N=2) | 1-2 · 3-4 · 5-6 — para templates de 2 folhas |
| **Intervalos personalizados** (`1-2, 3, 4-6`) | 1-2 · 3 · 4-6 |

### 5.4 Saída
- **ZIP** com um PDF por grupo (padrão), ou
- **PDF único** com o resultado — é assim que se **remove uma página**:
  marcar a 4 como Excluir + saída PDF único → `1-2-3-5`.

A tela sempre mostra a **prévia do resultado** (lista de arquivos e suas
páginas) antes de executar.

### 5.5 Nome dos arquivos

| Opção | Resultado |
|---|---|
| **Reconhecer aluno e curso** (padrão) | `Nome do Aluno-Curso.pdf` — procura no texto da página os nomes de alunos e cursos cadastrados no banco; não reconhecido → usa o número da página e avisa |
| **Número das páginas** | `arquivo-p1.pdf`, `arquivo-p3-4.pdf` |
| **Padrão próprio** | ex.: `Turma Nov - {n}` (`{n}` = número do arquivo, `{paginas}` = páginas) |

Nomes repetidos recebem `-1`, `-2`… (regra atual).

### 5.6 Predefinições

| Predefinição | Configuração |
|---|---|
| **Retorno Certisign** | **bloco final do Certisign** = Anexar (depois, sem arquivo próprio); uma página por arquivo; ZIP; reconhecer aluno e curso |
| **Retorno Certisign — template de N folhas** | igual, com "a cada N páginas" |
| Salvas pelo usuário | qualquer configuração com nome; ficam para todos os usuários |

### 5.7 Regras e limites
- Páginas são referenciadas por **posição relativa** quando faz sentido
  ("últimas 2"), para que a predefinição funcione em PDFs de tamanhos diferentes.
- **Seleção por detecção — "bloco final do Certisign":** da primeira
  página cujo texto contém "PROTOCOLO DE ASSINATURA" até a última página
  (o QR não tem texto, por isso conta como parte do bloco). Se o texto
  não for encontrado, a tela avisa e pede para marcar as páginas finais
  manualmente. A prévia mostra quantas páginas foram detectadas.
- Pelo menos uma página com papel Separar.
- **Aviso fixo** ao separar um PDF assinado: "Separar um PDF assinado
  invalida a assinatura digital de cada arquivo; a validade fica pelo
  protocolo e pelo QR Code anexados."

## 6. Agrupador

- **Entradas:** arquivos enviados e/ou certificados do banco (mesmos
  filtros do gerador). Pode misturar.
- **Ordenar:** arrastar; ou ordenar por nome (A–Z / Z–A), por curso/
  edição, pela ordem de envio.
- **Miniatura** da primeira página de cada arquivo, nº de páginas e
  tamanho; remover item; duplicar item.
- **Saída:** um PDF; nome editável (padrão `certificados-unidos.pdf`).
- PDFs criptografados são normalizados antes (qpdf), para não sair
  página em branco.

## 7. Histórico

- Toda execução do gerador, separador e agrupador vira um registro em
  `tool_runs`: ferramenta, quem, quando, configuração, nome/tamanho/nº de
  páginas das entradas, resumo do resultado.
- O **arquivo gerado** vai para o bucket `tool-outputs` e fica disponível
  por **7 dias** (`expires_at`). Depois é apagado por uma rotina diária;
  o registro continua, marcado como "arquivo expirado".
- **Entradas não são guardadas** (só os metadados).
- Ações no histórico: baixar (se não expirou), **repetir com a mesma
  configuração** (abre a ferramenta configurada; o usuário envia o
  arquivo de novo), ver detalhes.
- Visível para admin e owner (todos os registros).

## 8. Arquitetura

```
Navegador                                   API
─────────                                   ───
pdf.js: miniaturas das páginas      ──►  POST /api/tools/split   (arquivo + configuração)
(o arquivo é lido localmente,            POST /api/tools/merge   (arquivos e/ou ids)
 sem esperar upload)                     POST /api/tools/generate
                                         1. qpdf (decrypt)
                                         2. monta os grupos de páginas (função pura, testada)
                                         3. pdf-lib copia as páginas
                                         4. ZIP/PDF → Storage tool-outputs
                                         5. tool_runs + URL assinada
```

- **Planejador de páginas** (`planSplit(totalPages, config) → [{ name,
  pages[] }]`): função pura, sem PDF, usada pela prévia no navegador **e**
  pela API — a prévia mostra exatamente o que será gerado.
- O PDF de origem é carregado **uma vez** e as páginas copiadas para cada
  saída (já é assim em `separatePdf`).
- Reconhecimento de nomes: texto por página (pdf-parse) comparado por
  `nameKey` com `students.name_key` + `student_aliases` e `courses.name_key`.

## 9. Permissões

Admin e owner usam todas as ferramentas, criam predefinições e veem o
histórico. Apagar predefinição de outro usuário: owner.

## 10. Decisões

| Decisão | Alternativa descartada | Motivo |
|---|---|---|
| Papel por página (separar/excluir/anexar) | campos de texto com listas de páginas | visual, sem erro de digitação; cobre todos os casos pedidos |
| "Remover página" = excluir + PDF único | ferramenta separada | menos telas, mesma lógica |
| Planejador de páginas compartilhado | prévia calculada só na API | prévia instantânea e idêntica ao resultado |
| Arquivos por 7 dias; entradas não guardadas | guardar tudo para sempre | LGPD (dados pessoais sem finalidade), custo, confusão com certificados oficiais |
| Ferramentas separadas do fluxo oficial | separar o retorno Certisign pela ferramenta e gravar no banco | o fluxo oficial confere o mapa do lote; a ferramenta é genérica |
