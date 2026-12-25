# Design — Editor de templates de certificado

| | |
|---|---|
| **Status** | Motor, PDF, API, template padrão (M6, T1–T4) e editor (M9, T5–T9) prontos |
| **Plano de implementação** | [`plano-implementacao.md`](plano-implementacao.md) |
| **Depende de** | [Banco de dados](../banco-de-dados/design.md) (§14 lá descreve o impacto) |
| **Última atualização** | 22/12/2026 |

---

## 1. Contexto

Hoje o certificado é **fixo no código**: um PDF de fundo
(`backend/design/template/template.pdf`) e textos com posição, fonte e
tamanho definidos em `backend/src/config.ts`. Qualquer mudança visual,
ou um curso com certificado diferente, exige programador.

## 2. Objetivo

Permitir criar e editar templates **dentro da plataforma**, de forma
simples e rápida — **não é um Canva**. O editor cobre o que um
certificado precisa: fundo, imagens, textos com variáveis, formas
simples e tabelas, em uma ou mais páginas.

Princípio que guia todas as decisões: **o que aparece no editor é
exatamente o que sai no PDF.**

## 3. Escopo

### Dentro
- Página: A4 retrato ou paisagem (§6.1); várias páginas por template.
- Elementos: **fundo da página**, **imagem**, **texto**, **linha**,
  **círculo/elipse**, **polígono regular** (3 a 20 lados), **tabela**
  (com mesclar células), **grupo**.
- Texto: fonte, tamanho, cor, negrito, itálico, sublinhado, tachado,
  alinhamento (esquerda/centro/direita/justificado), recuo (primeira
  linha e esquerdo), espaçamento entre linhas e entre parágrafos,
  formatação **por trecho** (ex.: só o nome em negrito) e **variáveis**
  — do sistema ou criadas livremente no template (§9).
- Imagens e formas: mover, redimensionar (com ou sem manter proporção),
  girar; formas com preenchimento e/ou borda.
- Painel de camadas: ocultar, bloquear, duplicar, renomear, apagar,
  adicionar, agrupar/desagrupar, reordenar.
- Alinhamento e distribuição (regra em §8).
- Seletor de cor com transparência.
- Desfazer/refazer, zoom, guias magnéticas, atalhos de teclado,
  mover com as setas.
- Rascunho com salvamento automático + **publicar** (gera versão).
- Prévia com dados de um aluno real.
- Template vinculado a curso; **compartilhar** entre cursos ou
  **duplicar** para outro curso.
- Fontes: lista fixa + envio de novas famílias.

### Fora (não faremos)
Edição colaborativa em tempo real · gradientes, sombras, filtros ·
recorte de imagem · importação de SVG · texto em curva · gráficos ·
comentários · comparação visual entre versões · tabela que cresce
sozinha com dados · tamanhos de página diferentes dentro do mesmo
template.

## 4. Conceitos

| Termo | Significado |
|---|---|
| **Template** | O modelo editável (nome, descrição, rascunho). |
| **Rascunho** | Estado atual em edição; salvo automaticamente; **não** é usado para emitir. |
| **Versão** | Foto imutável do template criada ao **publicar**. É o que gera certificados. |
| **Documento** | O JSON que descreve páginas e elementos (§7). |
| **Variável** | Campo preenchido por aluno: `{nome}`, `{curso}`… (§9). |

## 5. Arquitetura

### 5.1 Um motor de layout, dois desenhistas

```
                 ┌───────────────────────────────┐
 documento JSON ─►      template-engine (TS)     │── lista de desenho
 + dados do aluno│ quebra de linha, posições,    │   (texto já posicionado,
 + fontes        │ tabelas, grupos, rotação      │    imagens, formas)
                 └───────────────────────────────┘
                         │                 │
                   desenhista SVG     desenhista PDF
                   (editor, browser)  (API, pdf-lib)
```

- O **motor** (`template-engine`) é código TypeScript puro, usado pelo
  front e pela API. Ele mede o texto com as **mesmas fontes** (via
  `fontkit`) e decide onde cada palavra fica.
- O editor só **desenha** o resultado (SVG). O PDF desenha **o mesmo
  resultado**. Assim a quebra de linha nunca diverge entre tela e PDF.
- Exceção consciente: **enquanto** um texto está sendo digitado, ele é
  mostrado por um editor de texto do navegador (pode haver pequena
  diferença de quebra); ao sair da edição, volta ao desenho do motor.

### 5.2 Peças do editor (front)
- **Tela:** SVG com zoom e rolagem.
- **Seleção e transformação:** alças próprias desenhadas no SVG (mover,
  redimensionar, girar, guias magnéticas, seleção por área); a matemática
  fica no motor (`editing.ts`), testada junto com o layout.
- **Texto na tela:** contornos dos glifos pelo `fontkit` a partir da lista
  de desenho, idêntico ao PDF; fundo em PDF rasterizado com `pdfjs`.
- **Edição de texto:** TipTap (sobreposto à caixa de texto), com marcas
  de negrito/itálico/sublinhado/tachado e variáveis como blocos.
- **Estado:** store única do documento com histórico (desfazer/refazer,
  50 passos) e salvamento automático com atraso de ~2 s.

### 5.3 PDF de lote
O PDF único de assinatura passa a ser gerado **num só documento**,
embutindo cada imagem e fonte **uma vez** e desenhando todas as páginas.
Hoje cada aluno é um PDF separado depois unido, o que repete o fundo
N vezes e infla o arquivo.

## 6. Página

### 6.1 Tamanho

| Opção | Pontos (largura × altura) |
|---|---|
| A4 paisagem (padrão) | 842 × 595 |
| A4 retrato | 595 × 842 |

