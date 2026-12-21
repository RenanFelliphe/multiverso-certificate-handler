# Design — Banco de dados (Supabase)

| | |
|---|---|
| **Status** | Schema escrito e validado; ainda não aplicado no Supabase |
| **Migrations** | [`20261221120000_initial_schema.sql`](../../prisma/migrations/20261221120000_initial_schema.sql) · [`20261221130000_courses_editions_tools.sql`](../../prisma/migrations/20261221130000_courses_editions_tools.sql) (edições, atributos, listas, apelidos, ferramentas — detalhes em [cursos-alunos-dashboards](../cursos-alunos-dashboards/design.md) e [ferramentas-pdf](../ferramentas-pdf/design.md)) · [`20261222120000_import_selection.sql`](../../prisma/migrations/20261222120000_import_selection.sql) (regra de seleção salva no curso, seleção registrada na importação) |
| **Plano de implementação** | [`plano-implementacao.md`](plano-implementacao.md) · ordem geral no [roteiro](../roteiro.md) |
| **Relacionados** | [Arquitetura](../arquitetura/design.md) (partes, exclusão reversível, login) · [Navegação](../navegacao.md) |
| **Última atualização** | 21/12/2026 |

---

## 1. Contexto

Hoje o sistema é **sem estado**: cada execução lê um CSV, gera PDFs e
esquece tudo. Não há como saber quem já recebeu certificado, qual PDF
foi para assinatura, nem baixar de novo um certificado emitido no mês
passado. A separação do PDF assinado depende de ler o nome/curso no
texto de cada página.

O banco passa a **acompanhar cada certificado ao longo do fluxo**:

```
CSV importado → certificado pendente → lote de assinatura (PDF único)
             → PDF assinado devolvido → certificado final guardado
```

## 2. Objetivos

1. Guardar alunos, cursos, importações, lotes de assinatura e certificados.
2. Impedir certificado duplicado (mesmo aluno na mesma **edição** do curso).
3. Guardar os PDFs que importam: o PDF único enviado ao Certisign, o PDF
   assinado devolvido e o certificado final de cada aluno.
4. Separar o PDF assinado com base no **mapa de páginas do lote** (o
   sistema sabe o que colocou em cada página), e não só lendo o texto.
5. Login com dois níveis de acesso (**owner** e **admin**) e registro das
   ações importantes.
6. Preparar a verificação pública (código por certificado), sem criar a
   página de validação agora.

## 3. Fora do escopo (nesta fase)

- Envio de certificados por e-mail.
- Página pública de validação (o código já existe, a página não).
- Impressão do código de verificação no PDF (o template não muda agora).
- Editor de templates (feature seguinte; ver §14).
- Guardar o PDF **sem assinatura** de cada aluno — ele é regenerável a
  partir dos dados a qualquer momento.

## 4. Arquitetura

```
 Navegador ──► Next.js (frontend/) ──/api/*──► API Node (backend/) ──► Supabase
                    │                                  │                ├─ Postgres
                    └── Supabase Auth (login) ◄────────┘ valida o token ├─ Storage
                                                                        └─ Auth
```

- **Só a API acessa dados e arquivos**, com a chave `service_role`.
- O navegador usa a chave pública (`anon`) **apenas para login** (Supabase
  Auth). Todas as tabelas têm RLS ligado e **nenhuma policy**: mesmo com
  a chave pública, ninguém lê ou escreve dados direto.
- Cada requisição à API leva o token de sessão (`Authorization: Bearer`);
  a API valida o token, carrega o `profile` e confere o nível de acesso.
- Por que não acessar o Supabase direto do navegador com RLS? As regras
  de negócio (congelar texto, lote, separação, auditoria) já vivem na
  API e envolvem PDF; centralizar evita duplicar regras em policies.

## 5. Modelo de dados

```
profiles ─┐
          │ created_by / imported_by / canceled_by / actor_id
courses ──┼──< certificates >── students
imports ──┘         │
                    └──> signing_batches
audit_log
```

### 5.1 `profiles`
Um por usuário do Supabase Auth (criado automaticamente por trigger).

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | uuid | = `auth.users.id` |
| `full_name` | text | |
| `role` | `owner` \| `admin` | padrão `admin`; vem de `app_metadata.role` (só a service_role define) |
| `active` | bool | desativar sem apagar histórico |

**Invariante:** sempre existe pelo menos um owner ativo (trigger
`profiles_keep_one_owner` impede rebaixar/desativar/apagar o último).

### 5.2 `courses`
| Coluna | Tipo | Regra |
|---|---|---|
| `name` | text | nome como exibido/impresso |
| `name_key` | text, **único** | `courseKey(name)`: minúsculo, sem acento/pontuação, **mantém números** |
| `default_hours` | numeric(6,2) > 0 | carga horária padrão |
| `active` | bool | curso inativo não aceita novas importações |

