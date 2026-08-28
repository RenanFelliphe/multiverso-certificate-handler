# Gerador Automático de Certificados

Aplicação de linha de comando (Node.js) que lê uma lista de alunos aprovados
(CSV) e gera um PDF de certificado individual por aluno, a partir de um
template PDF, pronto para ser anexado/enviado pelo sistema de e-mail já
existente.

Não faz parte deste projeto: envio de e-mail, integração com o formulário de
prova, ou validação de quem está aprovado — a lista de aprovados já chega
pronta.

---

## 1. Instalação

Pré-requisito: Node.js 18 ou superior.

```bash
cd gerador-certificados
npm install
```

Isso instala as dependências do projeto: `pdf-lib` (desenho e recorte do
PDF), `@pdf-lib/fontkit` (embutir fontes TrueType), `csv-parser` (leitura
do CSV) e `pdf-parse` (extração de texto, usada por `separate`/
`separate-assinado` — ver seção 7).

**Pré-requisito adicional para `separate`/`separate-assinado`:** o binário
`qpdf` precisa estar instalado no sistema (não é um pacote npm). É usado
para remover a criptografia do PDF assinado pelo Certisign antes de
recortar as páginas — ver seção 7.1.

```bash
# Ubuntu/Debian
apt install qpdf
# macOS
brew install qpdf
# Windows: instalador em https://qpdf.sourceforge.io
```

Sem `qpdf` instalado, `generate` continua funcionando normalmente — só
`separate`/`separate-assinado` exigem o binário, e falham com uma mensagem
clara (não um stack trace) se ele não for encontrado.

---

## 2. Estrutura de pastas

```
gerador-certificados/
├── data/            # tabelas CSV de alunos
├── design/
│   ├── fonts/       # Fontes .ttf (regular e negrito)
│   └── template/    # template.pdf (e template.png, plano B)
├── output/           # resultados gerados, ignorados pelo Git
├── src/
│   ├── config.js     # posições, textos, caminhos — editar aqui, não no código
│   ├── csv.js         # leitura/validação do CSV + formatação de data
│   ├── generator.js  # montagem do parágrafo e desenho no PDF
│   └── index.js       # orquestração: lê CSV → gera PDFs → resumo final
└── README.md
```

---

## 3. Uso básico

1. Coloque a tabela CSV final de alunos aprovados em `data/`.
2. Confira se `design/template/template.pdf` é o template mais atual.
3. Rode um dos comandos abaixo, conforme quantos certificados você quer gerar.

### Quantos certificados gerar

O npm não reconhece `npm generate` diretamente (só reconhece `npm start`,
`npm test` etc.) — scripts personalizados sempre precisam de `npm run`.
Duas sintaxes funcionam igualmente bem:

```bash
# gera N certificados (os N primeiros alunos válidos da tabela, na ordem do arquivo)
npm run generate --quant=5
# ou, com "--" antes da flag:
npm run generate -- --quant 5

# gera todos os certificados do CSV
npm run generate --all
# ou:
npm run generate -- --all

# gera os certificados selecionados em um único PDF, um por página
npm run generate -- --all --as-one

# quando houver mais de uma tabela em data/, escolha pelo nome do arquivo
npm run generate -- --table=turma-agosto.csv --all

# sem informar nada: atalho para --quant 1 (gera só o primeiro, útil pra testar)
npm run generate
```

**Validações:**
- `--quant` e `--all` juntos → erro, pede pra escolher só um.
- `--quant` não numérico, zero ou negativo (ex: `--quant abc`, `--quant 0`) → erro explicando o formato esperado.
- `--quant N` maior que o total de alunos válidos no CSV (ex: CSV tem 20 alunos e você pede `--quant 30`) → o programa avisa que só existem 20 e pergunta `Deseja gerar todos os 20? (S/N)`. Se responder `S`, gera os 20; se `N` (ou qualquer outra coisa), cancela sem gerar nada.
- Nenhuma quantidade informada → gera só o primeiro certificado, como atalho de teste rápido, e avisa isso no terminal.

Com `--as-one`, os certificados selecionados são gravados em um único arquivo
`output/generate-as-one/certificados.pdf`, com um certificado por página. Se o arquivo já
existir, um sufixo numérico será usado.

O programa:
- lê a única tabela CSV de `data/` automaticamente; se houver mais de uma,
  exige `--table=<nome-do-arquivo.csv>`;
- gera um PDF por aluno em `output/generate/{Curso}/Nome do Aluno-Curso.pdf` (uma pasta por curso — veja seção 3.1);
- imprime no terminal, aluno a aluno, sucesso (✅) ou falha (❌);
- ao final, imprime um **resumo**: quantas linhas do CSV foram descartadas
  na leitura, quantos certificados foram gerados com sucesso, quantas
  falhas na geração (com o motivo de cada uma), e quantos foram selecionados
  nesta execução vs. o total disponível no CSV.