- Todas as páginas de um template têm a mesma orientação.
- Trocar a orientação depois mantém as posições dos elementos (o editor
  avisa se algo ficar fora da página).
- Unidade interna: **pontos** (1 pt = 1/72 pol). A interface mostra mm.

### 6.2 Fundo da página
Cada página pode ter um fundo: **imagem (PNG, JPG, WEBP, AVIF ou SVG)** ou **PDF** (a
primeira página do PDF enviado). Fundo em PDF mantém a qualidade
vetorial — é como o certificado atual funciona. Ajuste: preencher,
caber ou esticar. O fundo não é selecionável na tela (evita arrastar
por engano); é configurado no painel da página.

Recomendação exibida no envio: imagem com pelo menos 300 dpi
(A4 = 3508 × 2480 px).

### 6.3 Área da assinatura digital
O Portal de Assinaturas Energisa carimba o mesmo texto, sempre no mesmo
lugar, em toda página assinada: duas linhas de 8 pt **na base** e as
mesmas duas linhas **giradas na borda direita**. O editor desenha essa
área na página (hachurado = onde o texto cai; tracejado = margem segura
de 3 mm) e **avisa**, sem impedir, quando um item fica nela:

- vermelho: o item está sobre o texto do carimbo e deve ficar coberto;
- âmbar: o item está só na margem (perto demais).

Os avisos entram na lista de avisos da página e podem ser ignorados por
elemento (§15.1): um ignorado não aparece mais nem destaca a área. Itens que cobrem metade
da página ou mais (fundos) não geram aviso; um grupo conta como um item.
**Exibir › Área da assinatura digital** (guardado no navegador): ligada,
a área aparece sempre; desligada, só a parte (base ou direita) em que
algum item encosta aparece, e só enquanto ele encosta. Os avisos valem
nos dois casos.

Medidas (pt, tiradas de um certificado assinado, A4 paisagem, a partir
dos cantos de baixo, como o PDF conta):

| Carimbo | Ao longo da página | Espessura |
|---|---|---|
| Base | x 58 → 536 | 24,5 → 43,5 acima da borda de baixo |
| Direita | y 55,5 → 533,5 acima da borda de baixo | 31,5 → 50,5 da borda direita |

A4 retrato ainda não foi medido: supõem-se as mesmas distâncias aos
cantos de baixo. Com vários assinantes a primeira linha pode ficar
mais longa que os 477 pt medidos.

## 7. Documento (JSON)

```jsonc
{
  "schemaVersion": 1,
  "pageSize": "A4_LANDSCAPE",            // ou "A4_PORTRAIT"
  "variables": [ /* variáveis personalizadas — §9.2 */ ],
  "pages": [
    {
      "id": "p1", "name": "Frente",
      "background": { "assetId": "…", "fit": "cover" },   // ou null
      "elements": [ /* em ordem de camada: primeiro = mais ao fundo */ ]
    }
  ]
}
```

### 7.1 Campos comuns a todo elemento
`id`, `type`, `name`, `x`, `y`, `width`, `height` (pt, a partir do canto
superior esquerdo), `rotation` (graus), `opacity` (0–1), `hidden`,
`locked` e, opcional, `ignoredWarnings` (códigos dos avisos ignorados
neste elemento, §15.1).

### 7.2 Tipos

| Tipo | Campos próprios |
|---|---|
| `text` | `paragraphs[]` → `runs[]` (`text` ou `variable`, com estilo do trecho); estilo base; `verticalAlign` (topo/meio/base); `box` (`auto`/`autoHeight`/`fixed`), `wrap` (`word`/`char`) e `fitText` (§9.3); aparência da caixa (§9.5) |
| `image` | `assetId`, `fit` (preencher/caber/esticar), `keepAspect`, `radius` (§9.5) |
| `line` | pontos inicial e final, `stroke` |
| `ellipse` | `fill`, `stroke` (círculo = elipse com largura = altura) |
| `polygon` | `sides` (3–12), `fill`, `stroke` — polígono regular inscrito na caixa; com 4 lados, `radius` (§9.5) |
| `table` | `columns[]` (larguras), `rows[]` (alturas mínimas), `cells` com `rowSpan`/`colSpan`, conteúdo igual ao do texto, `padding`, `fill` e bordas por célula, borda padrão da tabela |
| `group` | `children[]` (elementos, inclusive outros grupos); `box` (`auto`/`fixed`) e aparência da caixa (§9.5) |

- **Estilo de texto** (`run`/base): `fontFamily`, `fontSize`, `color`,
  `bold`, `italic`, `underline`, `strike`.
- **Parágrafo:** `align` (`left`/`center`/`right`/`justify`),
  `indentFirstLine`, `indentLeft`, `lineHeight` (múltiplo), `spaceAfter`.
- **`fill`:** cor + opacidade, ou nenhum. **`stroke`:** cor, espessura,
  estilo (contínuo/tracejado/pontilhado), ou nenhum.
- O documento é validado (esquema `zod`) ao salvar e ao publicar;
  `schemaVersion` permite migrar documentos no futuro.

## 8. Alinhamento e distribuição

Botões: alinhar à esquerda, centro horizontal, direita, topo, centro
vertical, base; distribuir horizontalmente e verticalmente.

| Seleção | Referência |
|---|---|
| **1 item** (elemento ou grupo) | a **página** |
| **2 ou mais itens** | a **caixa que envolve a seleção** — alinham **entre si** |
| Distribuir | exige **3 ou mais** itens; espaços iguais entre eles |

- Elemento girado usa a caixa que o envolve já girado.
- Elementos bloqueados não se movem (o botão avisa quantos foram ignorados).
  Na página eles são ignorados: o clique atravessa (seleciona o que está
  atrás, ou começa a seleção por arraste), a seleção por arraste e o
  Ctrl+A não os pegam. São selecionados com duplo clique (sem entrar em
  edição) ou pelas Camadas.
