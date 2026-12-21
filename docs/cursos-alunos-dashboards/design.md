# Design — Cursos, edições, alunos e dashboards

| | |
|---|---|
| **Status** | Design aprovado em conversa; implementação não iniciada |
| **Plano de implementação** | [`plano-implementacao.md`](plano-implementacao.md) |
| **Migration** | [`20261221130000_courses_editions_tools.sql`](../../prisma/migrations/20261221130000_courses_editions_tools.sql) |
| **Relacionados** | [Banco](../banco-de-dados/design.md) · [Templates](../templates/design.md) · [Ferramentas de PDF](../ferramentas-pdf/design.md) |
| **Última atualização** | 21/12/2026 |

---

## 1. Objetivo

Dar a cada **curso** e a cada **aluno** uma página própria, organizar os
certificados por **edição** (remessa/turma), enriquecer os cursos com
atributos para análise e oferecer **dashboards** de cursos e de alunos.
Inclui as 8 melhorias aprovadas (§9) e a seleção de quem recebe na
importação (§12).

## 2. Edições

Uma edição é uma turma/remessa de um curso. Diferencia **quando** o aluno
fez o curso.

| Campo | Regra |
|---|---|
| Nome | livre, único no curso ("Turma Nov/2026") |
| Período | início e fim (fim ≥ início) |
| Modalidade | sugerida pela modalidade padrão do curso; pode mudar |
| Cidade / local | opcional (presencial) |
| Instrutor(es) / facilitador | opcional |
| Meta de concluintes | opcional |
| Inscritos | opcional, informado à mão — base da **taxa de conclusão** |
| Template | opcional — substitui o template do curso **só nesta edição** |
| Status | aberta / encerrada |

**Regras:**
- **Edição é obrigatória para importar.** Na importação, para cada curso
  presente no CSV, o usuário escolhe uma edição existente ou cria uma
  na hora.
- **Um certificado ativo por aluno por edição.** Refazer o curso em outra
  edição gera **novo** certificado. A importação avisa: "já tem
  certificado deste curso na edição X".
- A edição do certificado precisa ser do mesmo curso (garantido no banco)
  e não muda depois que o certificado entra num lote.
- Edição **encerrada** não aceita novas importações (reabrir: admin/owner).
- **Data de conclusão:** se a planilha não tem a coluna (ou a linha está
  vazia), o certificado usa a **data de fim da edição**.
- **Template:** o da edição, se definido; senão, o do curso.
- Os dados da edição podem ser impressos no certificado (`{edicao}`,
  `{edicao_periodo}`, `{edicao_cidade}`… — ver templates §9.1).
- Excluir edição: **owner**, reversível (§10.1); o nome fica livre.

## 3. Atributos de curso

Não aparecem no certificado; servem às análises.

| Atributo | Tipo |
|---|---|
| Origem / provedor | lista gerenciada (Multiverso, IBM SkillsBuild, Microsoft…) |
| Programa / iniciativa | lista gerenciada (Rio Pomba Valley…) |
| Área temática | lista gerenciada (Inteligência Artificial, Empregabilidade…) |
| Nível | Introdutório / Intermediário / Avançado |
| Modalidade padrão | Presencial / Online ao vivo / EAD (no seu ritmo) / Híbrido |
| Meta anual de concluintes | número, opcional |
| Descrição / link | texto |
| Tags | livres |

(Carga horária padrão e template já existem.)

### 3.1 Listas gerenciadas
Origem, programa e área temática são **listas cadastradas**, para que o
dashboard agrupe certo ("IBM" e "IBM SkillsBuild" não virem duas origens).

- **Só o owner** cria, renomeia, desativa e reativa itens.
- Admin **seleciona** itens ao cadastrar/editar cursos.
- Item em uso não é apagado, só **desativado** (some das opções novas;
  continua nos cursos e nos dashboards).
- Nome único por lista, comparado sem acento/maiúsculas.
- Na tela do curso, o owner tem um atalho "+ nova área temática" sem
  sair do formulário.

## 4. Página do curso

