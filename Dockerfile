# Imagem da API (backend/) para hospedar em container: Render, Railway ou Fly.
# Construa a partir da raiz do repositório (o backend usa os pacotes de packages/*):
#
#   docker build -t certificados-api .
#   docker run -p 4000:4000 --env-file backend/.env certificados-api
#
# As variáveis (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, DATABASE_URL, APP_URL…)
# vêm do ambiente do serviço; nenhum .env entra na imagem (.dockerignore).

# ---- build: instala tudo, compila os pacotes e a API --------------------------
FROM node:24-slim AS build
RUN npm install -g pnpm@11.21.0
WORKDIR /repo

# Só os manifestos primeiro, para o cache das dependências sobreviver a mudanças no código.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY scripts/ scripts/
COPY backend/package.json backend/
# O frontend entra só pelo manifesto, para o lockfile do workspace bater.
COPY frontend/package.json frontend/
COPY packages/page-planner/package.json packages/page-planner/
COPY packages/template-engine/package.json packages/template-engine/
RUN pnpm install --frozen-lockfile --filter "backend..."

COPY packages/ packages/
COPY backend/ backend/
RUN pnpm --filter "./packages/**" run build \
 && pnpm --filter backend run build \
 && pnpm --config.inject-workspace-packages=true --filter backend deploy --prod /app
# inject-workspace-packages: os pacotes @certificados/* entram COPIADOS em /app
# (com --legacy viravam links para /repo/packages, que não existe na imagem final).
# /app é o mesmo caminho do estágio final, então os links internos do pnpm valem lá.

# ---- runtime: só o necessário para rodar ---------------------------------------
FROM node:24-slim
# qpdf abre os PDFs criptografados que voltam do Certisign (pdfDecrypt.ts).
RUN apt-get update \
 && apt-get install -y --no-install-recommends qpdf \
 && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production PORT=4000
WORKDIR /app
COPY --from=build --chown=node:node /app/ ./
USER node

EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Cargas iniciais, quando precisar: node dist/seed.js · node dist/templates/seed.js
CMD ["node", "dist/server.js"]
