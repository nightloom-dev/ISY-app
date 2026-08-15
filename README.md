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
npm run db:generate -w isy-server                # Prisma Client в src/generated (в git не хранится)
```

Миграции уже есть в репозитории, создавать заново не нужно. Новая миграция после правки схемы — `npm run db:migrate -w isy-server -- --name <имя>`.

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

Прод: **https://isy-production.up.railway.app** (Railway, база — `postgres.railway.internal` по приватной сети).

Корневой `Dockerfile` собирает только `isy-server` и работает на любом PaaS с поддержкой Docker. Отдельного `railway.json` нет: сервис настроен через дашборд.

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

Для текущего деплоя это:

```
PUBLIC_BASE_URL=https://isy-production.up.railway.app
```

`PORT` задаёт PaaS, приложение его читает; слушаем `0.0.0.0`.

`GITHUB_APP_PRIVATE_KEY` — многострочный PEM. Большинство дашбордов ломают переносы строк при вставке, так что ключ кладётся в base64 (`base64 -w0 key.pem`) и декодируется при чтении.

## Prisma

Версия 7: подключение задаётся не в `schema.prisma`, а в [`backend/server/prisma.config.ts`](backend/server/prisma.config.ts); клиент требует драйвер-адаптер (`@prisma/adapter-pg`) и создаётся в [`backend/server/src/db.ts`](backend/server/src/db.ts). Клиент генерируется в `src/generated/prisma` и в git не коммитится — после клона и после правки схемы нужен `db:generate`.

## Окружение

Переменные — `backend/server/.env` (список в `backend/server/.env.example`). Локальный Postgres в Docker на порту 5433: системный PG на машине занимает 5432.
