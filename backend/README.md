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

Pré-requisitos: Node.js 18 ou superior e pnpm. Este projeto faz parte do
workspace pnpm da raiz do repositório (com `frontend/` e `packages/*`):
instale tudo de uma vez, **na raiz**:

```bash
pnpm install
pnpm build:packages   # compila os pacotes compartilhados (packages/*) usados pela API
```

Isso instala as dependências do projeto: `pdf-lib` (desenho e recorte do
PDF), `@pdf-lib/fontkit` (embutir fontes TrueType), `csv-parser` (leitura
do CSV) e `pdf-parse` (extração de texto, usada por `separate` — ver
seção 7), além de `typescript` e `@types/node` como dependências de
desenvolvimento (o projeto é escrito em TypeScript — ver seção 1.1).

**Pré-requisito adicional para `separate`:** o binário `qpdf` precisa
estar instalado no sistema (não é um pacote npm). É usado para remover a
criptografia do PDF assinado pelo Certisign antes de recortar as páginas —
ver seção 7.1.

```bash
# Ubuntu/Debian
apt install qpdf
# macOS
brew install qpdf
# Windows: instalador em https://qpdf.sourceforge.io
```

Sem `qpdf` instalado, `generate` continua funcionando normalmente — só
`separate` exige o binário, e falha com uma mensagem clara (não um stack
trace) se ele não for encontrado.

### 1.1 TypeScript — compilação

O código-fonte fica em `src/*.ts` e é compilado para `dist/*.js` antes de
rodar (pasta ignorada pelo Git, gerada localmente). Isso é automático:
cada script do `package.json` (`generate`, `merge`, `separate`,
`separate-signed`, `reset`) já roda `tsc` antes de executar o comando —
não é preciso lembrar de compilar manualmente.

```bash
# roda a checagem de tipos sem gerar arquivos (útil em CI ou antes de commitar)
pnpm typecheck

# compila manualmente (gera/atualiza dist/), se quiser rodar node dist/*.js direto
pnpm build
```

---

## 2. Estrutura de pastas

```
certificate-generator/
├── data/                    # tabelas CSV de alunos
├── design/
│   ├── fonts/                # Fontes .ttf (regular e negrito)
│   └── template/              # template.pdf (e template.png, plano B)
├── output/                    # resultados gerados, ignorados pelo Git
├── dist/                       # JS compilado a partir de src/, ignorado pelo Git (gerado por `pnpm build`)
├── src/
│   ├── types.ts                 # tipos compartilhados (Student, CertificateEntry, etc.)
│   ├── config.ts               # posições, textos, caminhos — editar aqui, não no código
│   ├── cliArgs.ts              # parser de argumentos de linha de comando, compartilhado por todos os comandos
│   ├── utils.ts                 # utilitários de arquivo (sanitizar nome, garantir pasta), compartilhados por todos os comandos
│   ├── csvReader.ts             # leitura/validação do CSV + formatação de data
│   ├── certificateGenerator.ts  # certificados das ferramentas sem banco, pelo motor de templates (template padrão)
│   ├── generate.ts               # comando `generate`: lê CSV → gera PDFs → resumo final
│   ├── certificateReader.ts      # extrai nome/curso do texto de cada página de um PDF unificado
│   ├── certificateWriter.ts      # resolve nomes de arquivo e grava/une páginas de PDF
│   ├── pdfDecrypt.ts             # remove a criptografia do PDF assinado pelo Certisign (via qpdf)
│   ├── separate.ts               # comando `separate` (e `separate --signed`)
│   ├── merge.ts                   # comando `merge`
│   ├── reset.ts                   # comando `reset`
│   ├── seed.ts                    # comando `seed`: carga inicial de listas e cursos
│   ├── studentAttributes.ts       # normalização de cidade, UF, telefone, nascimento, gênero, escolaridade
│   ├── catalog/                   # cadastros (M4): listas, cursos, edições, alunos — rotas em routes.ts
│   ├── imports/                   # importação persistida (M5): leitura CSV/.xlsx, regra de quem recebe, análise e gravação
│   ├── templates/                 # templates (M6): desenhista PDF, template padrão, API, imagens/fontes, carga `seed:templates`
│   └── legacy/                    # gerador antigo, guardado só como referência do teste de regressão visual
├── tsconfig.json               # configuração do compilador TypeScript
└── README.md
```