### 5.3 `students`
| Coluna | Tipo | Regra |
|---|---|---|
| `name_key` + `homonym_seq` | text + número, **únicos juntos** | identidade do aluno — ver §7 |
| `name` | text | nome padronizado (`formatPersonName`) |
| `email` | text, opcional | minúsculo; último e-mail recebido; só informativo |
| `city`, `state` (UF), `phone`, `birth_date`, `gender`, `education_level` | opcionais | vêm da planilha quando houver; usados nos dashboards; atualizados pela importação mais recente |
| `deleted_at`, `deleted_by` | | exclusão reversível (owner) — ver [arquitetura §2](../arquitetura/design.md) |

**CPF não é guardado no aluno.** Se vier na planilha, fica apenas na
linha de origem do certificado (`certificates.source_data`) e pode ser
impresso por uma variável de coluna do template.

### 5.4 `imports`
Um registro por CSV enviado: arquivo, quem importou, totais e as linhas
rejeitadas com o motivo (`rejected` jsonb: `[{ line, reason }]`).

### 5.5 `certificates` (tabela central)
| Grupo | Colunas | Observação |
|---|---|---|
| Vínculos | `student_id`, `course_id`, `import_id` | |
| Dados | `completion_date` (date), `hours_override` | `hours_override` NULL = usa `courses.default_hours` |
| Origem | `source_data` (jsonb) | linha inteira do CSV; alimenta as variáveis personalizadas do template |
| Verificação | `verification_code` | `XXXX-XXXX`, único, gerado na criação, nunca muda |
| Estado | `status` | ver §6 |
| Texto impresso | `printed_name`, `printed_course`, `printed_hours`, `printed_date`, `printed_variables` (jsonb) | gravado ao entrar no lote; imutável depois. `printed_variables` guarda o valor final de cada variável do template |
| Lote | `signing_batch_id`, `batch_page` | página do certificado no PDF único |
| Registro | `registration_number`, `registration_year` | `0042/2026` — §9.1 |
| Edição | `edition_id`, `replaces_certificate_id` | edição obrigatória; segunda via aponta para o certificado substituído |
| Final | `signed_path`, `signed_at` | PDF final no Storage |
| Cancelamento | `canceled_at`, `canceled_by`, `cancel_reason` | |

**Regras garantidas pelo banco:**
- No máximo **um certificado não cancelado por aluno + edição** (índice
  único parcial; migration `20261221130000`). Refazer o curso em outra
  edição é permitido. A edição precisa ser do mesmo curso.
- `replaces_certificate_id` liga uma segunda via ao certificado que ela substitui.
- Cada status exige seus dados (ex.: `signed` exige `signed_path`).
- Uma página de um lote pertence a um só certificado.
- Após `in_signing`, texto impresso, carga, data, aluno, curso e código
  **não mudam** (trigger `certificates_freeze_printed`).
- Cancelado não volta a ativo.

A view `certificates_overview` junta aluno + curso + edição e expõe
`effective_hours = coalesce(hours_override, default_hours)`.

### 5.6 `signing_batches`
Cada PDF único enviado ao Certisign.

| Coluna | Observação |
|---|---|
| `status` | `awaiting_signature` → `signed` (ou `canceled`) |
| `merged_path` | PDF enviado para assinar |
| `signed_source_path` | PDF devolvido assinado |
| `certificate_count` | |

### 5.7 `audit_log`
`actor_id`, `action`, `entity`, `entity_id`, `details` (jsonb), `created_at`.
Ações registradas: ver §10.

## 6. Ciclo de vida do certificado

```
             ┌──────────── cancelar (admin/owner) ────────────┐
             │                                                 ▼
 importar → pending ── criar lote ──► in_signing ── PDF assinado ──► signed
                                         │                            │
                                         └─ cancelar lote (owner) ─┐  └─ cancelar (owner) ─► canceled
                                            volta para pending  ◄──┘
```

| Status | Significa | Editável? |
|---|---|---|
| `pending` | importado, fora de lote | sim: carga (override), data, nome do aluno |
| `in_signing` | dentro de um lote aguardando assinatura | não (texto congelado) |
| `signed` | PDF final guardado | não |
| `canceled` | cancelado; libera aluno + edição para nova emissão | não |

> Cancelar um **lote** devolve seus certificados para `pending` e limpa
> `printed_*`/`signing_batch_id`/`batch_page`. O trigger de congelamento
> permite **só essa** volta (`in_signing → pending`, com os dados do lote
> zerados); `signed` só pode ir para `canceled`.

## 7. Identidade do aluno

O aluno é identificado pelo **nome tratado** (`nameKey`, em
[`backend/src/nameNormalizer.ts`](../../backend/src/nameNormalizer.ts)).
O e-mail é opcional porque alguns CSVs não o trazem.

