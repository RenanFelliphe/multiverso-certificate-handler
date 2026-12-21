# Central de Certificados — Rio Pomba Valley

Plataforma para **emitir, assinar, guardar e consultar** os certificados
dos cursos do programa Rio Pomba Valley (Multiverso, IBM SkillsBuild,
Microsoft…).

Hoje o sistema é **sem estado**: lê um CSV, gera os PDFs, separa o PDF
assinado pelo Certisign e esquece tudo. O destino, descrito em
[`docs/`](docs/roteiro.md), é acompanhar **cada certificado ao longo do
fluxo**, do CSV importado até o PDF assinado guardado. O sistema também
terá cadastro de cursos, edições e alunos, templates editáveis na
plataforma e dashboards.

```
CSV/.xlsx importado → certificado pendente → lote de assinatura (PDF único)
                    → [Certisign, fora do sistema] → retorno assinado
                    → certificado final guardado, consultável e baixável
```

---

## Onde estamos

| Marco | Entrega | Status |
|---|---|---|
| M0 | Sistema funcionando pela interface, sem banco | ✅ |
| M1 | Documentação e schema do banco | ✅ |
| M2 | Ferramentas novas sem banco (separador e agrupador) + código compartilhado | ✅ |
| M3 | Supabase no ar + API com login, 2FA e processamento em partes | 👤 código pronto; falta provisionar o Supabase |
| M4 | Cadastros: cursos (atributos e listas), edições e alunos | ✅ |
| M5–M12 | Importação, templates, emissão oficial, consulta, editor, dashboards, configurações | ⬜ |

Ordem completa e justificativa no [roteiro](docs/roteiro.md).

**O que já funciona** (pela interface web ou pelo terminal):

- **Gerar**: CSV de alunos → um PDF por aluno (ZIP) ou um PDF único, com
  conferência de cada linha antes de gerar.
- **Separar**: divide qualquer PDF, com controle de páginas e prévia no
  navegador. Também reconhece o bloco do Certisign (protocolo + QR Code,
  de tamanho variável) e o anexa a cada certificado.
- **Agrupar**: junta vários PDFs na ordem escolhida.
- **Cadastros**: cursos com atributos para análise (origem, programa e
  área em listas gerenciadas pelo owner), edições de cada curso e alunos
  (busca e correção de dados). Carga inicial: `pnpm --filter backend seed`.

## O que o sistema vai ser

| Área | O que faz | Design |
|---|---|---|
| **Emissão** | Importar CSV/.xlsx por edição, conferir homônimos e duplicados, montar o lote de assinatura, receber o retorno assinado | [banco de dados](docs/banco-de-dados/design.md) |
| **Cadastros** | Cursos (com atributos e listas gerenciadas), edições/turmas, alunos com página própria, mesclar e excluir com restauração | [cursos, alunos e dashboards](docs/cursos-alunos-dashboards/design.md) |
| **Templates** | Editor de certificados na plataforma, com variáveis, várias páginas e versões publicadas. O que aparece no editor é exatamente o que sai no PDF | [templates](docs/templates/design.md) |
| **Ferramentas** | Gerar, separar e agrupar PDFs no estilo iLovePDF, com predefinições e histórico (arquivos por 7 dias) | [ferramentas de PDF](docs/ferramentas-pdf/design.md) |
| **Análise** | Dashboards de cursos e de alunos, início com pendências, relatório da edição | [cursos, alunos e dashboards](docs/cursos-alunos-dashboards/design.md) |
| **Configurações** | Usuários (owner/admin), listas, registro de ações (audit log), itens excluídos | [banco de dados](docs/banco-de-dados/design.md) |

Mapa de telas e rotas em [navegação](docs/navegacao.md).

## Arquitetura

```
Navegador ──► Next.js (frontend/) ──/api/*──► API Node (backend/) ──► Supabase
                   │                                 │                ├─ Postgres
                   └── Supabase Auth (login) ◄───────┘ valida o token ├─ Storage
                                                                      └─ Auth
```

- **Só a API acessa dados e arquivos.** O navegador usa o Supabase apenas
  para login. As tabelas têm RLS ligado e nenhuma policy.
- **Trabalhos grandes são feitos em partes.** Lote, retorno assinado,
  geração e separação são divididos em partes (por exemplo, 25
  certificados cada). O navegador envia as partes uma por vez, com barra
  de progresso, e o trabalho continua de onde parou se a aba fechar.
- **Exclusão reversível** de alunos, cursos e edições. Certificados não
  são excluídos, são cancelados.
- **Login** com e-mail e senha, apenas por convite. A verificação em duas
  etapas (2FA) é obrigatória para o owner.
- **Código compartilhado** entre a API e o navegador em `packages/*`. Por
  isso a prévia no navegador dá o mesmo resultado que a API.

Detalhes e decisões em [arquitetura](docs/arquitetura/design.md).

> Desde o M3, a API e a interface precisam do Supabase: `backend/.env` e
> `frontend/.env.local` (veja os `.env.example` e a
> [fase 1 do plano do banco](docs/banco-de-dados/plano-implementacao.md#fase-1--provisionar-o-supabase-)).

## Estrutura

| Pasta | O que é |
|---|---|
| [`backend/`](backend/README.md) | API HTTP (Express) e comandos de terminal: gerar, separar, unir |
| [`frontend/`](frontend/README.md) | Interface web (Next.js) |
| `packages/page-planner/` | Planejador de páginas do separador (função pura, usada pela API e pela prévia no navegador) |
| `packages/template-engine/` | Motor de templates (esqueleto; implementado no M6) |
| `prisma/migrations/` | Schema do banco (SQL para o Supabase) |
| [`docs/`](docs/roteiro.md) | Design, planos de implementação e roteiro |

## Como rodar

Pré-requisitos: Node.js 20.12+, pnpm 11, um projeto Supabase e o binário
[`qpdf`](https://qpdf.sourceforge.io), usado para abrir os PDFs
criptografados do Certisign.

```bash
pnpm install          # instala tudo (na raiz)
pnpm dev:api          # API em http://localhost:4000
pnpm dev:web          # interface em http://localhost:3000
pnpm test             # testes de todos os projetos
pnpm typecheck        # checagem de tipos de todos os projetos
pnpm build            # pacotes + API + interface
```

Os pacotes em `packages/*` compilam para ESM (Next.js) e CommonJS (API).
`dev:api`, `dev:web`, `test` e `build` já os compilam antes.

## Documentação

Comece pelo [roteiro](docs/roteiro.md). Cada área tem um `design.md`
(o quê e por quê) e um `plano-implementacao.md` (fases e tarefas):

- [Arquitetura e operação](docs/arquitetura/design.md)
- [Navegação e mapa do sistema](docs/navegacao.md)
- [Banco de dados](docs/banco-de-dados/design.md) · [plano](docs/banco-de-dados/plano-implementacao.md)
- [Cursos, alunos e dashboards](docs/cursos-alunos-dashboards/design.md) · [plano](docs/cursos-alunos-dashboards/plano-implementacao.md)
- [Templates](docs/templates/design.md) · [plano](docs/templates/plano-implementacao.md)
- [Ferramentas de PDF](docs/ferramentas-pdf/design.md) · [plano](docs/ferramentas-pdf/plano-implementacao.md)

## Fora do escopo

- Importar certificados antigos: o sistema começa do zero.
- Integração por API com o Certisign: ainda em verificação. Por
  enquanto, o envio e o retorno continuam manuais.
- Página pública de validação: não está planejada. Cada template decide
  se imprime o código de verificação.
- Envio de certificados por e-mail.