Uma falha em um aluno **não interrompe** o processamento dos demais.

### 3.1 Organização da pasta de saída

Os certificados são organizados em uma subpasta por curso, e o nome do
arquivo inclui o curso (não só o nome do aluno) — isso evita que um aluno
que fez mais de um curso tenha um certificado sobrescrevendo o outro:

```
output/generate/
├── Fluência Inteligência Artificial/
│   ├── Ana Lima-Fluência Inteligência Artificial.pdf
│   └── João Silva-Fluência Inteligência Artificial.pdf
└── Letramento Digital e Produtividade/
    ├── Ana Lima-Letramento Digital e Produtividade.pdf
    └── João Silva-Letramento Digital e Produtividade.pdf
```

A pasta do curso é criada automaticamente na primeira vez que aquele curso
aparece. Se, por algum motivo, o mesmo aluno+curso já tiver um arquivo
gerado (ex.: linha duplicada no CSV), o programa acrescenta `(2)`, `(3)`
etc. ao nome do arquivo em vez de sobrescrever — nenhum certificado é
perdido silenciosamente.

### Formato esperado do CSV

O leitor aceita o layout da tabela CSV e mapeia os campos automaticamente,
mesmo que a ordem das colunas mude. A coluna `E-mail` é ignorada.

```csv
Nome;E-mail;Data de Conclusão;Curso;Carga Horária
Ana Lima;ana@example.com;6/30/26 22:25:30;Fluência Inteligência Artificial;8
```

- `Nome`, `Curso`, `Carga Horária` e `Data de Conclusão` são mapeados automaticamente.
- `E-mail` não é usado no momento.
- A ordem das colunas pode variar.
- O delimitador pode ser `;` ou `,`; o programa detecta automaticamente.
- `nome` e `curso` são obrigatórios (linha é descartada, com motivo
  registrado, se estiverem vazios).
- `dataConclusao` no formato `M/D/AA HH:MM:SS` (padrão de exportação do
  Microsoft Forms/Excel — mês primeiro). Só a data é usada; o horário é
  descartado. É convertida automaticamente para o formato por extenso em
  português (ex: `14 de julho de 2026`).
- O arquivo deve estar em UTF-8 (acentuação é tratada explicitamente).

---

## 4. Como trocar o template, o CSV ou as posições

Tudo isso fica em `src/config.js` — **não é necessário mexer no código** em
`src/*.js` para nenhum dos ajustes abaixo:

- **Trocar o template**: substitua `design/template/template.pdf` por um novo
  arquivo (mesmo nome) ou aponte `paths.template` para outro caminho.
- **Escolher a tabela**: use `--table=<nome-do-arquivo.csv>` quando houver mais
  de uma tabela em `data/`. Com apenas uma tabela, ela é escolhida
  automaticamente, independentemente do nome.
- **Mudar a posição do parágrafo, da linha de data ou da assinatura**:
  ajuste `x`, `y`, `maxWidth`, `fontSize`, `lineHeight` em
  `paragrafo`, `dataLinha` e `assinatura`. As coordenadas são em pontos PDF
  (origem no canto inferior esquerdo da página).
- **Mudar o texto do certificado**: edite `paragrafo.template`. Os
  placeholders `{nome}`, `{curso}` e `{cargaHoraria}` são substituídos pelos
  dados de cada aluno e sempre saem em negrito; o resto do texto sai em
  peso regular.
- **Mudar o bloco de assinatura** (nome/cargo, fixo para toda a turma):
  edite `assinatura.nome` e `assinatura.cargo`.

Depois de qualquer ajuste de posição, gere uma amostra reduzida e verifique
visualmente antes de gerar o lote completo.

---

## 5. Como adicionar/trocar a fonte

O projeto usa **Montserrat** (gratuita, Google Fonts) como padrão, em
`design/fonts/Montserrat-Regular.ttf` e `design/fonts/Montserrat-Bold.ttf`. Ela foi usada
como aproximação por não haver uma fonte oficial embutida no template
recebido.

Para trocar:
1. Coloque os arquivos `.ttf` (regular e negrito) em `design/fonts/`.
2. Aponte `paths.fonts.regular` e `paths.fonts.bold` em `src/config.js`
   para os novos arquivos.

Não é necessário nenhuma outra alteração — a fonte é embutida no PDF a cada
execução.

---

## 6. Execução completa

1. Confirme que a tabela escolhida em `data/` é a lista final e definitiva de aprovados.
2. Rode uma amostra pequena primeiro, ex. `npm run generate --quant=5`, e confira os PDFs.
3. Rode `npm run generate --all` para gerar todos.
4. Confira o resumo impresso no final: total processado, sucessos, falhas.
5. Abra uma amostra aleatória dos PDFs em `output/generate/` para checagem visual
   final (nome, curso, carga horária e data corretos; texto não sobreposto).