- Dentro de um grupo, o editor do grupo alinha e espaça os itens dele (§9.5).
- **Vários itens selecionados, sem agrupar:** o painel Editor mostra os
  mesmos controles do editor de grupo — **alinhar itens entre si**,
  **espaçamento entre itens** (lado a lado ou empilhados, com o espaço) e
  **distribuir** —, aplicados direto aos itens na página. Não é preciso
  agrupar e desagrupar depois; **Agrupar** continua lá para quando se
  quer o grupo. Itens ocultos ficam de fora do espaçamento.

## 9. Variáveis e texto dinâmico

Variáveis são inseridas por um menu (não digitadas), aparecem como
"etiquetas" no editor e herdam o estilo do trecho (permite `{nome}` em
negrito no meio da frase). Funcionam em textos e em células de tabela.

### 9.1 Variáveis do sistema

Sempre disponíveis, preenchidas pelo sistema a partir do banco. Não
podem ser editadas nem ter o nome reutilizado.

| Variável | Origem | Exemplo |
|---|---|---|
| `{nome}` | aluno (nome padronizado) | Cláudia Cristina da Silva |
| `{curso}` | curso | Inteligência Artificial para Educadores |
| `{carga_horaria}` | override ou carga padrão do curso | 8 |
| `{data_conclusao}` | certificado, por extenso | 7 de agosto de 2026 |
| `{codigo_verificacao}` | certificado | 7KQ2-M9XA |
| `{numero_registro}` | certificado — sequencial por curso e ano, atribuído no lote | 0042/2026 |
| `{edicao}` | edição | Turma Nov/2026 |
| `{edicao_inicio}` / `{edicao_fim}` | edição, por extenso | 1 de novembro de 2026 |
| `{edicao_periodo}` | edição | 1 a 30 de novembro de 2026 |
| `{edicao_data}` | edição: Data/Duração, por extenso (abaixo) | dias 04, 11 e 18 de novembro de 2026 |
| `{edicao_data_numerica}` | edição: Data/Duração, DD/MM/AAAA | dias 04/11/2026, 11/11/2026 e 18/11/2026 |
| `{edicao_cidade}` | edição | Cataguases |
| `{edicao_modalidade}` | edição | Online ao vivo |
| `{edicao_instrutores}` | edição | Ana Lima e João Souza |
| `{data_emissao}` | dia em que o lote foi gerado (horário de Brasília), por extenso | 15 de dezembro de 2026 |
| `{aluno_email}`, `{aluno_cidade}`, `{aluno_uf}` | aluno (quando houver) | Cataguases, MG |

**Data/Duração.** A edição escolhe no calendário **Dias** (os dias de aula)
ou **Intervalo** (primeiro e último dia). A frase junta os dias por mês e
ano: "dia 17 de janeiro de 2026", "dias 28 de novembro e 02 de dezembro de
2026", "dias 30 de dezembro de 2026 e 02 de janeiro de 2027"; o intervalo
sai como "entre os dias 21 e 25 de março de 2026" (ou com os meses e anos
dos dois lados, quando diferem). O formato é escolhido no template, pela
variável inserida (por extenso ou DD/MM/AAAA). A frase começa em
minúscula, para ficar no meio da frase ("…nos {edicao_data}…"), e ganha
maiúscula quando abre o parágrafo ou vem depois de um ponto final.

**Data de emissão.** É o dia em que o lote é gerado, não o da assinatura;
fica gravada com o lote (2ª via repete a mesma). Para outra data, crie
uma variável personalizada de valor fixo.

Variável do sistema vazia (ex.: edição sem cidade) segue a mesma regra
das personalizadas: o template define um valor padrão ou marca o
certificado com problema.

**CPF:** não é dado do aluno no sistema. Para imprimir, crie uma
variável personalizada ligada à coluna do CPF na planilha (§9.2); o
valor vem de `certificates.source_data`.

### 9.2 Variáveis personalizadas

Qualquer variável pode ser criada no template, num painel "Variáveis"
do editor. Cada uma tem:

| Campo | Regra |
|---|---|
| **Nome** | `minusculas_com_underline` (ex.: `cidade`, `nome_instrutor`); único no template; não pode repetir uma do sistema |
| **Rótulo** | nome amigável exibido no editor ("Nome do instrutor") |
| **Origem** | uma das três abaixo |
| **Formato** | texto como veio · MAIÚSCULAS · minúsculas · Nome Próprio (mesma regra do `{nome}`) · data por extenso · data curta (dd/mm/aaaa) · número |
| **Se estiver vazia** | usar um valor padrão **ou** marcar o certificado com problema |

**Origens:**

1. **Coluna do CSV** — o valor vem da coluna com aquele cabeçalho
   (comparado sem acento/maiúsculas/espaços, como os cabeçalhos atuais).
   Ex.: `nome_instrutor` ← coluna "Instrutor".
2. **Valor fixo** — o mesmo para todos os certificados daquele template.
   Ex.: `cidade` = "Cataguases"; `assinante` = "Delania Azevedo Cavalcante".
3. **Composição de variáveis** — um texto que junta outras variáveis
   (do sistema ou personalizadas) e texto livre. Ex.:
   `local_data` = `{cidade}, {data_conclusao}` → "Cataguases, 7 de agosto
   de 2026". Também serve como apelido de outra variável.

**Regras:**
- Referência circular (`a` usa `b`, `b` usa `a`) é bloqueada no editor.
- Na importação, o sistema lista as colunas que o template do curso
  exige; coluna ausente no CSV ou valor vazio sem padrão → linha marcada
  com problema, explicando qual variável falta.