---

## 3. Uso básico

1. Coloque a tabela CSV final de alunos aprovados em `data/`.
2. Confira se `design/template/template.pdf` é o template mais atual.
3. Rode um dos comandos abaixo, conforme quantos certificados você quer gerar.

### Quantos certificados gerar

Os comandos abaixo rodam dentro de `backend/` (ou, da raiz, com
`pnpm --filter backend <comando>`). Os argumentos vão direto para o script:

```bash
# gera N certificados (os N primeiros alunos válidos da tabela, na ordem do arquivo)
pnpm generate --count=5
# ou:
pnpm generate --count 5

# gera todos os certificados do CSV
pnpm generate --all

# gera os certificados selecionados em um único PDF, um por página
pnpm generate --all --as-one

# quando houver mais de uma tabela em data/, escolha pelo nome do arquivo
pnpm generate --table=turma-agosto.csv --all

# sem informar nada: atalho para --count 1 (gera só o primeiro, útil pra testar)
pnpm generate
```

**Validações:**
- `--count` e `--all` juntos → erro, pede pra escolher só um.
- `--count` não numérico, zero ou negativo (ex: `--count abc`, `--count 0`) → erro explicando o formato esperado.
- `--count N` maior que o total de alunos válidos no CSV (ex: CSV tem 20 alunos e você pede `--count 30`) → o programa avisa que só existem 20 e pergunta `Generate all 20? (S/N)`. Se responder `S`, gera os 20; se `N` (ou qualquer outra coisa), cancela sem gerar nada.
- Nenhuma quantidade informada → gera só o primeiro certificado, como atalho de teste rápido, e avisa isso no terminal.

Com `--as-one`, os certificados selecionados são gravados em um único arquivo
`output/generate-as-one/certificates.pdf`, com um certificado por página. Se o arquivo já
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
- A data de conclusão no formato `M/D/AA HH:MM:SS` (padrão de exportação do
  Microsoft Forms/Excel — mês primeiro). Só a data é usada; o horário é
  descartado. É convertida automaticamente para o formato por extenso em
  português (ex: `14 de julho de 2026`).
- O arquivo deve estar em UTF-8 (acentuação é tratada explicitamente).
- Um arquivo de exemplo está disponível em `data/sample-students.csv`.

---

## 4. Como trocar o template, o CSV ou as posições

> **Desde o M6** o certificado é desenhado pelo motor de templates
> (`packages/template-engine`): o que está em `config.ts` vira o template
> "Certificado padrão Multiverso" (`src/templates/defaultTemplate.ts`). As
> ferramentas sem banco (`generate`, "Emitir certificados") montam esse
> template direto do `config.ts`; a emissão oficial usa a versão publicada
> no banco (carga `pnpm --filter backend seed:templates`), que **não** muda
> quando o `config.ts` muda — lá a troca é feita publicando outra versão do
> template (editor no M9).

Para as ferramentas sem banco, tudo isso fica em `src/config.ts` — **não é necessário mexer no código** em
`src/*.ts` para nenhum dos ajustes abaixo:

- **Trocar o template**: substitua `design/template/template.pdf` por um novo
  arquivo (mesmo nome) ou aponte `paths.template` para outro caminho.
- **Escolher a tabela**: use `--table=<nome-do-arquivo.csv>` quando houver mais
  de uma tabela em `data/`. Com apenas uma tabela, ela é escolhida
  automaticamente, independentemente do nome.
- **Mudar a posição do parágrafo, da linha de data ou da assinatura**:
  ajuste `x`, `y`, `maxWidth`, `fontSize`, `lineHeight` em
  `paragraph`, `dateLine` e `signature`. As coordenadas são em pontos PDF
  (origem no canto inferior esquerdo da página).