6. Se houver falhas no resumo, corrija a causa (campo no CSV, nome/curso
   muito longos, etc.) e rode `npm run generate --all` novamente — os PDFs
   de quem já deu certo recebem um sufixo `(2)` em vez de serem
   sobrescritos, então, se quiser reprocessar do zero, apague a pasta
  `output/` antes de rodar de novo.

Esse fluxo foi validado com um lote sintético de 212 alunos (nomes variados,
incluindo os casos-limite acima): 212/212 certificados gerados com sucesso
em cerca de 37s, sem falhas e sem sobreposição de texto na amostra
verificada visualmente.

---

## 7. Separação de certificados assinados em lote

Depois que os certificados individuais são gerados (seção 3), o fluxo hoje
é: juntar manualmente todos os PDFs num único arquivo e enviar esse arquivo
unificado para o Portal de Assinaturas Certisign, para assinatura em lote.
Depois de assinado, esse PDF único (dezenas ou centenas de páginas) precisa
voltar a virar um arquivo por aluno — é isso que os dois comandos abaixo
fazem, sem precisar abrir o PDF grande e recortar página por página na mão.

Os dois comandos leem o **texto de cada página** do PDF unificado e extraem
nome/curso a partir dele (usando o mesmo `paragrafo.template` do
`config.js`) — não dependem da ordem em que as páginas foram unidas
manualmente nem de numeração sequencial.

### 7.1 PDF de entrada criptografado (comum após o Certisign)

O PDF que volta do Portal de Assinaturas Certisign costuma estar
criptografado (AES, com senha de usuário vazia — abre normalmente em
qualquer leitor, sem pedir senha, mas o **conteúdo das páginas** está
cifrado). Por isso, antes de ler/recortar qualquer página, `separate` e
`separate-assinado` sempre passam o PDF de entrada por `qpdf --decrypt`
primeiro (gerando uma cópia temporária, removida automaticamente ao final
— o arquivo original em `--input` nunca é alterado). Isso é feito mesmo
que o PDF não esteja criptografado (nesse caso o `qpdf` só copia o
arquivo, sem custo relevante), então não é necessário saber de antemão se
o arquivo está protegido ou não.

Sem essa etapa, os PDFs individuais gerados abrem sem erro aparente na
hora de rodar o comando, mas aparecem **em branco** (ou com erro de
"stream corrompido") em qualquer leitor — o `pdf-lib` consegue abrir a
estrutura do arquivo criptografado (por isso a extração de nome/curso
funciona normalmente), mas não decripta o conteúdo visual da página ao
copiá-la para o arquivo de saída.

### `separate` — recorta só o certificado

```bash
npm run separate -- --input=<caminho-do-pdf-unificado> [--output=<pasta>]
```

- `--input` (obrigatório): o PDF unificado (ex.: já assinado pelo
  Certisign, ou ainda não).
- `--output` (opcional): pasta de destino. Padrão: `output/separate/`.
- Cada página vira um arquivo `Nome do Aluno-Curso.pdf`.

### `merge` — unifica certificados separados

```bash
npm run merge -- --input=<pasta-com-pdfs> [--output=<arquivo.pdf>]
```

- `--input` (obrigatório): pasta com os PDFs separados; subpastas também são
  pesquisadas.
- `--output` (opcional): arquivo PDF de destino. Padrão:
  `output/merge/certificados-merged.pdf`.
- Os arquivos são adicionados em ordem alfabética do caminho, preservando
  todas as páginas de cada PDF.

### `separate-assinado` — recorta o certificado + anexa protocolo e QR Code

```bash
npm run separate-assinado -- --input=<caminho-do-pdf-assinado> [--output=<pasta>]
```

- Mesmos parâmetros de `separate`. Padrão de saída:
  `output/separados-assinados/` (comando legado).
- Use este comando (em vez de `separate`) quando o PDF de entrada for o
  arquivo **já assinado** pelo Certisign, que tem duas páginas fixas no
  final (protocolo de assinatura e QR Code de verificação, comuns ao
  documento inteiro). Cada arquivo gerado sai com **3 páginas**: o
  certificado do aluno + essas duas páginas fixas, anexadas em todos os
  arquivos.
- Exige um PDF com no mínimo 3 páginas (1 certificado + protocolo + QR
  Code).

### Nomenclatura e duplicatas