- O banco guarda **a linha inteira do CSV** em cada certificado
  (`certificates.source_data`). Assim, uma variável criada depois pode
  usar uma coluna que já veio na importação.
- Ao entrar no lote, os valores finais de **todas** as variáveis usadas
  são congelados em `certificates.printed_variables`, junto com a
  versão do template.
- Valor fixo alterado = template alterado → precisa publicar nova versão.

### 9.3 Tamanho da caixa de texto
Nomes e cursos variam de tamanho. **O tamanho da caixa só muda o tamanho
da fonte no tamanho variável** (abaixo); fora dele, muda só a distribuição
do texto. Cada caixa escolhe, como no Figma:
- **Largura automática** (`box: auto`, padrão das caixas novas) — a caixa toma o
  tamanho do texto inteiro, **sem quebrar a linha** (só as quebras
  digitadas). Cresce a partir da âncora: na horizontal pelo alinhamento do
  primeiro parágrafo (esquerda/justificado → para a direita; centro → para
  os dois lados; direita → para a esquerda), na vertical pelo alinhamento
  vertical (topo → para baixo; meio → para os dois lados; base → para
  cima). No editor, a caixa se ajusta ao texto com os dados de exemplo; no
  PDF, com os valores de cada aluno, sempre a partir da mesma âncora. Não
  gera aviso de estouro. Um texto colado (ou a troca para este modo) que
  deixaria a caixa mais larga que a página vira **altura automática** com
  a largura da página.
- **Altura automática** (`box: autoHeight`) — a largura fica, o texto
  quebra a linha (`wrap`, abaixo) e a altura acompanha o texto, a partir
  do alinhamento vertical. Não gera aviso de altura.
- **Tamanho fixo** (`box: fixed`) — a caixa mantém o tamanho e o texto quebra a
  linha dentro dela, conforme a **quebra de linha** (`wrap`):
  - **Palavra** (`word`) — quebra entre palavras; no limite, fica uma
    palavra por linha. Uma palavra mais larga que a caixa fica inteira e
    sai dela (aviso de estouro).
  - **Letra** (`char`, padrão dos textos novos) — quebra em qualquer
    letra, até no meio da palavra; no limite, uma letra por linha.

  Texto mais alto que a caixa gera **aviso de estouro**: o certificado
  daquele aluno é marcado com problema na importação/prévia.
- Redimensionar pelas alças (ou pelos campos do painel): mudar só a largura
  deixa a caixa em **altura automática**; mudar a altura a torna **fixa**.
- **Tamanho variável** (`fitText`, só com tamanho fixo) — o texto todo
  (fontes, espaçamentos e recuos juntos) aumenta ou diminui para preencher
  a caixa, entre 1 e 400 pt; os tamanhos guardados valem como proporção
  entre os trechos.
- Documento salvo antes desta opção (sem `box`) é lido como **Fixa /
  Palavra**, que é como ele já era diagramado. A antiga opção "Se o texto
  não couber" (reduzir a fonte até caber, tamanho mínimo) foi removida: ao
  ler, ela é descartada, e um texto que antes encolhia passa a sair no
  tamanho projetado (e avisar, se estourar a caixa).
- Células de tabela quebram por palavra; palavra mais larga que a coluna
  quebra por letra (a linha da tabela só cresce em altura).

### 9.5 Caixa: fundo, borda, cantos, margem e corte; o editor de grupo
Textos e grupos têm uma seção **Caixa** no painel; todos os campos são
opcionais (ausente = nenhum), então documentos antigos não mudam.
- **Fundo** (`background`) e **borda** (`border`, como o `stroke`): desenhados
  atrás do conteúdo, na caixa — num texto automático, a caixa do texto;
  num grupo que envolve os itens, a caixa em volta deles (no PDF, com o
  tamanho real dos textos). A borda fica centrada na beirada.
- **Arredondamento** (`radius`, pt): cantos do fundo, da borda e do corte,
  limitado à metade do lado menor. Também na **imagem** (a imagem é
  cortada nos cantos) e no **retângulo** (polígono de 4 lados). Imagem não
  tem fundo nem borda; elipse, linha e tabela não têm arredondamento.
- **Margem interna** (`padding`, pt): no texto, o texto fica dentro da
  caixa menos a margem (a caixa automática cresce a margem dos dois
  lados); no grupo, é o espaço entre os itens e a caixa (no modo
  automático e no Ajustar caixa) e a área em que os itens se alinham.
- **Recortar conteúdo** (`clip`): o que passa da caixa não aparece, nem no
  PDF. Grupos dentro de grupos somam os recortes. Fica no **Layout** do
  grupo, embaixo de Conteúdo/Fixo, ao lado de Ajustar caixa, e **só
  aparece onde o conteúdo pode passar da caixa sem ser erro**:

  | Editor / layout | Pode vazar? | Recortar conteúdo |
  |---|---|---|
  | Grupo **Fixo** | sim: itens podem sair da caixa (sem aviso) — é o uso real, como uma moldura que corta uma foto | **aparece** |
  | Grupo **Conteúdo** | não: a caixa sempre envolve os itens | não (escolher Conteúdo desliga o recorte) |
  | Texto, qualquer layout | só quando o texto não cabe, e isso já é aviso **"corrigir"**, que impede a emissão — recortar só esconderia o erro | não |
  | Imagem | não: Preencher já corta na caixa; Caber e Esticar ficam dentro; o arredondamento já corta os cantos | não |
  | Tabela | não: a linha cresce com o texto e a palavra longa quebra por letra | não |
  | Linha, elipse, polígono | não têm conteúdo | não |