- **Mudar o texto do certificado**: edite `paragraph.template`. Os
  placeholders `{name}`, `{course}` e `{hours}` são substituídos pelos
  dados de cada aluno e sempre saem em negrito; o resto do texto sai em
  peso regular.
- **Mudar o bloco de assinatura** (nome/cargo, fixo para toda a turma):
  edite `signature.name` e `signature.role`.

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
2. Aponte `paths.fonts.regular` e `paths.fonts.bold` em `src/config.ts`
   para os novos arquivos.

Não é necessário nenhuma outra alteração — a fonte é embutida no PDF a cada
execução.

---

## 6. Execução completa

1. Confirme que a tabela escolhida em `data/` é a lista final e definitiva de aprovados.
2. Rode uma amostra pequena primeiro, ex. `pnpm generate --count=5`, e confira os PDFs.
3. Rode `pnpm generate --all` para gerar todos.
4. Confira o resumo impresso no final: total processado, sucessos, falhas.
5. Abra uma amostra aleatória dos PDFs em `output/generate/` para checagem visual
   final (nome, curso, carga horária e data corretos; texto não sobreposto).
6. Se houver falhas no resumo, corrija a causa (campo no CSV, nome/curso
   muito longos, etc.) e rode `pnpm generate --all` novamente — os PDFs
   de quem já deu certo recebem um sufixo `(2)` em vez de serem
   sobrescritos, então, se quiser reprocessar do zero, rode `pnpm reset`
   (ou apague a pasta `output/` manualmente) antes de rodar de novo.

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
voltar a virar um arquivo por aluno — é isso que o comando `separate`
(nos seus dois modos, abaixo) faz, sem precisar abrir o PDF grande e
recortar página por página na mão.

Os dois modos leem o **texto de cada página** do PDF unificado e extraem
nome/curso a partir dele (usando o mesmo `paragraph.template` do
`config.ts`) — não dependem da ordem em que as páginas foram unidas
manualmente nem de numeração sequencial.

### 7.1 PDF de entrada criptografado (comum após o Certisign)

O PDF que volta do Portal de Assinaturas Certisign costuma estar
criptografado (AES, com senha de usuário vazia — abre normalmente em
qualquer leitor, sem pedir senha, mas o **conteúdo das páginas** está
cifrado). Por isso, antes de ler/recortar qualquer página, `separate`
sempre passa o PDF de entrada por `qpdf --decrypt` primeiro (gerando uma
cópia temporária, removida automaticamente ao final — o arquivo original em
`--input` nunca é alterado). Isso é feito mesmo que o PDF não esteja
criptografado (nesse caso o `qpdf` só copia o arquivo, sem custo relevante),
então não é necessário saber de antemão se o arquivo está protegido ou não.

Sem essa etapa, os PDFs individuais gerados abrem sem erro aparente na
hora de rodar o comando, mas aparecem **em branco** (ou com erro de
"stream corrompido") em qualquer leitor — o `pdf-lib` consegue abrir a
estrutura do arquivo criptografado (por isso a extração de nome/curso
funciona normalmente), mas não decripta o conteúdo visual da página ao
copiá-la para o arquivo de saída.

### `separate` — recorta só o certificado

```bash
pnpm separate --input=<caminho-do-pdf-unificado> [--output=<pasta>]
```

- `--input` (obrigatório): o PDF unificado (ex.: já assinado pelo
  Certisign, ou ainda não).
- `--output` (opcional): pasta de destino. Padrão: `output/separate/`.
- Cada página vira um arquivo `Nome do Aluno-Curso.pdf`.

### `merge` — unifica certificados separados

```bash
pnpm merge --input=<pasta-com-pdfs> [--output=<arquivo.pdf>]
```

- `--input` (obrigatório): pasta com os PDFs separados; subpastas também são
  pesquisadas.
