# ISY (I See Ya)

Анализ процесса работы AI-агента по транскриптам, отчёт в pull-request. ТЗ: [`TZ.md`](TZ.md).

## Поддерживаемые CLI

`isy init` ставит хуки в каждый CLI, который найден на машине, и ни в один из отсутствующих.

| CLI | Транскрипты | Хуки |
|---|---|---|
| Claude Code | `~/.claude/projects/<slug>/*.jsonl` | `~/.claude/settings.json` |
| Kimi CLI | `~/.kimi/sessions/<md5(cwd)>/context.jsonl` | `~/.kimi/config.toml` |
| Codex CLI | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` | `~/.codex/hooks.json` |

Форматы транскриптов разные, всё после парсинга — общее: адаптеры в
[`backend/client/src/agents/`](backend/client/src/agents/) приводят запись к одной форме, а
детекторы, редакция и загрузка ничего про конкретный CLI не знают. Что именно теряется на
каждом адаптере и почему — в [`fixtures/CALIBRATION.md`](fixtures/CALIBRATION.md).

Отдельно про Codex: его payload хука совпадает с payload Claude Code поле в поле, поэтому
хуки Codex передают `--agent codex` явно. Codex просит подтвердить новый хук при следующем
запуске — до подтверждения он не выполняется.

## Структура

```
backend/
  client/   # CLI `isy`: init, status, upload, logout, analyze
  server/   # Fastify API, Prisma, Postgres
frontend/   # Next.js 16 web dashboard (App Router, Tailwind v4, shadcn/ui)
```

## Установка

```bash
npm install
docker compose up -d            # Postgres 16 на localhost:5433
cp backend/server/.env.example backend/server/.env
npm run db:generate -w isy-server                # Prisma Client в src/generated (в git не хранится)
```

Миграции уже есть в репозитории, создавать заново не нужно. Новая миграция после правки схемы — `npm run db:migrate -w isy-server -- --name <имя>`.

## Настройки репозитория

Файл `.isy.yml` в корне ветки PR. Все поля опциональны, отсутствующий файл — дефолты,
битый YAML — лог и дефолты (PR не блокируется).

```yaml
disabled: false            # выключить ISY на репозитории целиком

categories:                # какие категории публиковать; пустой список — молчать обо всём
  - test_modified_to_pass
  - unverified_fix
  - destructive_command

thresholds:
  publish_confidence: 0.7  # ниже — комментарий не появляется
  display_confidence: 0.5  # ниже — сигнал есть в отчёте, но не в комментарии
  max_signals: 8

ignore_paths:              # сигналы, где все файлы попали под маску, отбрасываются
  - "vendor/**"
  - "**/*.generated.*"