- **Ajustar caixa** (botão): a caixa envolve o conteúdo **uma vez** e
  continua no seu modo — mudanças depois não a acompanham. Texto em caixa
  fixa: se cada parágrafo cabe numa linha, a caixa fica do tamanho do
  texto; senão, mantém a largura e ajusta só a altura (âncora pelo
  alinhamento). Grupo fixo: a caixa envolve os itens mais a margem. Imagem
  em "caber": a caixa perde as faixas vazias (mesmo centro). Não aparece
  onde não faz sentido (caixa automática, tamanho variável).
  - No grupo, **não é o mesmo que Conteúdo**: Conteúdo segue os itens para
    sempre (inclusive no PDF, onde um nome mais longo alarga a caixa, o
    fundo e a borda); Ajustar caixa encaixa agora e a caixa fica fixa —
    igual em todos os certificados, e o que passar dela pode ser recortado.
    É o atalho para "Conteúdo e depois Fixo". Por isso fica ao lado de
    Recortar conteúdo: os dois só existem com a caixa fixa.

**Editor de grupo** (painel com um grupo selecionado):
- **Layout** (`box`), como o texto: **Conteúdo** (`auto`, padrão dos grupos
  novos) — a caixa sempre envolve os itens visíveis mais a margem; mover
  ou redimensionar um item move a caixa, e no PDF ela acompanha o tamanho
  real dos textos. **Fixo** (`fixed`) — a caixa mantém o tamanho; dá para
  redimensioná-la pelas alças ou pelos campos, o que só move as bordas
  (**os itens não mudam de lugar nem de tamanho** — grupo nunca escala).
  Redimensionar um grupo automático o torna fixo. Grupo salvo antes desta
  opção é lido como **fixo**, que é como já funcionava.
- **Alinhar itens**: os mesmos seis botões, com referência na caixa do
  grupo menos a margem (num grupo automático, isso é alinhar entre si).
- **Espaçamento entre itens**: **lado a lado** (horizontal) ou
  **empilhados** (vertical), na ordem em que estão naquele eixo, a partir
  do primeiro, com o **espaço** (pt; negativo sobrepõe) entre um e outro.
  O campo mostra o espaço atual quando é igual entre todos ("—" se
  variado). É uma ação, não uma regra: mover um item depois não reorganiza
  os outros.
- **Distribuir** (3 ou mais): espaços iguais, primeiro e último ficam.
- Tudo no sistema do grupo (funciona com o grupo girado); itens ocultos
  ficam de fora e bloqueados não se movem.
- Os mesmos controles valem para vários itens selecionados sem grupo
  (§8), na página.

### 9.4 Regras para publicar
- O template precisa conter `{nome}` em pelo menos um texto (usado para
  conferir o PDF assinado na separação).
- Toda variável usada precisa existir e nenhuma composição pode ser
  circular.
- O editor testa o layout com nomes/cursos longos de exemplo e avisa se
  alguma caixa fixa estoura.

## 10. Fontes

- **Lista fixa** com 11 famílias do Google Fonts (licença OFL, uso
  comercial e embutir em PDF permitidos):

| Família | Estilo | Uso sugerido | Variações |
|---|---|---|---|
| Montserrat | sem serifa geométrica | texto do certificado atual | todas |
| Lato | sem serifa humanista | parágrafos | todas |
| Open Sans | sem serifa neutra | parágrafos, tabelas | todas |
| Poppins | sem serifa geométrica | títulos modernos | todas |
| Raleway | sem serifa elegante | títulos, subtítulos | todas |
| Playfair Display | serifa de alto contraste | títulos ("CERTIFICADO") | todas |
| Merriweather | serifa robusta | parágrafos formais | todas |
| EB Garamond | serifa clássica | certificados tradicionais | todas |
| Libre Baskerville | serifa transicional | parágrafos e títulos formais | todas |
| Cinzel | serifa em capitulares (estilo romano) | títulos solenes | sem itálico |
| Great Vibes | cursiva | nome do aluno, assinatura | só regular |

  Onde falta uma variação, o botão correspondente (negrito/itálico) fica
  desativado para aquela fonte — o PDF nunca simula um estilo que a fonte
  não tem.
- **Seletor de fonte com pesquisa** (barra sobre o texto e painel): cada
  nome escrito na própria fonte; "Adicionar fonte…" abre o diálogo já
  pesquisando o que foi digitado.
- **Pesquisar no Google Fonts** (aba padrão do diálogo, quando o backend
  tem `GOOGLE_FONTS_API_KEY`): busca por nome e categoria no catálogo do
  Google (lido uma vez por dia), prévia do nome na própria fonte (pela
  API, o navegador não fala com o Google) e "Adicionar": a API baixa os
  TTF estáticos de 400, 700, 400 itálico e 700 itálico (pesos exatos; o
  que faltar fica desativado) e grava como fonte enviada (auditado como
  `font.import`). Todas as famílias de lá são OFL/Apache/UFL. Sem a
  chave, o diálogo mostra só o envio de arquivo.
- **Envio de novas famílias por admin ou owner:** nome da família +
  arquivos `.ttf`/`.otf` (regular obrigatório; os demais opcionais). Se
  faltar uma variação, o botão correspondente fica desativado para
  aquela fonte.
- Fontes ficam no Storage e são carregadas no navegador (FontFace API)
  e na API (para o PDF) a partir dos mesmos arquivos.
- Fonte em uso por algum template não pode ser apagada, só desativada.

## 11. Templates, cursos e versões

```
templates 1──* template_versions
    ▲  (courses.template_id: vários cursos podem usar o mesmo template)
courses ◄── editions.template_id (opcional: substitui o do curso só nesta edição)
certificates.template_version_id → versão exata usada no lote
```