- `--output` (opcional): arquivo PDF de destino. Padrão:
  `output/merge/certificates-merged.pdf`.
- Os arquivos são adicionados em ordem alfabética do caminho, preservando
  todas as páginas de cada PDF.

### `separate --signed` — recorta o certificado + anexa protocolo e QR Code

```bash
pnpm separate-signed --input=<caminho-do-pdf-assinado> [--output=<pasta>]
```

- Mesmos parâmetros de `separate`, com a flag `--signed` ativada (o script
  `separate-signed` do `package.json` já inclui essa flag). Padrão de
  saída: `output/separate-signed/`.
- Use este modo (em vez do `separate` simples) quando o PDF de entrada for
  o arquivo **já assinado** pelo Certisign, que termina com o **bloco do
  Certisign** (protocolo de assinatura + QR Code de verificação, comuns ao
  documento inteiro). Cada arquivo gerado sai com o certificado do aluno +
  esse bloco, anexado em todos os arquivos.
- O bloco tem **tamanho variável** (cresce com o número de assinaturas) e é
  detectado pelo texto: da primeira página com "PROTOCOLO DE ASSINATURA"
  até o fim. Sem esse texto, o comando para com uma mensagem clara.

### Nomenclatura e duplicatas

Os dois modos de `separate` nomeiam o arquivo de saída como
`Nome do Aluno-Curso.pdf`. Se duas páginas do PDF de entrada resultarem no
mesmo par nome+curso (ex.: duplicidade no merge manual, ou uma
recertificação legítima), **nenhuma é descartada nem sinalizada como
erro** — ambas são gravadas, com sufixo numérico: `Kaio Silva-Fluência
Digital-1.pdf`, `Kaio Silva-Fluência Digital-2.pdf`, na ordem em que
aparecem no PDF de origem. Cabe a quem for reenviar decidir se é um caso
legítimo ou um erro de merge a corrigir.

Páginas cujo texto não bate com o `paragraph.template` (ex.: uma página de
protocolo/QR Code incluída por engano no `separate` sem `--signed`, ou um
certificado fora do padrão) não travam o lote — entram no resumo final como
falha, com o número da página, para revisão manual pontual.

### ⚠️ Limitação: verificação por upload não funciona nos arquivos separados

Os certificados individuais gerados por `separate --signed` continuam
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

## 8. Interface web (API HTTP)

Além dos comandos de terminal, o fluxo completo pode ser feito pela
interface web (pasta `frontend/` do repositório). A interface conversa
com uma API HTTP deste projeto (`src/server.ts`), que reaproveita os
mesmos módulos de geração/leitura/recorte de PDF.

```bash
# na raiz do repositório:
pnpm dev:api         # compila os pacotes e sobe a API em http://localhost:4000
pnpm dev:web         # em outro terminal: interface em http://localhost:3000
```

A API precisa do **Supabase** (banco, login e armazenamento de arquivos):
copie `backend/.env.example` para `backend/.env` e preencha. Sem as
variáveis obrigatórias ela não sobe e diz o que falta. Passo a passo em
[docs/banco-de-dados/plano-implementacao.md](../docs/banco-de-dados/plano-implementacao.md),
fase 1. `qpdf` continua sendo necessário para separar PDFs assinados e
para unir PDFs.

**Login.** Toda rota, menos `/api/health`, exige
`Authorization: Bearer <access token do Supabase>` (`src/auth.ts`). A cada
requisição a API valida o token no Supabase Auth, carrega `profiles`
(usuário desativado → 403), recusa sessões com mais de `SESSION_MAX_HOURS`
desde o login e aplica a verificação em duas etapas: quem tem 2FA precisa
da sessão em `aal2`; o owner precisa ter 2FA. As respostas de erro trazem
um `code` (`unauthenticated`, `session_expired`, `inactive`,
`mfa_required`, `mfa_enroll_required`, `forbidden`…) para a interface
reagir. Erros de regras do banco (unicidade, triggers) são traduzidos em
`src/dbErrors.ts`.