```
Fluência em Inteligência Artificial                       [Editar] [Template]
IBM SkillsBuild · Rio Pomba Valley · IA · Introdutório · 8 h
─────────────────────────────────────────────────────────────────────────────
 412 certificados   380 alunos   3.296 h certificadas   Meta 2026: 290/400 ▓▓▓▓▓░░
─────────────────────────────────────────────────────────────────────────────
 EDIÇÕES                                                         [+ Edição]
 ▾ Turma Nov/2026 · 01–30/11 · Online ao vivo · aberta
     Concluintes 48 / meta 50 · inscritos 60 → conclusão 80%
     ┌ Aluno ─────────────── Status ───────── Conclusão ── Ações ┐
     │ Cláudia C. da Silva   Assinado         07/11/2026   ⬇  ⋯  │
     │ Bruno Alves de Lima   Aguard. assinat. 07/11/2026      ⋯  │
     └────────────────────────────────────────────────────────────┘
     [Baixar todos (ZIP)] [Relatório da edição] [Exportar lista]
 ▸ Turma Out/2026 · …
```

- Cabeçalho: atributos e indicadores do curso (§7.1, filtrado no curso).
- Edições em seções recolhíveis, da mais recente para a mais antiga,
  cada uma com seus indicadores e a lista de alunos/certificados.
- Ações da edição: baixar todos os assinados (ZIP), relatório da
  edição (PDF, §9.8), exportar lista (CSV/Excel), editar/encerrar.
- Ações do curso: editar atributos, trocar template, ver dashboard.

## 5. Página do aluno (perfil)

```
Cláudia Cristina da Silva                                         [Editar ⋯]
claudia@exemplo.com · aluna desde ago/2026 · também conhecida como "Claudia C. Silva"
─────────────────────────────────────────────────────────────────────────────
 3 certificados   2 cursos   24 h certificadas
─────────────────────────────────────────────────────────────────────────────
 CERTIFICADOS
 IA para Educadores   · Turma Nov/2026 · Assinado  · 7KQ2-M9XA   ⬇
 IA para Estudantes   · Turma Out/2026 · Assinado  · 3HTP-8WQE   ⬇
 IA para Estudantes   · Turma Ago/2026 · Cancelado (segunda via → 3HTP-8WQE)
─────────────────────────────────────────────────────────────────────────────
 LINHA DO TEMPO
 07/11  Assinado (lote #14)            por Ana
 02/11  Enviado para assinatura        por Ana
 30/10  Importado (turma-nov.csv)      por Renan
```

- Dados: nome padronizado, e-mail, apelidos (nomes de alunos mesclados),
  data do primeiro certificado, e os **atributos opcionais** abaixo.
- Homônimos (mesmo nome, pessoas diferentes) aparecem com o e-mail ou a
  cidade ao lado do nome para diferenciar.

### 5.1 Atributos do aluno

Vêm da planilha quando a coluna existir (cabeçalhos reconhecidos por
sinônimos, sem diferenciar acento/maiúscula). Valor vazio **não apaga**
o que já está salvo; valor novo substitui.

| Atributo | Cabeçalhos aceitos (exemplos) | Normalização |
|---|---|---|
| Cidade | cidade, município, municipio | `formatPersonName` |
| UF | uf, estado | sigla de 2 letras; nome por extenso → sigla |
| Telefone | telefone, celular, whatsapp | só dígitos |
| Nascimento | data de nascimento, nascimento | data; inválida → vazio + aviso |
| Gênero | gênero, sexo | feminino / masculino / outro / prefiro não informar |
| Escolaridade | escolaridade, formação | fundamental, médio, técnico, superior, pós-graduação |

Valor não reconhecido nos campos de lista fica vazio e gera aviso na
conferência da importação.

**CPF não é guardado no aluno.** Se a planilha tiver CPF, ele fica só na
linha de origem do certificado e pode ser impresso por uma variável do
template ligada à coluna.

**LGPD:** atributos pessoais são opcionais e usados apenas em indicadores
agregados; telefone e nascimento não aparecem em exportações de
dashboard; exclusão a pedido do aluno = exclusão reversível pelo owner
([arquitetura §2](../arquitetura/design.md)).
- Indicadores: certificados, cursos distintos, horas certificadas.
- Certificados: curso, edição, status, código, download (se assinado),
  ações (segunda via, cancelar, conforme permissão).
- Linha do tempo: eventos do `audit_log` e das importações/lotes ligados
  ao aluno.
- Ações: editar nome/e-mail, **mesclar com outro aluno** (owner, §9.2).

## 6. Listas

