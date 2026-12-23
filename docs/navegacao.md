# Navegação e mapa do sistema

| | |
|---|---|
| **Status** | Definido (21/12/2026) |
| **Relacionados** | [Roteiro](roteiro.md) · [Arquitetura](arquitetura/design.md) |

---

## 1. Princípios

- **Desktop primeiro.** Editor de templates, separador e agrupador são
  só para telas ≥ 1024 px (em telas menores, aviso "use um computador").
  Consultas (alunos, cursos, certificados, dashboards) funcionam no
  celular, em modo leitura e download.
- **Barra lateral fixa** com as seções, **recolhível**: aberta (ícones e
  nomes) ou recolhida (só ícones, o nome aparece ao passar o mouse).
  Alterna pelo botão "Recolher menu" no rodapé ou pela tecla `[`; a
  escolha fica salva no navegador. As seções (Emissão, Ferramentas…)
  abrem e fecham como dropdowns, também lembradas; ao entrar numa página
  de uma seção fechada, ela abre. No celular o botão de menu do
  cabeçalho a abre numa gaveta.
- **Cabeçalho** fixo no topo do conteúdo: busca global (atalho `Ctrl+K`
  ou `/`) e, à direita, o menu do usuário (Configurações, Sair).
- **Configurações** (`/configuracoes`) ficam no menu do usuário, não na
  barra lateral: uma página com abas — **Conta** (nome, senha, ligar e
  desligar a verificação em duas etapas), para todos, e, para o owner,
  **Usuários**, **Listas**, **Registro de ações** e **Itens excluídos**.
- Itens que o usuário não pode usar **não aparecem** (em vez de aparecer
  desabilitados).

## 2. Menu

```
┌──────────────────────────┐
│ [logo]                   │
│                          │
│ Início                   │  pendências e atalhos
│                          │
│ EMISSÃO                  │
│   Importar               │  CSV/.xlsx → certificados pendentes
│   Lotes de assinatura    │  criar lote, enviar retorno assinado
│   Certificados           │  todos, com filtros
│                          │
│ CADASTROS                │
│   Cursos                 │  → página do curso, edições
│   Alunos                 │  → página do aluno
│   Templates              │  → editor
│                          │
│ ANÁLISE                  │
│   Dashboard de cursos    │
│   Dashboard de alunos    │
│                          │
│ FERRAMENTAS              │
│   Gerar PDFs             │
│   Separar PDF            │
│   Agrupar PDFs           │
│   Histórico              │  execuções (arquivos por 7 dias)
│                          │
│ ─────────────            │
│ « Recolher menu      [   │
└──────────────────────────┘
```

Recolhida (68 px), a mesma ordem só com ícones; os títulos dos grupos
viram linhas divisórias:

```
┌────┐
│ ⛰  │
│ ⌂  │
│ ── │
│ ⬇  │
│ ✓  │
│ …  │
│ ── │
│ »  │
└────┘
```

## 3. Rotas

| Rota | Tela | Quem |
|---|---|---|
| `/login`, `/login/2fa`, `/recuperar-senha` | autenticação | público |
| `/` | Início (pendências, atalhos) | todos |
| `/importar` | importação em etapas: arquivo → edições → conferência → confirmar | todos |
| `/lotes` | lista de lotes (aguardando / assinados / cancelados) | todos |
| `/lotes/novo` | escolher certificados pendentes → gerar lote | todos |
| `/lotes/[id]` | detalhe; baixar PDF único; enviar retorno assinado | todos |
| `/certificados` | lista com filtros; ações em massa | todos |
| `/certificados/[id]` | detalhe, histórico, segunda via, cancelar | todos (ações por permissão) |
| `/cursos` | lista com filtros por atributos | todos |
| `/cursos/novo`, `/cursos/[id]/editar` | formulário | todos |
| `/cursos/[id]` | página do curso + edições | todos |
| `/cursos/[id]/edicoes/[edicaoId]` | edição (lista de alunos, relatório, ZIP) | todos |
| `/alunos` | lista e busca | todos |
| `/alunos/[id]` | perfil do aluno | todos |
| `/templates` | lista | todos |
| `/templates/[id]` | editor | todos (desktop) |
| `/dashboards/cursos`, `/dashboards/alunos` | análises | todos |
| `/ferramentas?secao=generate\|separate\|merge` | ferramentas (gerar, separar, agrupar) | todos (desktop para separar/agrupar) |
| `/ferramentas/historico` | histórico | todos |
| `/configuracoes` | aba Conta: nome, senha, 2FA (ligar/desligar) | todos |
| `/configuracoes/usuarios` | convidar, nível, desativar | **owner** |
| `/configuracoes/listas` | origens, programas, áreas | **owner** |
| `/configuracoes/registro` | audit log | **owner** |
| `/configuracoes/excluidos` | restaurar alunos, cursos, edições | **owner** |
| `/conta` | redireciona para `/configuracoes` | todos |

"Todos" = admin e owner logados.

## 4. Fluxos principais

```
Emitir:      Importar → (edição por curso) → conferir → confirmar
             → Lotes › Novo → selecionar pendentes → gerar PDF único (progresso)
             → [Certisign, fora do sistema]
             → Lotes › [lote] › Enviar retorno assinado (progresso) → certificados assinados

Consultar:   Buscar (Ctrl+K) → aluno / curso / código → página → baixar

Ferramenta:  Ferramentas › Separar → enviar PDF → papéis por página → prévia → separar
             → baixar (fica 7 dias no Histórico)
```

## 5. Padrões de interface

- **Trabalhos longos:** barra de progresso com "parte X de Y"; pode sair
  da tela e voltar (retoma).
- **Ações críticas:** confirmação digitando o nome do item.
- **Listas:** filtros na URL (link compartilhável), paginação, exportar
  CSV/Excel, ações em massa nas linhas selecionadas.
- **Vazio:** cada lista vazia explica o próximo passo ("Nenhum curso.
  Cadastre o primeiro").
- **Migalhas** no topo das páginas internas (`Cursos › Fluência IA › Turma Nov/2026`).