**`nameKey` (identidade):** trim → normaliza apóstrofos/hífens
parecidos (’ ´ – —) → remove números, pontuação, símbolos e emoji
(mantém hífen e apóstrofo) → junta espaços → remove acentos (ç→c, ú→u,
ß→ss, ø→o…) → minúsculo.

```
"  CLÁUDIA  cristina da Silva 2!" → "claudia cristina da silva"
"Ana–Maria D’Ávila"               → "ana-maria d'avila"
```

**`formatPersonName` (nome impresso):** mesma limpeza, **mantém acentos**,
primeira letra de cada nome em maiúscula, conectivos em minúscula (da,
das, de, do, dos, e, di, du, del, della, van, von, der, den — exceto
como primeira palavra), partes após hífen/apóstrofo capitalizadas,
numerais romanos em maiúscula.

```
"CLÁUDIA CRISTINA DA SILVA" → "Cláudia Cristina da Silva"
"ana-maria d'ávila"         → "Ana-Maria D'Ávila"
"pedro alves ii"            → "Pedro Alves II"
```

Linha cujo nome fica vazio após o tratamento é rejeitada.

**Homônimos** (sem CPF). Pessoas diferentes com o mesmo nome tratado
coexistem com `homonym_seq` 1, 2, 3… Na importação:
- nenhum aluno com o nome → cria (seq 1);
- um aluno com o nome → usa esse, **exceto** se o e-mail (quando os dois
  têm) for diferente: aí pergunta "é a mesma pessoa ou outra?";
- vários alunos com o nome → pergunta qual é (mostrando e-mail, cidade e
  cursos de cada um) ou se é uma nova pessoa (próximo seq).

Nas listas, homônimos aparecem com um complemento para diferenciar
(e-mail ou cidade).

## 8. Cursos e carga horária

- O curso precisa **existir antes** da importação. Linha com curso
  desconhecido (por `courseKey`) é bloqueada, com sugestão do curso mais
  parecido. Evita cursos duplicados por erro de digitação.
- Carga impressa = `hours_override` se preenchida, senão
  `courses.default_hours`.
- Se o CSV trouxer carga diferente da padrão, a importação **avisa** e o
  usuário escolhe por linha: usar a padrão ou gravar como
  `hours_override` (certificado parcial).
- `hours_override` pode ser definido/alterado enquanto `pending`.

## 9. Código de verificação

`generate_verification_code()`: 8 caracteres de um alfabeto sem
caracteres ambíguos (sem 0/O, 1/I/L), formato `XXXX-XXXX` (~852 bilhões
de combinações), gerado pelo banco na criação do certificado, único.
Nesta fase **não é impresso**; será usado pela futura página de
validação e pelo template (feature seguinte).

### 9.1 Número de registro

Cada certificado recebe um número sequencial **por curso e por ano** (ano
da data de conclusão), no formato `0042/2026`, exposto ao template como
`{numero_registro}`.
- Atribuído quando o certificado **entra num lote** (função
  `next_registration_number`, segura contra concorrência).
- Nunca é reutilizado: certificado cancelado deixa lacuna. Lote
  cancelado devolve o certificado a `pending` **mantendo** o número.
- Congelado depois do lote, como o texto impresso.

## 10. Autenticação e permissões

- Supabase Auth, e-mail + senha, **sem cadastro aberto**: usuários são
  convidados pelo owner.
- Usuário com `active = false` é recusado pela API mesmo com token válido.
- Senha, 2FA (obrigatório para owner), sessão e limites: ver
  [arquitetura §3](../arquitetura/design.md).

| Ação | Admin | Owner | Auditada |
|---|:-:|:-:|:-:|
| Importar CSV, conferir alunos, prévia | ✓ | ✓ | importação |
| Criar curso | ✓ | ✓ | ✓ |
| Definir carga personalizada / corrigir certificado `pending` | ✓ | ✓ | ✓ |
| Criar lote de assinatura, baixar PDF único | ✓ | ✓ | ✓ |
| Enviar PDF assinado (separação) | ✓ | ✓ | ✓ |
| Consultar e baixar certificados | ✓ | ✓ | |
| Cancelar certificado `pending` (confirmado em 21/12/2026) | ✓ | ✓ | ✓ |
| **Alterar carga padrão de curso** | | ✓ | ✓ |
| **Cancelar certificado assinado** | | ✓ | ✓ |
| **Cancelar lote de assinatura** | | ✓ | ✓ |
| **Convidar / desativar usuários, mudar nível** | | ✓ | ✓ |
| **Ver audit log** | | ✓ | |
| **Excluir e restaurar alunos, cursos, edições (soft delete)** | | ✓ | ✓ |

## 11. Storage

Bucket privado `certificates` (limite 200 MB por arquivo, só PDF):