- **Cursos:** tabela com filtros por origem, programa, área, nível,
  modalidade, ativo; colunas com indicadores (certificados, alunos, meta).
- **Alunos:** busca por nome, filtros por curso, edição, status de
  certificado, "com certificado pendente", "com mais de um curso".

## 7. Dashboards

Todos com filtros por **período**, **curso** e **edição**, e também por
origem, programa, área e modalidade. Período padrão: ano corrente.
Cada gráfico permite exportar os dados (CSV).

### 7.1 Cursos
| Indicador | Cálculo |
|---|---|
| Certificados por status | contagem por `status` (excluindo cancelados do total) |
| Alunos únicos | `count(distinct student_id)` |
| Por edição | certificados e concluintes por edição |
| Carga horária certificada | soma de `effective_hours` dos assinados |
| Tempo até assinatura | média de dias entre `completion_date` e `signed_at` |
| Evolução mensal | certificados assinados por mês |
| **Meta × realizado** | concluintes no ano ÷ `annual_goal` (curso) e ÷ `goal` (edição) |
| **Taxa de conclusão** | concluintes ÷ `enrolled_count` (edições que informaram inscritos) |
| Distribuição | por origem, programa, área, nível, modalidade, cidade |

### 7.2 Alunos
| Indicador | Cálculo |
|---|---|
| Total e novos por mês | alunos pelo mês do primeiro certificado |
| Com mais de um curso | alunos com ≥ 2 cursos distintos |
| Horas acumuladas | ranking por soma de `effective_hours` (assinados) |
| Cursos mais feitos | contagem por curso |
| Com certificado pendente | alunos com certificado `pending` ou `in_signing` |
| Por cidade e UF | alunos únicos por `city`/`state` (mapa ou barras) |
| Por faixa etária | idade na data de conclusão: até 17, 18–24, 25–34, 35–44, 45–59, 60+ |
| Por gênero | alunos únicos por `gender` |
| Por escolaridade | alunos únicos por `education_level` |

Atributo vazio aparece como "não informado" (os gráficos mostram quanto
da base tem o dado).

**Concluinte** = certificado não cancelado. **Assinado** é contado à parte.
Alunos, cursos e edições excluídos não entram em nenhum indicador.

## 8. Tela inicial (pendências)

- Lotes **aguardando assinatura há mais de 7 dias** (prazo configurável).
- Certificados `pending` por curso/edição (prontos para lote).
- Importações recentes com linhas rejeitadas ou avisos.
- Edições abertas com período já encerrado (sugere encerrar).
- Atalhos: importar, criar lote, enviar retorno assinado.

## 9. Melhorias aprovadas

1. **Busca global** — campo no topo; busca alunos (nome e apelidos),
   cursos, edições e **código de verificação**. Tolerante a acento,
   maiúsculas e pequenos erros de digitação (trigram). Resultados
   agrupados por tipo; Enter abre o primeiro.
2. **Mesclar alunos duplicados (owner)** — escolhe o aluno que fica; os
   certificados do outro passam para ele; o nome do removido vira
   **apelido** (`student_aliases`) para que importações futuras com esse
   nome caiam no aluno certo. Bloqueado se os dois tiverem certificado
   ativo na **mesma edição** (cancelar um antes). Registrado em
   `student_merges` e no audit log. Sem desfazer automático.
3. **Download em massa** — ZIP de todos os assinados de um curso ou
   edição, em pastas `Curso/Edição/`.
4. **Exportar listas** — CSV e Excel de qualquer lista filtrada (alunos,
   certificados, cursos, edições).
5. **Pendências na tela inicial** — §8.
6. **Importar .xlsx** — além de CSV; primeira aba (ou escolha da aba);
   datas reais do Excel lidas como data (sem depender de `M/D/AA`).
7. **Segunda via** — cancela o certificado e cria outro na mesma edição
   num passo só, com motivo; o novo aponta para o antigo
   (`replaces_certificate_id`). Se o original estava assinado: só owner.
8. **Relatório da edição (PDF)** — capa com curso, edição, período,
   modalidade, local, instrutores; indicadores (concluintes, meta,
   inscritos, taxa de conclusão, horas certificadas); lista de alunos com
   data e código de verificação. Layout fixo do sistema (não usa o
   editor de templates).

## 10. Permissões (acréscimos)