```

Категории и пути режутся до платных стадий: выключенная категория не оплачивает триаж
и не поднимает вес до глубокого разбора.

Ключи категорий: `abandoned_approach`, `unverified_assumption`, `known_gap`,
`test_modified_to_pass`, `external_dependency`, `unverified_fix`, `error_suppressed`,
`destructive_command`, `user_correction_ignored`, `stale_context`.

## Личные настройки

Поверх `.isy.yml` лежит слой аккаунта: он умеет только сужать. Категорию, которую
выключил репозиторий, личной настройкой не вернуть; порог можно поднять, но не опустить.

```bash
isy settings                                        # что сейчас стоит
isy settings set categories test_modified_to_pass,unverified_fix
isy settings set publish_confidence 0.85
isy settings set ignore_paths "vendor/**,docs/**"
isy settings set categories none                    # молчать обо всех категориях
isy settings unset categories                       # вернуть всё
```

Ключи те же, что в `.isy.yml`: `disabled`, `categories`, `publish_confidence`,
`display_confidence`, `max_signals`, `ignore_paths`. Хранятся на сервере
(`User.settings`), влияют и на комментарий в PR, и на `isy notes`, и на страницу отчёта.

Если сессии в PR от нескольких человек, слои складываются в сторону разговорчивости:
категория скрыта, только если её скрыли все; порог действует, только если его подняли все.
Иначе чужая тишина глушила бы находку тому, кто о ней не просил.

## Заметки в терминале

```bash
isy notes                 # заметки по текущей ветке, каждая — готовый промпт для агента
isy notes --pr 12         # когда ветка уже уехала
isy notes | claude -p -   # сразу отдать агенту чинить
```

Те же находки, что и в комментарии PR. Чинит новая сессия: промпт самодостаточен —
файл, строка, что случилось, что сделать.

## Разработка

```bash
npm run dev -w isy           # CLI
npm run dev -w isy-server    # API на http://localhost:3000
npm run dev -w frontend      # Web на http://localhost:3001 (проксирует /api и /auth в API)
npm run build                # tsc по всем воркспейсам
npm run test                 # node:test
npm run typecheck
```

Калибровка стадии 0:

```bash
npm run fixtures            # пересобрать наведённые сессии во всех форматах
npm run calibrate           # сверка с fixtures/expected
npm run calibrate:adapters  # Kimi и Codex против Claude на одной и той же работе
npm run calibrate:corpus    # реальный корпус ~/.claude/projects
```

Health check: `curl localhost:3000/healthz` → `{"ok":true}`

Веб-интерфейс требует входа: открыть http://localhost:3001, он редиректит на
`/auth/github?web=1`, а тот — на GitHub. После возврата кука `isy_token` ставится на
origin фронтенда (через прокси из `next.config.ts`), и server components ходят в API
с ней. Выход — `POST /auth/logout`.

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
5. `PUBLIC_WEB_URL` — публичный URL фронтенда: туда возвращается браузер после входа и
   туда же редиректит `/r/:analysisId` из комментария в PR. Если фронт и API на одном
   домене, переменную можно не задавать — по умолчанию берётся `PUBLIC_BASE_URL`.
   Когда домены разные, в список callback-URL GitHub App нужно добавить второй адрес —
   `<PUBLIC_WEB_URL>/auth/github/callback`: браузерный вход возвращается через фронтенд,
   иначе кука сессии ставится на домен API и дашборд её не видит.

Для текущего деплоя это:

```
PUBLIC_BASE_URL=https://isy-production.up.railway.app
```

`PORT` задаёт PaaS, приложение его читает; слушаем `0.0.0.0`.

`GITHUB_APP_PRIVATE_KEY` — многострочный PEM. Большинство дашбордов ломают переносы строк при вставке, так что ключ кладётся в base64 (`base64 -w0 key.pem`) и декодируется при чтении.

## Prisma

Версия 7: подключение задаётся не в `schema.prisma`, а в [`backend/server/prisma.config.ts`](backend/server/prisma.config.ts); клиент требует драйвер-адаптер (`@prisma/adapter-pg`) и создаётся в [`backend/server/src/db.ts`](backend/server/src/db.ts). Клиент генерируется в `src/generated/prisma` и в git не коммитится — после клона и после правки схемы нужен `db:generate`.

## Промты стадий 1 и 2

Каждый вызов модели пишется файлом на тот же диск, где лежат транскрипты:

```
$ISY_DATA_DIR/llm/<owner>_<repo>/pr-<номер>/<время>-stage{1,2}-attempt<N>.json
```

Внутри — `system`, `user` (распакованный JSON запроса), `response` либо `error`, модель, токены,
стоимость и длительность. Читается прямо на сервере:

```bash
ls backend/server/data/llm/acme_repo/pr-42/ && cat backend/server/data/llm/acme_repo/pr-42/*-stage2-*.json
```

API поверх этих файлов нет — только чтение с диска. Выключается `ISY_LLM_LOG=0`. Ничего их не
чистит: промт стадии 2 несёт транскрипты целиком, так что за объёмом на томе нужно следить.

## Окружение

Переменные — `backend/server/.env` (список в `backend/server/.env.example`). Локальный Postgres в Docker на порту 5433: системный PG на машине занимает 5432.
