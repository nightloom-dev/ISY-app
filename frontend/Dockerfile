# syntax=docker/dockerfile:1

# Фронт — часть npm-workspace, зависимости ставятся из корневого манифеста,
# поэтому контекст сборки этого образа — корень монорепо, а не frontend/.

FROM node:22-slim AS deps
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY backend/client/package.json backend/client/
COPY backend/server/package.json backend/server/
COPY frontend/package.json frontend/
RUN npm ci

FROM node:22-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules node_modules
COPY package.json package-lock.json tsconfig.base.json ./
COPY backend/client/package.json backend/client/
COPY backend/server/package.json backend/server/
COPY frontend frontend
# next.config.ts читает API_URL на верхнем уровне модуля, а rewrites запекаются
# в routes-manifest.json во время next build. Это build-arg, а не runtime-env:
# менять адрес бэкенда без пересборки образа нельзя.
ARG API_URL=http://backend:3000
ENV API_URL=$API_URL
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build -w frontend

FROM node:22-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
# next start по умолчанию занимает 3000 — тот же порт, что и бэкенд.
ENV PORT=3001
ENV HOSTNAME=0.0.0.0
RUN groupadd -r nodejs && useradd -r -g nodejs nextjs
# В монорепо standalone сохраняет структуру workspace: server.js лежит
# в frontend/, общие зависимости — в корневом node_modules.
COPY --from=builder --chown=nextjs:nodejs /app/frontend/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/frontend/.next/static ./frontend/.next/static
USER nextjs
EXPOSE 3001
CMD ["node", "frontend/server.js"]