| Ação | Admin | Owner |
|---|:-:|:-:|
| Criar/editar curso e seus atributos (exceto carga padrão) | ✓ | ✓ |
| Criar/editar/encerrar/reabrir edição | ✓ | ✓ |
| Ver páginas, dashboards, exportar, baixar em massa, relatórios | ✓ | ✓ |
| Segunda via de certificado não assinado | ✓ | ✓ |
| **Gerenciar listas (origem, programa, área)** | | ✓ |
| **Mesclar alunos** | | ✓ |
| **Segunda via de certificado assinado** | | ✓ |
| **Excluir e restaurar alunos, cursos, edições** | | ✓ |

### 10.1 Exclusão reversível
Alunos, cursos e edições excluídos somem de listas, busca, dashboards e
importação; seus certificados ficam ocultos. Restaurar em
**Configurações › Itens excluídos**. Nome de curso/edição excluído pode
ser reutilizado. Detalhes: [arquitetura §2](../arquitetura/design.md).

## 11. Desempenho

Volumes esperados: milhares de certificados por ano. Dashboards
calculados por consulta direta (views + índices já criados), sem tabelas
pré-agregadas. Se passar de ~1 s, criar views materializadas atualizadas
após importação/lote.

## 12. Seleção de quem recebe

Uma planilha da turma não é a lista de aprovados. Entre o upload e a
importação existe a etapa de **seleção**: o admin monta uma regra com as
colunas **daquela** planilha e o sistema separa quem recebe. O sistema
nunca deduz sozinho o critério de aprovação; o mapa de cabeçalhos (§5.1 e
`csvReader`) continua só para os campos do certificado e do aluno.

### 12.1 Leitura

- Mostra **todas** as linhas e colunas, inclusive as que não vão para o
  certificado (Nota, Frequência, Aula 1…).
- **Linha do cabeçalho:** detectada (primeira linha com vários textos
  distintos) ou escolhida pelo admin; linhas acima dela são ignoradas.
  Aba escolhida como em §9.6.