**Trabalhos em partes** (`src/jobs/`, [arquitetura §1](../docs/arquitetura/design.md)).
Gerar, separar e agrupar são divididos em partes. O navegador cria o
trabalho, envia as partes uma por vez e pede para juntar. O estado fica em
`processing_jobs`, e os arquivos ficam no bucket `tool-outputs`, em
`jobs/{id}/` (entradas, partes e resultado). Cada parte tem até 3
tentativas; depois o trabalho fica `failed` e `retry` refaz só o que
faltou. Uma rotina, ao subir e depois a cada 24 h, apaga os arquivos de
trabalhos com mais de `JOB_RETENTION_DAYS` dias.

| Variável de ambiente | Padrão | Uso |
|---|---|---|
| `SUPABASE_URL` | — (obrigatória) | Endereço do projeto Supabase |
| `SUPABASE_SERVICE_ROLE_KEY` | — (obrigatória, segredo) | Auth e Storage |
| `DATABASE_URL` | — (obrigatória, segredo) | Postgres (pooler em modo transação) |
| `PORT` | `4000` | Porta da API |
| `MAX_UPLOAD_MB` | `200` | Tamanho máximo de cada arquivo enviado |
| `JOB_CHUNK_GENERATE` / `_SPLIT` / `_MERGE` / `_BULK` | `25` / `50` / `10` / `50` | Certificados, páginas, arquivos e certificados do download em massa por parte |
| `SESSION_MAX_HOURS` | `12` | Sessão expira N horas após o login |
| `RATE_LIMIT_PER_MINUTE` | `300` | Requisições por usuário por minuto |
| `JOB_RETENTION_DAYS` | `7` | Por quantos dias os arquivos de um trabalho ficam guardados |
| `BATCH_STALE_DAYS` | `7` | Tela inicial: lote aguardando assinatura há mais de N dias aparece como atrasado |
| `APP_URL` | — | Endereço da interface web, para onde vai o link do convite (`APP_URL/recuperar-senha`); sem ela, a origem do navegador do owner. Precisa estar nas Redirect URLs do Supabase Auth |

| Rota | O que faz |
|---|---|
| `GET /api/health` | Público; responde `{ ok: true }` |
| `GET /api/me` | Usuário logado (nome, nível, situação do 2FA). Responde mesmo com o 2FA pendente |
| `PATCH /api/me` (JSON `{ name }`) | Muda o próprio nome (registrado no audit log) |
| `POST /api/csv/analyze` (multipart `file`) | Lê o CSV e devolve os alunos, linhas descartadas e alunos cujo texto não cabe no certificado |
| `POST /api/certificates/preview` (JSON `{ student }`) | Devolve o PDF de um certificado, para prévia |
| `POST /api/jobs/generate` (JSON `{ students, format: "merged" \| "zip" }`) | Cria o trabalho do gerador |
| `POST /api/jobs/split` (multipart `file`, `config` JSON) | Cria o trabalho do separador (configuração: tipos em `packages/page-planner`) |
| `POST /api/jobs/merge` (multipart `files`, `order` JSON, `fileName`) | Cria o trabalho do agrupador (`order` = índices dos arquivos; repetir = duplicar) |
| `POST /api/jobs/:id/parts/:n` | Processa a parte `n` (a partir de 0) |
| `POST /api/jobs/:id/assemble` | Junta as partes; o resultado traz o resumo e `download` (link assinado, 1 h) |
| `GET /api/jobs/:id` | Progresso (`partsDone`/`partsTotal`, `nextPart`) e resultado |
| `POST /api/jobs/:id/retry` · `/cancel` | Retoma um trabalho que falhou · cancela e apaga os arquivos |
| `GET /api/lists` | As três listas gerenciadas (origens, programas, áreas), com o nº de cursos de cada item |
| `POST /api/lists/:kind` · `PATCH /api/lists/:kind/:id` | **Owner.** `kind` = `sources` \| `programs` \| `areas`. Cria; renomeia ou desativa/reativa (`{ name?, active? }`) |
| `GET /api/courses` | Cursos com contadores. Filtros: `q`, `source`, `program`, `area`, `level`, `modality`, `tag`, `status` (`active`/`inactive`) |
| `POST /api/courses` · `GET`/`PATCH /api/courses/:id` | Cria, lê, edita (atributos, `active`). Mudar `defaultHours` de um curso existente: **owner** |
| `GET`/`POST /api/courses/:id/editions` | Edições do curso (mais recente primeiro) · cria (modalidade padrão do curso se omitida) |
| `GET`/`PATCH /api/editions/:id` · `POST …/close` · `…/reopen` | Lê, edita, encerra e reabre uma edição |
| `GET /api/students` | Busca por nome (sem acento, também apelidos) ou e-mail; filtros `course`, `edition`; `page`/`pageSize` |
| `GET`/`PATCH /api/students/:id` | Perfil (apelidos, certificados) · corrige nome, e-mail e atributos; renomear para o nome de outro aluno vira o homônimo seguinte, com aviso |

