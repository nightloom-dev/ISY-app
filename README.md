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

## Деплой

Корневой `Dockerfile` собирает только `isy-server` и работает на любом PaaS с поддержкой Docker (Railway, Fly, Render). Отдельных `railway.json` / `fly.toml` / `render.yaml` нет — хостинг ещё не выбран.

Что делает контейнер при старте: `prisma migrate deploy && node dist/index.js`. Отдельная release-команда в PaaS не нужна.

Проверка локально:

```bash
docker build -t isy-server . && docker run --rm --network host -e DATABASE_URL=postgresql://postgres:postgres@localhost:5433/isy isy-server
```

На стороне PaaS нужно:

1. Подключить managed Postgres и прокинуть `DATABASE_URL`.
2. Заполнить остальные переменные из `backend/server/.env.example`.
3. Указать healthcheck-путь `/healthz`.
4. `PUBLIC_BASE_URL` — публичный URL приложения, выданный хостингом. Он же идёт в настройки GitHub App: callback `<PUBLIC_BASE_URL>/auth/github/callback`, webhook `<PUBLIC_BASE_URL>/webhooks/github`.

`PORT` задаёт PaaS, приложение его читает; слушаем `0.0.0.0`.

`GITHUB_APP_PRIVATE_KEY` — многострочный PEM. Большинство дашбордов ломают переносы строк при вставке, так что ключ кладётся в base64 (`base64 -w0 key.pem`) и декодируется при чтении.

## Окружение

Переменные — `backend/server/.env` (список в `backend/server/.env.example`). Локальный Postgres в Docker на порту 5433: системный PG на машине занимает 5432.