```
batches/{batch_id}/merged.pdf          PDF único enviado ao Certisign
batches/{batch_id}/signed-source.pdf   PDF devolvido assinado
signed/{certificate_id}.pdf            certificado final (cert + protocolo + QR)
```

Downloads por **URL assinada de curta duração** gerada pela API após
checar permissão. Download em lote (ZIP) é montado pela API.

## 12. Fluxos

### 12.1 Importação
1. Usuário envia CSV ou .xlsx e escolhe/cria a **edição** de cada curso
   presente → API lê e trata cada linha (nome, curso, carga, data, e-mail
   e atributos do aluno opcionais). **Sem data de conclusão** (coluna
   ausente ou vazia) → usa a **data de fim da edição**. Aluno é encontrado por `name_key` ou por apelido
   (`student_aliases`, alunos mesclados).
2. Para cada linha, a API classifica:
   - **nova** — aluno sem certificado ativo nesta edição;
   - **já emitido** — já existe certificado ativo nesta edição (bloqueia);
   - **refazendo** — tem certificado do curso em outra edição (aviso);
   - **carga diferente** — pede decisão (padrão ou personalizada);
   - **homônimo** — nome existe com outro e-mail, ou há mais de um aluno
     com o nome: pede escolha (§7);
   - **rejeitada** — curso inexistente, nome vazio, data inválida…
3. Usuário confirma → em **uma transação**: cria `imports`, faz upsert de
   `students` (atualiza nome, e-mail e atributos que vierem preenchidos),
   cria `certificates` `pending`
   guardando a linha inteira do CSV em `source_data`.

### 12.2 Lote de assinatura
1. Usuário seleciona certificados `pending` — **pode misturar cursos e
   edições** no mesmo lote (limite de tamanho a definir após verificar o
   Certisign) → API, em **uma transação**: cria `signing_batches`,
   atribui o **número de registro** (§9.1), grava `printed_*` (incluindo
   `printed_variables`), `template_version_id`, `batch_page`/`page_count`
   e muda para `in_signing`.
2. Gera o PDF único **em partes** ([arquitetura §1](../arquitetura/design.md)),
   salva em `batches/{id}/merged.pdf`, devolve link. Falha definitiva →
   lote cancelado automaticamente.

### 12.3 Retorno assinado
1. Usuário escolhe o lote (ou a API identifica pelo conteúdo) e envia o
   PDF assinado.
2. API remove a criptografia (qpdf) e calcula as **páginas finais do
   Certisign** (protocolo + QR — a quantidade **varia**): são todas as
   páginas depois das `soma(page_count)` páginas de certificados. Confere
   que há pelo menos 1 e que a primeira delas contém o texto
   "PROTOCOLO DE ASSINATURA". Confere o nome em cada certificado contra
   `printed_name` do mapa do lote. Qualquer divergência = erro, nada é gravado.
3. Em partes: recorta as páginas de cada certificado + **todas** as
   páginas finais, salva em `signed/{id}.pdf`. Ao juntar: marca os
   certificados `signed` e o lote `signed` numa transação.

## 13. Decisões e alternativas descartadas

| Decisão | Alternativa descartada | Motivo |
|---|---|---|
| Identidade pelo nome tratado | e-mail obrigatório | CSVs sem e-mail |
| Texto impresso congelado no lote | recalcular sempre do aluno/curso | o PDF assinado é um documento: o registro precisa dizer exatamente o que foi assinado |
| Não guardar PDF sem assinatura | guardar tudo | regenerável; economiza Storage |
| Acesso só pela API (service_role) | RLS com policies por papel | regras de negócio e PDF já estão na API |
| Separação pelo mapa do lote + conferência de texto | só leitura de texto | mais robusto; detecta PDF trocado/reordenado |
| Curso precisa existir antes | criar curso automaticamente | evita duplicatas por digitação |

## 14. Relação com a próxima feature (Templates)

Detalhes em [`docs/templates/design.md`](../templates/design.md).
O editor de templates vai adicionar `templates`/`template_versions` e um
template ativo por curso. Impacto previsto neste schema (migration
futura; `source_data` e `printed_variables` já estão na migration inicial):
- `courses.template_id` — template usado pelo curso;
- `certificates.template_version_id` — versão exata usada ao entrar no
  lote (congelada junto com `printed_*`);
- `certificates.batch_page` passa a ser a **primeira** página do
  certificado e entra `page_count` (templates com várias páginas).

## 15. Questões em aberto

| # | Questão | Proposta |
|---|---|---|
| ~~Q1~~ | ~~Homônimos~~ | **Resolvido:** `homonym_seq` + escolha na importação (§7), sem CPF |
| Q2 | Data de conclusão: o CSV do Forms vem em `M/D/AA`; algum CSV virá em `D/M/AAAA`? | Manter `M/D/AA`; detectar formato se aparecer outro |