Toda alteração de cadastro fica no audit log (telefone e nascimento só
como “alterado”). **Carga inicial:** `pnpm --filter backend seed` cria as
listas e os cursos que aparecem nos CSVs atuais. Pode rodar de novo: o que
já existe não é tocado.

**Templates (M6):**

| Rota | O que faz |
|---|---|
| `GET`/`POST /api/templates` | Lista (`?archived=1`: arquivados) · cria (`{ name, description?, document?, courseId? }`; sem documento = A4 paisagem em branco) |
| `GET`/`PATCH /api/templates/:id` | Detalhe com o rascunho · salva nome, descrição e/ou documento. Documento exige `revision` (a que foi aberta); revisão antiga → **409** `draft_conflict`, a menos que `force: true` |
| `POST /api/templates/:id/check` | Verificações de publicação sem publicar: `{ errors, warnings, courses }` |
| `POST /api/templates/:id/publish` | Cria a versão n+1 (`{ notes?, revision? }`). Bloqueios → **422** `publish_blocked` com `problems` (falta `{nome}`, variável inexistente ou circular, fonte/variação ausente, imagem ausente). Avisos (caixa que estoura com nomes longos) voltam em `warnings` |
| `GET /api/templates/:id/versions[/:versionId]` · `POST …/restore/:versionId` | Histórico · documento de uma versão · copia a versão para o rascunho |
| `POST /api/templates/:id/duplicate` · `…/archive` · `…/unarchive` | Cópia independente (`{ name?, versionId?, courseId? }`) · arquivar/desarquivar (arquivado não é editado nem escolhido) |
| `POST /api/templates/preview` | PDF de prévia: `document` (rascunho) ou `templateId` (+`versionId`); com `certificateId` (aluno real) ou dados de exemplo (`values`, `row`). Problemas no cabeçalho `X-Certificate-Problems` |
| `PUT /api/courses/:id/template` · `PUT /api/editions/:id/template` | `{ templateId \| null }`. A edição com template próprio substitui o do curso |
| `GET`/`POST /api/template-assets` · `GET …/:id` · `GET …/:id/url` · `GET …/:id/file` | Imagens (PNG/JPG) e fundos (PDF, guarda a 1ª página), até 15 MB, mesmo arquivo = mesmo asset · um asset · link assinado · o arquivo pela API (usado pelo editor) |
| `GET`/`POST /api/fonts` · `PATCH /api/fonts/:id` · `GET …/:id/files` | Famílias (`?all=1` inclui desativadas) · envio multipart `family` + `regular` (obrigatória), `bold`, `italic`, `boldItalic` (.ttf/.otf conferidos) · `{ active }` · links assinados das variações · `GET …/:id/files/:variant` devolve o arquivo da variação (`regular`, `bold`, `italic`, `boldItalic`) |

