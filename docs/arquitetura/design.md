# Design — Arquitetura e operação

| | |
|---|---|
| **Status** | Aprovado em conversa (21/12/2026) |
| **Relacionados** | [Roteiro](../roteiro.md) · [Navegação](../navegacao.md) · [Banco](../banco-de-dados/design.md) · [Templates](../templates/design.md) · [Ferramentas de PDF](../ferramentas-pdf/design.md) · [Cursos, alunos e dashboards](../cursos-alunos-dashboards/design.md) |

Decisões que atravessam todas as features.

---

## 1. Processamento em partes

### 1.1 Problema
Gerar, separar ou baixar centenas de certificados numa única requisição
estoura o tempo limite de qualquer hospedagem e prende a memória da API.

### 1.2 Decisão
Todo trabalho grande é **dividido em partes**. Cada parte é processada
numa **requisição própria**; quando uma termina, a próxima é disparada;
ao final, **uma requisição junta** o resultado. Para o usuário nada
muda: ele vê uma barra de progresso e recebe o arquivo final.

```
1. POST /api/jobs           cria o trabalho (processing_jobs), divide em partes
                            ex.: 500 certificados ÷ 25 = 20 partes
2. POST /api/jobs/:id/parts/:n   processa a parte n → salva em tool-outputs/jobs/{id}/part-n
   (repetido para cada parte; a próxima só começa quando a anterior conclui)
3. POST /api/jobs/:id/assemble   junta as partes → arquivo final; apaga as partes
4. GET  /api/jobs/:id            progresso (parts_done / parts_total)
```

- **Quem dispara as partes:** o navegador, em sequência, enquanto a
  tela está aberta. Se a aba fechar no meio, o trabalho fica pausado e
  **retoma** de onde parou ao reabrir (as partes prontas já estão salvas).
- **Falha numa parte:** até 3 tentativas; depois o trabalho fica `failed`
  com a parte e o motivo; o usuário pode "tentar de novo" (só as partes
  que faltam).
- **Tamanho da parte:** 25 certificados para geração; 50 páginas para
  separação; ajustável por variável de ambiente.
- **Entrada grande** (ex.: PDF assinado de 200 MB): enviada **uma vez**
  para o Storage no passo 1 (já sem criptografia); cada parte lê de lá.
- **Juntar:** PDF único = cópia das páginas das partes; ZIP = arquivos das
  partes em streaming, sem carregar tudo na memória.
- Partes e entradas temporárias são apagadas ao concluir; trabalhos
  abandonados são limpos pela mesma rotina diária do histórico (7 dias).

### 1.3 Onde se aplica
| Operação | Parte = | Juntar = |
|---|---|---|
| Lote de assinatura (PDF único) | 25 certificados | concatenar PDFs → `batches/{id}/merged.pdf` |
| Retorno assinado | 25 certificados (recorte + upload) | conferir tudo, marcar `signed` numa transação |
| Gerador (ZIP / unificado) | 25 certificados | ZIP ou PDF |
| Separador | 50 páginas de origem | ZIP ou PDF |
| Agrupador | 10 arquivos | PDF |
| Download em massa | 50 arquivos | ZIP |

Trabalhos pequenos (uma parte só) seguem o mesmo caminho — um único
fluxo para testar.

### 1.4 Consistência
- Operações que mudam o banco (criar lote, marcar assinado) acontecem
  **numa transação curta, fora das partes**: o lote é criado antes da
  primeira parte; o `signed` só é gravado no passo de juntar, depois de
  todas as partes conferidas.
- Se a geração do lote falhar de vez, o lote é cancelado automaticamente
  (certificados voltam a `pending`).

## 2. Exclusão reversível (soft delete)

- **Alunos, cursos e edições** não são apagados: recebem `deleted_at` e
  `deleted_by`. Somem de listas, buscas, dashboards e importações.
- Certificados de um aluno/curso/edição excluído ficam ocultos junto
  (`hidden_by_deletion` na view) e não contam nos indicadores.
- **Restaurar** devolve tudo como estava.
- Nome de curso/edição excluído pode ser reutilizado por um novo.
- Importação não encontra aluno excluído: cria um novo (homônimo
  seguinte) e avisa que existe um excluído com o mesmo nome (o owner
  pode restaurar e mesclar).
- **Quem:** excluir e restaurar — **owner**.
- Certificados não têm exclusão: têm **cancelamento** (já existente).
- Listas gerenciadas e templates: **desativar/arquivar** (já existente).
- **LGPD:** pedido de exclusão de dados de um aluno é atendido com o
  soft delete. Anonimização definitiva fica fora do escopo por enquanto.

## 3. Segurança do login

- Supabase Auth, e-mail + senha; cadastro aberto desligado; usuários
  convidados pelo owner.
- **Senha:** mínimo 10 caracteres; bloqueio de senhas vazadas (opção
  do Supabase).
- **Duas etapas (2FA, app autenticador/TOTP):** **opcional para todos os
  níveis**, ligada e desligada por cada um em Configurações › Conta
  (recomendada para o owner). Com a 2FA ligada, a API recusa qualquer
  requisição — e as ações de owner — de uma sessão sem a segunda etapa
  (`aal2`); desligada, a conta entra e age só com a senha.
- **Sessão:** expira após 12 h; inatividade de 2 h pede login de novo.
- **Tentativas:** limite de tentativas de login (Supabase) e limite de
  requisições por usuário na API.
- **Ações críticas** (mesclar, excluir, cancelar assinado, mudar nível de
  usuário) pedem confirmação digitando o nome do item.
- Usuário desativado perde acesso imediatamente (checado em toda
  requisição).

## 4. Itens adiados (fora do escopo agora)

Decididos como "não se preocupar por enquanto": plano/custos do
Supabase, ambientes separados (teste × produção), hospedagem e domínio,
monitoramento de erros, backup do Storage, estratégia geral de testes/CI.
Pontos de atenção registrados para quando voltarem:
- O plano gratuito do Supabase limita arquivos a 50 MB e pausa projetos
  inativos — não serve para produção.
- A integração direta com o Certisign (API) está em verificação pelo
  responsável; até lá, envio e retorno são manuais.

## 5. Decisões

| Decisão | Alternativa descartada | Motivo |
|---|---|---|
| Partes disparadas pelo navegador em sequência | fila de trabalhos com worker em segundo plano | sem infraestrutura extra; cada requisição curta; retomável |
| Soft delete em alunos/cursos/edições | exclusão definitiva | reversível; histórico e certificados preservados |
| 2FA opcional para todos, inclusive owner (cada um liga/desliga na conta) | obrigatório para o owner (decisão anterior) | escolha do usuário; quem liga continua protegido em todas as ações |