- **Template de um certificado** = template da **edição**, se definido;
  senão, o do **curso**.

- **Rascunho e publicação:** editar altera só o rascunho (salvo
  automaticamente). **Publicar** cria a versão `n+1`. Cursos sempre
  emitem com a **última versão publicada** do seu template.
- **Compartilhar:** vários cursos podem apontar para o mesmo template.
  Ao publicar, o editor avisa: "usado por N cursos: …".
- **Duplicar:** cria um template novo, independente, a partir do
  rascunho ou de uma versão; pode já ser vinculado a outro curso.
- **Histórico:** lista de versões com data/autor; "restaurar" copia uma
  versão antiga para o rascunho.
- **Congelamento:** quando um certificado entra num lote, grava-se a
  `template_version_id` (opcional: some se o template for excluído) junto
  do texto impresso. Mudanças futuras no
  template não afetam certificados já emitidos.
- **Edição simultânea:** sem tempo real. O rascunho tem um número de
  revisão; se duas pessoas salvarem por cima, a segunda recebe aviso de
  conflito e escolhe recarregar ou sobrescrever.
- **Arquivar ou excluir** (menu ⋯ da lista): arquivar tira o template da
  lista e dá para desarquivar. **Excluir** apaga de vez, publicado ou não
  (rascunho e todas as versões; pede para digitar o nome). Cursos e
  edições que o usavam ficam sem template (não emitem até escolher outro);
  certificados já emitidos guardam o texto e o PDF assinado e só perdem o
  vínculo com a versão (o certificado não precisa saber com qual design foi
  impresso). Um lote ainda em assinatura não consegue redesenhar o PDF
  desses certificados. Migration `20261231130000_template_delete.sql`.

## 12. Modelo de dados (migration futura)

| Tabela | Colunas principais |
|---|---|
| `templates` | `id`, `name`, `description`, `draft_document` jsonb, `draft_revision`, `draft_updated_at/by`, `current_version_id`, `archived_at`, `created_by/at` |
| `template_versions` | `id`, `template_id`, `version_number` (único por template), `document` jsonb (imutável), `page_size`, `page_count`, `notes`, `created_by/at` |
| `template_assets` | `id`, `kind` (`image`\|`pdf_background`), `storage_path`, `mime`, `width_px`, `height_px`, `size_bytes`, `sha256` (evita duplicar), `uploaded_by/at` |
| `fonts` | `id`, `family` (única), `source` (`builtin`\|`uploaded`), caminhos `regular/bold/italic/bold_italic`, `active`, `uploaded_by/at` |
| `logo_groups` | biblioteca de logos: `id`, `name` (único, sem diferenciar maiúsculas), `created_by/at` — uma empresa ou marca |
| `logos` | `id`, `group_id` → `logo_groups` (apagar o grupo apaga os logos), `asset_id` → `template_assets` (só `image`), `name` ("Padrão", "Sem texto", "Branco"…), `position` (ordem no grupo, definida arrastando os cards; logo novo ou movido entra no fim). O template usa a imagem, não o logo: renomear, trocar a imagem ou remover um logo não muda templates já feitos |
| `courses` (+) | `template_id` → `templates` |
| `editions` (+) | `template_id` → `templates`, opcional (substitui o do curso) |
| `certificates` (+) | `template_version_id`, `page_count`; `source_data` e `printed_variables` já existem na migration inicial (§9.2) |

- Trigger: `template_versions` não aceita `update`.
- Storage: bucket privado `template-assets` (`images/`, `backgrounds/`,
  `fonts/`), entregue ao navegador por URL assinada.
- Limites: imagem 15 MB; até 10 páginas por template; até 300
  elementos por página.

- Biblioteca de logos: "Ver logos" na lista de templates abre o modal para
  criar, renomear e remover grupos e adicionar, renomear, substituir a
  imagem, mover, copiar e remover logos. Os grupos aparecem como quadrados
  num grid (até quatro logos de prévia); clicar num grupo abre os logos
  dele (a seta no título volta, assim como Esc). A barra do topo filtra os
  grupos enquanto se digita (pelo nome do grupo ou de um logo; Enter abre o
  único resultado) e só cria um grupo com o nome digitado ao clicar em
  **Criar grupo**, rolando até o grupo novo.
  - Renomear: clicar no nome (do grupo, no título; ou do logo, no card)
    vira um campo; Enter ou sair salva, Esc cancela.
  - Cada logo é um card: prévia, nome, tamanho (px e bytes) e o menu ⋯
    (Visualizar, Substituir imagem, Download, Mover para…, Copiar para…
    outro grupo, Remover). Visualizar abre a imagem ampliada num modal, com zoom
    (roda do mouse, + − 0, duplo clique), arrastar para mover e fundo
    transparente (grade), claro ou escuro; fora do editor, clicar na prévia
    também abre. O modal tem as mesmas ações do card (renomear clicando no
    nome, Substituir, Download, Mover, Copiar, Remover e, no editor,
    Inserir no template). Download baixa a imagem guardada com o nome do logo.
    Copiar cria outro logo que usa a mesma imagem.
  - Arrastar um card muda a ordem dos logos no grupo (salva ao soltar; Esc
    cancela). A ordem vale também para a prévia do grupo no grid.
  - "Adicionar logos" aceita vários arquivos de uma vez (seletor ou
    arrastar); cada um vira um logo com o nome do arquivo, e um que falhe
    não impede os outros.
  - No editor, o menu **Inserir** tem **Imagem…** (o diálogo de imagens) e
    **Logo…** (o mesmo modal; clicar na prévia de um logo insere).
  - **Selecionar** (na barra do grupo, só no editor): os cliques passam a
    marcar logos, de quantos grupos quiser; a seleção continua ao voltar e
    abrir outro grupo. A barra embaixo mostra os escolhidos (clicar tira da
    seleção) e **Inserir N logos** os põe lado a lado no centro da página,
    na mesma altura (encolhem juntos se não couberem), selecionados, num
    único passo de desfazer.
  - **Miniaturas:** a biblioteca nunca baixa os arquivos originais para
    listar. Cada imagem tem uma cópia WEBP com o lado maior em 320 px
    (`thumbs/{sha256}.webp`, `GET /api/template-assets/:id/thumbnail`, cache
    de 7 dias no navegador), feita no envio; imagens antigas ganham a sua no
    primeiro pedido. As miniaturas só são buscadas quando aparecem na tela
    (6 por vez). O original só é baixado para ampliar, baixar ou inserir.