Publicar, restaurar, duplicar, arquivar, vincular a curso/edição e enviar
fonte ou imagem ficam no audit log. **Carga do template padrão:**
`pnpm --filter backend seed:templates` envia as fontes fixas e o
`template.pdf` para o bucket `template-assets`, cria e publica o
"Certificado padrão Multiverso" e o vincula aos cursos sem template (pode
rodar de novo; rode depois do `seed`). Curso criado depois já nasce com o
template padrão.

**Lotes de assinatura (M7):**

| Rota | O que faz |
|---|---|
| `GET /api/signing-batches/candidates` | Certificados pendentes por edição, com o template de cada uma e o problema que impede emitir (sem template, template nunca publicado) |
| `POST /api/signing-batches` | `{ certificateIds, notes? }` (até 500, pode misturar cursos). Trava os certificados, dá o número de registro (quem já tinha mantém), congela nome, carga, datas e variáveis impressas, versão do template e páginas. Algum certificado com problema → **422** `batch_blocked` com `problems` e nada é criado. Responde `{ batch, job }`: o trabalho que gera o PDF |
| `GET /api/signing-batches` (`?status=`) · `GET …/:id` | Lista · detalhe com os certificados na ordem das páginas e os trabalhos (`jobs.generation`, `jobs.signedReturn`) |
| `POST /api/signing-batches/:id/pdf` · `GET …/:id/merged` | Retoma (ou recomeça) a geração do PDF · link do PDF para assinar (`lote-N.pdf`) |
| `POST /api/signing-batches/:id/signed` (multipart `file`) | Retorno do Certisign: decripta, confere as páginas finais (a 1ª com "PROTOCOLO DE ASSINATURA") e o nome em cada certificado. Divergência → **422** `signed_mismatch` com `problems`, nada gravado. Senão cria o trabalho que separa (`signed/{id}.pdf` = páginas do aluno + páginas do Certisign) e, ao juntar, marca tudo como assinado |
| `POST /api/signing-batches/:id/cancel` | **Owner.** `{ reason }`. Certificados voltam a pendentes mantendo o número de registro |
| `GET /api/signing-batches/:id/certificates/:certificateId/signed` | Link do certificado assinado |
| `GET /api/dashboards/courses` | Dashboard de cursos (M11): totais, status, horas certificadas, tempo até assinar, por mês, por curso (com meta anual × realizado), por edição (meta, inscritos, taxa de conclusão) e distribuição por origem, programa, área, nível, modalidade e cidade. Filtros: `from`, `to` (data de conclusão; padrão = ano corrente; vazio = sem limite), `course`, `edition`, `source`, `program`, `area`, `level`, `modality` |
| `GET /api/dashboards/students` | Dashboard de alunos (mesmos filtros): totais, novos por mês (primeiro certificado), mais de um curso, com pendente, ranking de horas, cursos mais feitos, UF, cidade, faixa etária, gênero e escolaridade (`key: null` = não informado). Só agregados |
| `GET /api/home` | Pendências da tela inicial: lotes aguardando assinatura há mais de `BATCH_STALE_DAYS` dias, pendentes por edição, importações dos últimos 30 dias com linhas que não receberam ou decisões manuais, edições abertas com o período encerrado |
| `GET /api/editions/:id/report` | Relatório da edição em PDF (layout fixo: capa com dados e indicadores + lista dos alunos). Registrado no audit log (`edition.report`) |
| `GET /api/users` | **Owner.** Usuários: nível, ativo, convite pendente, 2FA, último acesso e última ação |
| `POST /api/users` | **Owner.** `{ name, email, role? }` — convida pelo Supabase Auth (link para `APP_URL/recuperar-senha`); e-mail repetido → **409** `email_exists` |
| `PATCH /api/users/:id` | **Owner.** `{ role?, active? }` — muda o nível, desativa (API recusa na hora + login bloqueado) ou reativa. A própria conta → **409** `self`; nunca fica sem owner ativo. Falha no Supabase Auth depois do banco gravado → `warning` na resposta |
| `GET /api/audit-log` | **Owner.** Registro de ações. Filtros: `actor` (id ou `system`), `action`, `entity`, `entityId`, `from`, `to` (dia em Brasília), `q` (texto nos detalhes), `page`, `pageSize`. Cada entrada traz rótulo, quem fez e o nome atual do item |
| `GET /api/audit-log/facets` · `GET /api/audit-log/export?format=csv\|xlsx` | **Owner.** Opções dos filtros · exportação com os mesmos filtros (auditada, `audit_log.export`) |
| `GET /api/deleted` | **Owner.** Itens excluídos. Filtros: `kind` (`student`/`course`/`edition`), `q`, `by`, `from`, `to`, `page`; traz `counts` por tipo e `deleters` |