- Linhas **totalmente vazias** são ignoradas sozinhas.
- O admin pode marcar linhas para **ignorar** ("Total", "Média da
  turma"): não entram em nenhum grupo e não contam como reprovadas.
- Tipo de cada coluna deduzido pelos valores (número, opção, data,
  texto), com o valor lido visível ao lado do original.

**Normalização dos valores:**
- Número: vírgula ou ponto, `%`, espaços. Célula de `.xlsx` formatada como
  porcentagem (guardada como `0,75`) é lida como **75**.
- Texto: comparado sem acento, sem diferenciar maiúsculas e sem espaços
  nas pontas (mesma `key()` de `studentAttributes.ts`); o resto do texto
  conta.
- Vazio: célula vazia, só espaços, `-`, `N/A`, `#N/D`. A lista aparece
  para o admin.
- Data: com ou sem hora; comparações usam só o dia. Data ambígua ou sem
  ano → não avaliável.

### 12.2 Condições

Cada condição é *coluna (ou cálculo) + operador + valor*.

| Tipo | Operadores | Exemplo |
|---|---|---|
| Número | `>` · `≥` · `<` · `≤` · `=` · `≠` · entre | Nota Final > 60 |
| Opção | é um de [valores] · não é um de [valores] · contém | Status é um de "Aprovado", "Aprovado com ressalvas" |
| Preenchida | preenchida · vazia | coluna "Aprovado" preenchida |
| Data | antes de · depois de · entre · no dia | Data da prova antes de 21/12/2026 |
| Pelo menos | pelo menos **N** ou **N%** das colunas [A…B] atendem a [condição] | pelo menos 75% de Aula 1…Aula 12 = "X" |

- **Não existe inversão** de condição. O que for negativo é um operador
  explícito (`≠`, "não é um de", "vazia"), escolhido pelo admin.
- **"Contém"** é separado de "é um de": "contém 'aprovado'" também pega
  "Não aprovado".
- **"Pelo menos N%"** mantém a regra válida quando o número de aulas muda
  entre edições. "Todas" = 100%.
- **Média e soma:** a coluna da condição pode ser um cálculo, *média* ou
  *soma* de várias colunas numéricas (média de P1, P2, Trabalho ≥ 6).
- **Valor = outra coluna:** em vez de um valor fixo, compara com outra
  coluna da mesma linha (Data de entrega ≤ Prazo; Nota ≥ Nota mínima).
- **Valor = data da edição:** início ou fim da edição escolhida
  (concluiu até o fim da edição). A regra salva não precisa mudar a cada
  turma.

### 12.3 Combinação

Dois níveis, sem aninhamento livre:

```
Recebe quem atende a:
  Grupo 1:  Nota Final > 60  E  Presença Final ≥ 75
  ── OU ──
  Grupo 2:  Status é um de "Aprovado pelo conselho"
```

Condições de um grupo ligadas por **E**; grupos ligados por **OU**. A
regra aparece também **em frase**, atualizada ao vivo. Um CSV com vários
cursos usa grupos (Curso é um de "A" E Nota > 60 · OU · Curso é um de
"B" E Nota > 70).

### 12.4 Resultado

Cada linha cai num de três grupos, com o motivo:

- ✅ **Recebe**: a regra deu verdadeiro.
- ❌ **Não recebe**: a regra deu falso ("Nota Final 55 ≤ 60").
- ⚠️ **Revisar**: a regra não pôde ser avaliada. Uma condição tem célula
  vazia ou ilegível (exceto "preenchida"/"vazia", que tratam do vazio).
  Isso vale também para operadores negativos: `Status não é um de
  "Reprovado"` com Status vazio vai para Revisar, nunca para Recebe.

Verificações sempre ativas, depois da regra:
- **Dados do certificado** (nome, carga horária, data de conclusão,
  ou fim da edição) ilegíveis → Revisar.
- **Linha duplicada** (mesmo e-mail; sem e-mail, mesmo nome):
  o admin escolhe manter a última, manter a primeira ou mandar todas para
  Revisar.
- **Já tem certificado nesta edição** → Não recebe, com o motivo (§2).

O admin pode **marcar e desmarcar linha a linha**: a decisão manual
vale mais que a regra e fica registrada. O botão mostra a contagem
("Importar 42") e só fica liberado com **Revisar vazio**.

### 12.5 Regra salva

- A regra fica salva **no curso**, com a assinatura dos cabeçalhos
  usados.
- Na próxima importação daquele curso, a regra vem aplicada. Se uma
  coluna usada sumiu ou mudou de nome, a condição fica marcada para
  religar; a seleção não avança até isso.
- Alterar a regra salva: admin e owner; auditado.

### 12.6 Em aberto

- Quem **não recebe** também é gravado na edição (status e motivo, para
  taxa de aprovação nos dashboards)? Sem decisão. **Provisório (M5):** as
  linhas que não recebem ficam na importação (`imports.selection`, com o
  motivo), não na edição; gravar na edição seria uma tabela nova.

### 12.7 Fora do escopo

Inversão de condição, aninhamento livre, fórmulas e expressões
regulares, ranking ("os N melhores"), amostra aleatória, uma linha por
presença (agrupar linhas por aluno), cruzar com outra planilha, regras
que mudam o conteúdo do certificado (variante por faixa, carga
proporcional).

## 13. Decisões

| Decisão | Alternativa descartada | Motivo |
|---|---|---|
| Edição como tabela própria | usar a importação como edição | um CSV pode ter vários cursos; uma edição pode vir em vários CSVs |
| Unicidade por aluno + edição | por aluno + curso | permitir refazer o curso |
| Modalidade, meta, cidade, inscritos na edição | tudo no curso | variam por turma |
| Listas gerenciadas pelo owner | texto livre / campos personalizados | agrupamento correto nos dashboards |
| Apelidos após mesclar | só mover certificados | sem isso a próxima importação recria o duplicado |
| Relatório com layout fixo | usar o editor de templates | relatório é tabular e muda pouco |
| Critério de aprovação montado pelo admin | detectar sozinho quem passou | cada planilha usa colunas e valores diferentes |
| Sem inversão; operadores negativos explícitos | botão "NÃO" na condição | mais simples de ler e de usar |
| Grupos E ligados por OU (dois níveis) | aninhamento livre | cobre os casos reais sem virar editor de fórmulas |
| Linha não avaliável vai para Revisar | tratar vazio como falso (ou verdadeiro) | ninguém entra ou fica de fora sem alguém ver |
| Regra salva no curso | refazer a cada importação | a turma seguinte costuma vir no mesmo formato |
