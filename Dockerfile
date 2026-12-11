# syntax=docker/dockerfile:1
# Une seule image : le serveur Hono sert l'API et le build Vite.

FROM node:24-bookworm-slim AS base
WORKDIR /app

# ---- deps (dev incluses, nécessaires au build) ----
FROM base AS deps
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci

# ---- build client + serveur ----
FROM base AS builder
# npm workspaces remonte toutes les dépendances dans node_modules racine.
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

# ---- deps de prod uniquement ----
FROM base AS prod-deps
COPY package.json package-lock.json ./
COPY client/package.json client/
COPY server/package.json server/
RUN npm ci --omit=dev --workspace server

# ---- runner ----
FROM base AS runner
ENV NODE_ENV=production \
    PORT=3000 \
    DATA_DIR=/data \
    STATIC_DIR=/app/client/dist
RUN groupadd -r app && useradd -r -g app app \
    && mkdir -p /data && chown -R app:app /data

COPY --from=prod-deps --chown=app:app /app/node_modules ./node_modules
COPY --from=builder --chown=app:app /app/server/dist ./server/dist
COPY --from=builder --chown=app:app /app/server/package.json ./server/package.json
COPY --from=builder --chown=app:app /app/server/data ./server/data
COPY --from=builder --chown=app:app /app/client/dist ./client/dist

USER app
EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --start-interval=2s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/dist/index.js"]
