# Certificados Multiverso — interface web

Interface (Next.js) para o fluxo completo de certificados, sem precisar de
terminal:

1. **Gerar certificados** — envia o CSV de aprovados, confere os alunos
   (com busca, filtro por curso e prévia do certificado), escolhe quem vai
   receber e gera um **PDF único para assinar** no Certisign ou um **ZIP**
   com um PDF por aluno.
2. **Separar PDF** — divide qualquer PDF escolhendo o papel de cada página
   (separar, excluir, anexar a todos) sobre as miniaturas, com prévia exata
   dos arquivos. A predefinição **Retorno Certisign** detecta o bloco final
   do Certisign (protocolo + QR Code, tamanho variável) e gera um PDF por
   aluno.
3. **Agrupar PDFs** — junta PDFs na ordem escolhida (arrastar, ordenar por
   nome, duplicar, remover), com miniatura e nº de páginas de cada um.
4. **Cadastros** (M4) — `/cursos` (lista com filtros na URL, `/cursos/novo`,
   `/cursos/[id]` com as edições, `/cursos/[id]/editar`), `/alunos` (busca e
   `/alunos/[id]` com edição dos dados) e, para owner,
   `/configuracoes/listas` (origens, programas, áreas). A barra lateral
   comum fica em `src/components/AppShell.tsx`; o cliente da API dos
   cadastros, em `src/lib/catalog.ts`.

As miniaturas e o texto das páginas são lidos no navegador com `pdfjs-dist`
(o worker é copiado para `public/` por `scripts/copy-pdf-worker.mjs` antes
do `dev`/`build`). A prévia do separador usa o mesmo planejador da API
(`@certificados/page-planner`, em `../packages/page-planner`).

Todo o processamento acontece na API em `../backend` (ver seção 8 do
README de lá).

## Rodando localmente

```bash
# na raiz do repositório (workspace pnpm)
pnpm install

# terminal 1 — API (precisa do qpdf instalado)
pnpm dev:api           # http://localhost:4000

# terminal 2 — interface
pnpm dev:web           # http://localhost:3000
```

**Login:** copie `frontend/.env.example` para `frontend/.env.local` com o
endereço e a chave **anon** do Supabase. O navegador usa o Supabase só para
entrar: `/login`, `/login/2fa` (código ou cadastro do aplicativo
autenticador, obrigatório para owner), `/recuperar-senha` e `/conta`. A
sessão ativa fica em `src/lib/auth.tsx`, que também encerra a sessão
depois de 2 h sem atividade. Toda chamada à API leva o token
(`src/lib/api.ts`).

**Trabalhos em partes:** gerar, separar e agrupar usam `src/lib/jobs.ts`.
Ele envia as partes uma por vez, mostra o progresso (`JobStatus`) e
guarda o trabalho em andamento no `localStorage`. Se a aba fechar, a
ferramenta oferece "Continuar" ao voltar.

O navegador só fala com a interface: as chamadas para `/api/*` são
repassadas para a API pelo próprio Next (`rewrites` em `next.config.ts`).
Para apontar para outra API, defina `API_URL` (padrão
`http://localhost:4000`). Em produção ela precisa estar definida **na hora
do `pnpm build`**, porque os rewrites são fixados no build.