- Formatos de imagem: PNG, JPG, WEBP, AVIF e SVG. O PDF só embute PNG e
  JPEG, então WEBP e AVIF viram PNG sem perda no envio (com transparência;
  só o 1º quadro, se animado) e o SVG é rasterizado em PNG com o lado maior
  em 3000 px. O asset guarda o nome original.

## 13. Permissões

Admin e owner podem: criar, editar, publicar, duplicar, arquivar, excluir e
restaurar templates; vincular template a curso; enviar imagens e fontes.
Todas as ações de publicar, vincular, arquivar, excluir e enviar fonte vão para o
audit log.

## 14. Integração com o fluxo de certificados

- **Prévia** (importação e editor): usa a última versão publicada do
  template do curso (no editor, o rascunho).
- **Lote de assinatura:** cada certificado usa a versão vigente do
  template da sua edição (ou do curso); um lote pode misturar templates; o PDF único concatena as N páginas de cada
  aluno. `batch_page` = primeira página do aluno; `page_count` = N.
- **Retorno assinado:** recorta as `page_count` páginas + **todas** as
  páginas finais do Certisign (quantidade variável) de cada aluno pelo
  mapa do lote e confere o nome (`nameKey`) no texto
  da primeira página.
- **Curso sem template** (e edição sem template próprio): não pode
  emitir; a importação avisa.
- **Certificado atual:** vira o template "Certificado padrão Multiverso"
  (fundo = `template.pdf` atual, textos e posições de `config.ts`) e é
  vinculado a todos os cursos existentes. A emissão continua idêntica.
  Os textos fixos de hoje viram variáveis de **valor fixo**: `cidade`
  ("Cataguases"), `assinante` e `cargo_assinante`.

## 15. Interface

```
┌───────────────────────────────────────────────────────────────────────┐
│ ← Templates  Nome do template ▾   Rascunho salvo ✓   Prévia  Publicar │
├──────────────┬─────────────────────────────────────────┬──────────────┤
│ PÁGINAS      │  [barra: + Texto  Imagem  Forma ▾  Tabela│ PROPRIEDADES │
│  ▣ 1 Frente  │   | alinhar ⫷ ⫿ ⫸ ⊤ ⊝ ⊥  distribuir  | zoom]│ Posição/tam. │
│  ▢ 2 Verso   │                                         │ Rotação      │
│ CAMADAS      │        ┌─────────────────────┐           │ Texto: fonte,│
│ 👁 🔒 Nome    │        │      (página)       │           │ tamanho, B I │
│ 👁 🔒 Grupo ▸ │        │                     │           │ U S, cor,    │
│ 👁 🔒 Logo    │        └─────────────────────┘           │ alinhamento, │
│ [+][⧉][🗑]   │                                         │ recuo…       │
│ VARIÁVEIS    │                                         │              │
│ {cidade} fixo│                                         │              │
│ [+ variável] │                                         │              │
└──────────────┴─────────────────────────────────────────┴──────────────┘
```

- **Variáveis** (painel à esquerda): lista as do sistema (só leitura) e
  as personalizadas; criar, editar origem/formato/padrão, renomear (as
  etiquetas no texto acompanham), apagar (bloqueado se estiver em uso);
  mostra o valor de exemplo usado na prévia.
- **Esquerda:** páginas (adicionar, duplicar, reordenar, apagar) e
  camadas da página atual em árvore (grupos expansíveis); por item:
  ocultar, bloquear, renomear (duplo clique), duplicar, apagar, arrastar
  para reordenar; botões trazer para frente/enviar para trás.
- **Centro:** a página; barra de ferramentas para adicionar elementos,
  alinhar/distribuir e zoom.
- **Direita (Editor):** propriedades do que está selecionado (muda conforme
  o tipo); sem seleção, uma dica (tamanho do papel em **Arquivo**, fundo
  da página em **Inserir**).
- **Formatação de texto:** pela barra sobre o texto ou pelo painel da
  direita — os dois ficam sempre de acordo. A barra aparece **ao
  selecionar** o texto (um clique) e então vale para o texto todo; com o
  texto em edição (clique duplo), vale para o trecho selecionado. No painel, sem trecho selecionado, fonte, tamanho, cor, negrito/itálico/
  sublinhado/tachado valem para o **texto todo**, inclusive trechos que
  tinham estilo próprio naquela propriedade. Clicando duas vezes no texto
  e selecionando um trecho, a seção passa a "trecho selecionado" e vale só
  para ele. Parágrafo (alinhamento, recuos, entrelinha) vale para o texto
  todo. Variáveis entram pela barra sobre o texto (no cursor durante a
  edição, ou no fim do texto). Na célula de tabela em edição, o mesmo vale para o
  trecho selecionado da célula.
