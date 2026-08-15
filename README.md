# ISY (I See Ya)

Анализ процесса работы AI-агента по транскриптам Claude Code, отчёт в pull-request. ТЗ: [`TZ.md`](TZ.md).

## Структура

```
backend/
  client/   # CLI `isy`: init, status, upload, logout, analyze
  server/   # Fastify API, Prisma, Postgres
```

## Установка

```bash
npm install
docker compose up -d            # Postgres 16 на localhost:5433
cp backend/server/.env.example backend/server/.env
npm run db:migrate -w isy-server -- --name init   # первая миграция уже есть, не нужна
```

## Разработка

```bash
npm run dev -w isy           # CLI
npm run dev -w isy-server    # API на http://localhost:3000
npm run build                # tsc по всем воркспейсам
npm run test                 # node:test
npm run typecheck
```

Health check: `curl localhost:3000/healthz` → `{"ok":true}`

## Окружение

Переменные — `backend/server/.env` (список в `backend/server/.env.example`). Локальный Postgres в Docker на порту 5433: системный PG на машине занимает 5432.