Ambos os comandos nomeiam o arquivo de saída como `Nome do Aluno-Curso.pdf`.
Se duas páginas do PDF de entrada resultarem no mesmo par nome+curso (ex.:
duplicidade no merge manual, ou uma recertificação legítima), **nenhuma é
descartada nem sinalizada como erro** — ambas são gravadas, com sufixo
numérico: `Kaio Silva-Fluência Digital-1.pdf`, `Kaio Silva-Fluência
Digital-2.pdf`, na ordem em que aparecem no PDF de origem. Cabe a quem for
reenviar decidir se é um caso legítimo ou um erro de merge a corrigir.

Páginas cujo texto não bate com o `paragrafo.template` (ex.: uma página de
protocolo/QR Code incluída por engano em `separate`, ou um certificado fora
do padrão) não travam o lote — entram no resumo final como falha, com o
número da página, para revisão manual pontual.

### ⚠️ Limitação: verificação por upload não funciona nos arquivos separados

Os certificados individuais gerados por `separate-assinado` continuam
**verificáveis pelo código de verificação** impresso na página de protocolo
(a mesma página que já vai anexada em cada arquivo) — basta digitar esse
código no Portal de Assinaturas Certisign. Isso funciona normalmente, sem
nenhum trabalho adicional.

**O que não funciona:** a opção de verificação por **upload direto do
arquivo PDF** no site do Certisign. O "Hash do Documento" impresso no
protocolo foi calculado sobre o PDF unificado original (as 300+ páginas que
foram de fato enviadas para assinatura) — não sobre cada certificado
individual recortado depois. Ao subir um certificado individual, o hash não
vai bater, mesmo a assinatura sendo legítima.

Isso não é um bug corrigível no código daqui: o hash é gerado pelo Certisign
sobre o documento que foi efetivamente assinado, e não há como um recorte
posterior reproduzir esse mesmo hash. **Ao reenviar os certificados aos
alunos, oriente-os a verificar digitando o código de verificação — não
fazendo upload do arquivo.**

---

## 8. Solução de problemas

| Sintoma | Causa provável |
|---|---|
| `nenhuma tabela CSV encontrada` | A pasta `data/` não contém arquivos `.csv` |
| `há mais de uma tabela CSV` | Informe `--table=<nome-do-arquivo.csv>` no comando `generate` |
| `tabela não encontrada` | Confira o nome do arquivo `.csv` disponível em `data/` |
| Linha descartada: `campo obrigatório ausente` | `nome` ou `curso` vazio naquela linha do CSV |
| Linha descartada: `formato de data não reconhecido` | Coluna de data não está no formato `M/D/AA HH:MM:SS` |
| Falha: `parágrafo do certificado ficou com N linhas (máximo 5)` | Nome + curso desse aluno são longos demais para a área reservada — ver seção 6 |
| Falha: `ENOENT ... template.pdf` | `design/template/template.pdf` não existe ou `paths.template` está errado |
| Acentos quebrados no PDF | Confirme que o CSV está salvo em UTF-8 |
| `Unknown command: "generate"` | Faltou o `run`: use `npm run generate ...`, não `npm generate ...` |
| Erro: `Não é possível usar --quant e --all ao mesmo tempo` | Use só uma das duas flags por execução |
| Erro: `Quantidade inválida: "..."` | `--quant` precisa ser um número inteiro maior que zero |
| Pergunta `Deseja gerar todos os N?` não aparece / trava | Certifique-se de rodar num terminal interativo (não em um script sem stdin) |
| `separate`/`separate-assinado`: `--input=<caminho.pdf> é obrigatório` | Rode com `--input=<caminho>` apontando para o PDF unificado |
| `separate`/`separate-assinado`: `arquivo de entrada não é um PDF válido` | O caminho em `--input` não é um PDF de verdade (ex.: arquivo renomeado) ou está corrompido |
| `separate`/`separate-assinado`: `--output aponta para um arquivo já existente, não uma pasta` | Aponte `--output` para uma pasta (ela é criada automaticamente se não existir), não para um arquivo |
| `separate-assinado`: `PDF precisa ter no mínimo 3 páginas` | O PDF de entrada precisa ter certificado(s) + protocolo + QR Code; se ainda não foi assinado no Certisign, use `separate` em vez de `separate-assinado` |
| `separate`/`separate-assinado`: `comando 'qpdf' não encontrado no sistema` | Instale o binário `qpdf` (não é pacote npm) — ver seção 1 |
| Certificados gerados por `separate`/`separate-assinado` abrem em branco / erro de stream corrompido | Sintoma do bug corrigido na Etapa 7 — confirme que está usando a versão atual do código (com `src/pdfDecrypt.js`) e que `qpdf` está instalado |
| Página reportada como falha no resumo do `separate`/`separate-assinado` | O texto dessa página não bateu com `paragrafo.template` (ex.: página de protocolo/QR incluída sem querer no meio dos certificados, ou certificado fora do padrão) — revisar manualmente |