- **Painéis redimensionáveis:** Editor (propriedades, à direita) e a
  coluna da esquerda na largura; Camadas/Variáveis pela linha entre elas;
  Páginas na altura (as miniaturas acompanham). Cada um tem tamanho mínimo
  e máximo; arrastado bem além do mínimo, o painel **se oculta** (a
  coluna da esquerda oculta Camadas e Variáveis juntas). Volta em
  **Exibir › Painéis**, que também mostra/oculta cada um. Tamanhos e
  painéis ocultos ficam guardados no navegador.
- **Seletor de cor:** área de cor + matiz + opacidade, campo HEX, cores
  recentes, "cores deste template" e conta-gotas (copia a cor de qualquer
  ponto da tela, como um elemento já existente; API `EyeDropper` do
  navegador — Chrome/Edge; o botão some onde ela não existe).
- **Painéis flutuantes** (seletor de cor, menu de variáveis, alinhamento/
  recuo/espaçamento do parágrafo, Aa, menus dos logos): abrem **por cima
  de tudo**, junto ao botão — embaixo, ou em cima quando há mais espaço
  lá —, sempre dentro da janela (mais altos que o espaço, rolam). Nunca
  ficam cortados pela coluna ou pela área da página. Os do painel
  **Editor** (cor, Aa, alinhamento, recuo, espaçamento) abrem **ao lado da
  coluna**, sobre a página, na altura do botão (sobem só o necessário para
  caber), para não cobrir os campos do painel. Acompanham o botão
  quando a coluna rola e fecham quando ele sai de vista, com um clique
  fora ou com Esc (que fecha só o painel: o modal embaixo, ou o texto em
  edição, continuam).
- **Barra sobre o texto:** fica na parte visível da área da página: em
  cima do texto, ou embaixo quando não cabe em cima (presa no alto, se
  não couber em nenhum dos dois); desliza para o lado em vez de sair da
  área e quebra em duas linhas quando a área é mais estreita que ela.
- **Modais:** centralizados; mais altos que a janela, rolam inteiros (o
  topo nunca fica de fora). Um modal aberto sobre outro: Esc fecha só o de
  cima.
- **Barra do topo** em telas menores: o nome do template encolhe primeiro
  (os botões nunca saem da tela); **Prévia** sai da barra abaixo de 1280 px
  (continua em **Arquivo › Prévia…**); erro ao renomear aparece no aviso
  embaixo da página, não na barra.

### 15.1 Avisos
Como as notificações de uma rede social: um **sino** no topo, com a
contagem de avisos **ativos** da página (vermelha se algum item vai sair
errado ou coberto, âmbar se só pode sair), abre um **menu suspenso**. Nele,
uma chave em pílula alterna entre duas listas, uma de cada vez:

- **Ativos:** cada aviso com o nome do elemento e a mensagem; clicar
  seleciona o elemento na página. O **✕** ignora aquele aviso **só para
  aquele elemento**, depois de uma confirmação.
- **Ignorados:** os avisos ignorados, com **Restaurar**.

O que foi ignorado fica no próprio elemento (`ignoredWarnings`), salvo
no template, para todos que o editam; ignorar e restaurar entram no
desfazer. Só se ignoram avisos que não mudam a emissão: assinatura
digital (§6.3) e variante de fonte ausente. Os que impedem a emissão do
certificado (texto que não cabe, variável sem valor, fonte ou imagem
ausente) aparecem com "corrigir" e não têm ✕.

### Atalhos
| Ação | Atalho |
|---|---|
| Desfazer / refazer | Ctrl+Z / Ctrl+Shift+Z (ou Ctrl+Y) |
| Duplicar | Ctrl+D |
| Agrupar / desagrupar | Ctrl+G / Ctrl+Shift+G |
| Apagar | Delete / Backspace |
| Copiar / colar | Ctrl+C / Ctrl+V |
| Mover 1 pt / 10 pt | setas / Shift+setas |
| Selecionar tudo | Ctrl+A |
| Desligar guias magnéticas | segurar Alt ao arrastar |
| Zoom | Ctrl+roda do mouse, Ctrl+0 (caber), Ctrl+ / Ctrl− |

## 16. Decisões

| Decisão | Alternativa descartada | Motivo |
|---|---|---|
| Motor de layout único compartilhado | layout pelo navegador (HTML) + PDF separado | evita diferença de quebra de linha entre tela e PDF |
| Tela em SVG | canvas (Konva/Fabric) | SVG é nítido em qualquer zoom e simples de inspecionar; o motor já entrega posições |
| Rascunho + publicar | cada salvamento vira versão | histórico limpo; certificados só usam versões conscientes |
| Fundo em PDF aceito | só imagens | mantém qualidade vetorial do certificado atual |
| Polígono por número de lados | desenhar pontos livres | mais simples de usar e de implementar |
| Lote num único PDF | unir PDFs individuais | arquivo muito menor (imagens/fontes embutidas uma vez) |
| Variáveis livres (coluna, fixo, composição) | só variáveis do sistema | cada curso/parceiro tem dados próprios sem mexer em código |
| Guardar a linha inteira do CSV | guardar só as colunas usadas | variável criada depois ainda encontra o dado |
| Só A4 | vários tamanhos | é o que se usa; menos casos para testar |
| Seleção/alças próprias no SVG | `react-moveable` + `selecto` | as alças precisam da rotação e das coordenadas do motor (mm/pt, grupos, tabelas); menos dependências e nada de DOM fora do SVG |
| Texto da tela por contornos de glifo | texto SVG com `FontFace` | o navegador aplica kerning e arredondamentos diferentes do PDF; os contornos usam as mesmas medidas do motor |

## 17. Questões em aberto

| # | Questão | Proposta |
|---|---|---|
Nenhuma no momento. Decididas em 21/12/2026: lista de fontes (§10),
variáveis livres com três origens (§9.2), só A4 retrato/paisagem (§6.1).