Os trabalhos de lote podem ser tocados por qualquer usuário logado, não
têm `retry` nem `cancel`: falha definitiva na geração cancela o lote
sozinho (fica no audit log); falha no retorno apaga o que foi enviado e o
PDF pode ser reenviado. Arquivos no bucket `certificates`:
`batches/{id}/merged.pdf`, `batches/{id}/signed-source.pdf` e
`signed/{certificado}.pdf`.

Os testes (`pnpm test`) rodam a API de verdade sobre um Postgres em
memória (PGlite) com as migrations reais e um Storage em memória. Não
precisam do Supabase.

CSVs salvos pelo Excel em Windows-1252 (em vez de UTF-8) são detectados
e lidos corretamente pela API.

## 9. Solução de problemas

| Sintoma | Causa provável |
|---|---|
| `no CSV table found` | A pasta `data/` não contém arquivos `.csv` |
| `there is more than one CSV table` | Informe `--table=<nome-do-arquivo.csv>` no comando `generate` |
| `table not found` | Confira o nome do arquivo `.csv` disponível em `data/` |
| Linha descartada: `missing required field` | `name` ou `course` vazio naquela linha do CSV |
| Linha descartada: `formato de data não reconhecido` | Coluna de data não está no formato `M/D/AA HH:MM:SS` |
| Falha: `o parágrafo do certificado ficou com N linhas (máximo 5)` | Nome + curso desse aluno são longos demais para a área reservada — ver seção 6 |
| Falha: `ENOENT ... template.pdf` | `design/template/template.pdf` não existe ou `paths.template` está errado |
| Acentos quebrados no PDF | Confirme que o CSV está salvo em UTF-8 |
| Erro: `Cannot use --count and --all at the same time` | Use só uma das duas flags por execução |
| Erro: `Invalid count: "..."` | `--count` precisa ser um número inteiro maior que zero |
| Pergunta `Generate all N?` não aparece / trava | Certifique-se de rodar num terminal interativo (não em um script sem stdin) |
| `separate`: `--input=<path.pdf> is required` | Rode com `--input=<caminho>` apontando para o PDF unificado |
| `separate`: `input PDF file not found` / `is not a valid PDF` | O caminho em `--input` não é um PDF de verdade (ex.: arquivo renomeado) ou está corrompido |
| `separate`: `--output points to a file that already exists, not a folder` | Aponte `--output` para uma pasta (ela é criada automaticamente se não existir), não para um arquivo |
| `separate --signed`: `Certisign block not found` | Nenhuma página com "PROTOCOLO DE ASSINATURA": se o PDF ainda não foi assinado no Certisign, use `separate` sem `--signed` |
| `separate`: `'qpdf' command not found on the system` | Instale o binário `qpdf` (não é pacote npm) — ver seção 1 |
| Certificados gerados por `separate` abrem em branco / erro de stream corrompido | Sintoma do bug corrigido na Etapa 7 — confirme que está usando a versão atual do código (com `src/pdfDecrypt.ts`) e que `qpdf` está instalado |
| Página reportada como falha no resumo do `separate` | O texto dessa página não bateu com `paragraph.template` (ex.: página de protocolo/QR incluída sem querer no meio dos certificados, ou certificado fora do padrão) — revisar manualmente |
