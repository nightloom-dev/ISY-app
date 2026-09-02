# FRONT ↔ BACK — контракт фронтенда и бэкенда

Что отдаёт каждый эндпоинт UI, откуда он это берёт и что осталось нереализованным.
Фронтенд ходит в API из server components через `frontend/src/lib/api.ts`; моков нет.

Источники: `TZ.md`, `frontend/layout/{HOMEPAGE_SPEC,COMPONENTS,DESIGN_SYSTEM,DESIGN_SYSTEM_PATCH}.md`,
типы `frontend/src/lib/isy.ts`, схема `backend/server/prisma/schema.prisma`.

---

## A. Эндпоинты

| # | Метод и путь | UI-контекст | Ответ | Статус |
|---|---|---|---|---|
| A1 | `GET /r/:analysisId` | Ссылка «full report» из sticky-комментария (`report.ts:reportLink`) | 302 на `<PUBLIC_WEB_URL>/pr/:analysisId` | **Готов** (`routes/reports.ts`). Отдельного серверного рендера нет: страница — фронтовая |
| A2 | `GET /api/v1/prs` | Triage Zone 1 «ACTIVE», `WidePRCard`, а также Cmd+K switcher | `{ prs: ActivePR[] }` | **Готов** (`routes/dashboard.ts`). Последний непровальный `Analysis` на каждый (repo, pr) |
| A3 | `GET /api/v1/history?limit&offset` | Triage Zone 2 «HISTORY», `Logbook` | `{ rows: LogbookRow[], total }` | **Готов.** Пагинация по `Analysis.createdAt DESC`, `outcome != error` |
| A4 | `GET /api/v1/hotspots?window=week` | Aside «HOT SPOTS» (max 6) | `{ items: HotSpot[], sessions }` | **Готов.** Группировка `signal.files` за 7 дней |
| A5 | `GET /api/v1/system` | Aside «SYSTEM», `SystemStatus` | `{ webhook, lastSyncAt, connectedRepos, agentsSeen }` | **Готов.** `lastSyncAt` — ISO либо `null`; строку «2m ago» делает страница через `age()` |
| A6 | `GET /api/v1/repos` | `PageHeader`, селектор репозиториев | `{ repos: {id, name, active}[] }` | **Готов.** `id` = `name` = полное имя (`acme/api`); `active` — счёт по A2 |
| A7 | `GET /api/v1/reports/:id` | Страница `/pr/[id]`, `ReportView` | `ReportViewData` | **Готов** (`report-view.ts`). Без авторизации — доступ по неугадываемой ссылке (§9). Транскрипта в ответе нет: это девять десятых его веса, а открывает драйвер меньшинство читателей — см. A7a. Оба ответа несут `ETag` и `cache-control: private, no-cache`, а собранный вью держится в памяти сервера по ключу «анализ + время правки его сессий»: сборка читает и парсит все транскрипты с диска, и делать это дважды на открытие драйвера незачем |
| A7a | `GET /api/v1/reports/:id/transcript` | Драйвер отчёта, при первом наведении на отчёт | `{ transcript: TranscriptMessageData[] }` | **Готов.** Тот же доступ по ссылке. Фронт ходит не сюда напрямую, а в свой роут `GET /pr/:id/transcript`: подсветку накладывает сервер Next (`lib/highlight.ts`), грамматики Shiki в браузер не отправляются; ответ Next кэшируется браузером на 5 минут |
| A8 | `GET /api/v1/me` | CLI (`client/src/api.ts:verifyToken`) | `{ id, githubId, githubLogin }` | **Готов** |
| A10 | `GET /api/v1/notes?repo&branch&pr` | CLI (`isy notes`) | `{ repo, prNumber, branch, analysisId, notes[] }` | **Готов.** Сигналы последнего непровального `Analysis`, каждый с готовым промптом (`report.ts:agentPromptText`) |
| A11 | `GET`/`PUT /api/v1/settings` | CLI (`isy settings`) | `{ settings }` | **Готов.** `User.settings`, ключи как в `.isy.yml`; PUT принимает объект целиком и отвечает тем, что реально сохранено |
| A12 | `GET`/`PUT /api/v1/settings` | Страница `/settings`, `SettingsView` | `{ settings }` | Тот же A11: страница читает его в server component, а пишет из браузера через rewrite |
| A13 | `GET /api/v1/repo-config?repo` | Страница `/settings`, правая колонка | `{ repo, source, raw, config, effective, categories }` | **Готов.** `.isy.yml` дефолтной ветки + результат `repo-config.ts:narrow` с личными настройками. `source`: `file` / `defaults` (файла нет) / `unavailable` (инсталляция неизвестна) |
| A9 | `GET /api/v1/prs/:id/status` | — | — | **Не сделан и не нужен.** Обновление статуса покрыто рефетчем A2 (см. B) |

Авторизация: `Authorization: Bearer` (CLI) либо кука `isy_token` (браузер) — одна и та же
строка `ApiToken`, один guard `auth.ts:authenticate`. Браузерный вход — `/auth/github?web=1`,
выход — `POST /auth/logout`.

**Скоуп данных.** У `Analysis` нет владельца, поэтому все эндпоинты фильтруются по
`auth.ts:userRepos` — репозитории, для которых пользователь загружал сессии.

> `ponytail: «кто загрузил — тот и видит», а не права GitHub. Заменить на членство в
> инсталляции, когда появится таблица Installation (D8)`

---

## B. Свежесть данных

WebSocket не поднимался и по макетам не требуется (HOMEPAGE_SPEC §7). Вместо него
`frontend/src/components/auto-refresh.tsx` — `router.refresh()` раз в 30 секунд, только
когда вкладка видима. Этого хватает, чтобы карточка доехала из `pending` в `ready`.

Поднимать WS/SSE — только если поллинг начнёт заметно врать по задержке.

---

## C. DTO

Серверные типы — `backend/server/src/{dashboard,report-view,serialize}.ts`, фронтовые
зеркала — `frontend/src/lib/isy.ts`. Сервер отдаёт уже фронтовые severity и имена агентов,
на стороне фронта ничего не переводится.

| # | DTO | Где живёт | Замечания |
|---|---|---|---|
| C1 | `ReportViewData` | `report-view.ts:buildReportView` | Собирается из `Analysis.signals` + транскриптов с диска. Ни модели, ни GitHub. Лента отдаётся не плоским `feed`, а `sessions: ReportSession[]` — см. C1a |
| C1a | `ReportSession` | там же | Одна секция отчёта = одна сессия, в порядке старта. Сессии больше не склеиваются в одну ось: у каждой свой ноль (`+00:00`), своя дата (`startedAt` — абсолютное время её первого узла), своя длительность (**активная**: тишина ≥ 30 мин из неё вычтена, см. C2), свой `agent` и `model`. `model` берётся из первой записи транскрипта с `message.model` — колонки для него нет и не нужно; `id` — `Session.claudeSessionId`, его же печатает шапка драйвера. `endedAtSec` — `t` последнего узла, под ним рисуется закрывающая строка секции. Сессия, транскрипт которой не читается, остаётся секцией с пустым `items`. `MAX_ROWS` (2000) — бюджет страницы, а не секции, и считается **в строках**: бюджет тратится после `groupNodes`, потому что прогон из сорока вызовов — одна строка, а поглощённые им `thinking` и реплики — ни одной. Тратится по порядку, режется хвост, но каждой секции гарантирована доля `MAX_ROWS / число сессий`: секция, которой не досталось ничего, показывала заметки над пустой лентой и читалась как сломанные часы |
| C2 | `FeedItem[]` = node / group / insight / pause | `report-view.ts:feedNodes`, `groupNodes` | Группа — 3+ подряд нод одного прогона. Узел продолжает прогон, если совпал `target` с предыдущим действием (правка файла остаётся с его чтением) либо совпал kind (проход по десяти файлам — один проход); рвут прогон пауза > 90 с и пользовательский ход. `label` = глагол по старшему kind + цель: `Edited core.py` при одной цели, `Explored 16 files` при нескольких; целей нет (shell) — `label` пуст и фронт печатает `KIND_PLURAL`. `durationSec` = `last.t − first.t` (маркера границ в транскрипте нет), `absorbed` = сколько `thinking`/реплик прогон поглотил. Прогон, схлопнувшийся до одной строки, отдаётся нодой, а не группой: панель ради одной строки — клик без выгоды. `pause` — тишина ≥ 30 мин (`PAUSE_SEC`, то же число, что `PAUSE_MS` детектора `stale_context`): `report-view.ts:extractPauses` вычитает её из `t` всех узлов ниже и отдаёт строкой. Меряется от **конца** прошлой работы (`ToolUse.result.timestamp`, его `feedNodes` собирает в карту `ends`), а не от её начала: между двумя стартами лежит и работа инструмента, и тишина после него, и вычитание всего интервала целиком съедало сорок минут честного `npm test`. `t` — где работа встала (активные часы), `gapSec` — сколько тишина длилась по стенным часам, `resumedAt` — абсолютный момент возобновления, `dayBreak` — тишина перешагнула календарный день (UTC), и тогда строка печатает дату: перерыв на два часа и возвращение утром — разные вещи. Паузы за хвостом бюджета строк не отдаются |
| C3 | `FeedNodeData` | там же | `t` — секунды от первого узла **своей секции**, а не от `startedAt` сессии: перед первым действием агента лежат записи, которые лента не рисует, и отчёт, открывающийся на `+04:48`, читается как обрезанный; запись без метки времени наследует время предыдущей, а `ReportSession.startedAt` — абсолютное время того же первого узла. `label` тула несёт его аргумент, путь — относительно `cwd` сессии (вне неё — `…/` и два последних сегмента); промпты и `thinking` не цитируются (§11.1) — у них лейблы «User message» / «Thinking». Записи субагента помечены префиксом `Subagent · ` (§14). `target` — basename файлового аргумента (у Bash его нет намеренно), `path` — полный путь, если лейбл его укоротил (уходит в тултип строки), `quiet` — `thinking` и реплика ассистента, `repeat` — сколько одинаковых подряд вызовов свёрнуто в строку, `absorbed` — сколько `thinking`/реплик строка поглотила |
| C4 | `TranscriptMessageData[]` | `report-view.ts:transcriptMessages` | Едет отдельным запросом (A7a), а не со страницей. `role: tool` разворачивает `tool_result` (`lines` = число строк вывода); `diff` — из аргументов Edit/Write. `thinking` в транскрипт не попадает вовсе |
| C5 | `FrictionIndex` | `report-view.ts:frictionIndex` | `score` — из сигналов и только из них (см. ниже); `iterations` = Σ `meta.editToolUses`, `durationSec` = Σ активных длительностей сессий (индекс — про PR целиком, а не про секцию; сессия, простоявшая ночь, ночи не стоила), `tokens` = `tokensIn + tokensOut` |
| C6 | `ActivePR`, `LogbookRow`, `HotSpot`, `PRSummary` | `dashboard.ts` | `PRSummary` для switcher'а — подмножество `ActivePR`, отдельного эндпоинта нет |
| C7 | `UnifiedDiffData` | `report-view.ts:diffOfEdit` | Из `old_string` / `new_string` вызова (у `MultiEdit` — из каждой пары в `edits`), не из диффа PR. Настоящие ханки с тремя строками контекста, заголовок `@@ -a,b +c,d @@`. Номера строк (`oldNum` / `newNum`) относительны фрагменту, а не файлу: где он стоял в файле, из транскрипта не узнать. Знак `+`/`-` в `text` не входит — его несёт `kind`. Обрезается на 80 строках, отброшенное считает `truncated`. Подсветку синтаксиса накладывает фронт (`lib/highlight.ts`), в API её нет |

**Friction score** (`frictionScore`): худший сигнал выбирает полосу — CLEAN 1–4,
FRICTION 5–7, CRITICAL 8–10 — количество двигает внутри полосы. Объём правок в скор
не входит намеренно: иначе список PR не смог бы показать то же число, не открывая
транскрипт. Один критический сигнал никогда не печатается как CLEAN.

> `ponytail: полосы не откалиброваны на корпусе, §12 задаёт числа честно`

---

## D. Поля данных

| # | Поле | Статус |
|---|---|---|
| D1 | `Session.agent` | **Готово.** Клиент шлёт `agent` в payload (§4.5), колонка в схеме, маппинг `serialize.ts:uiAgent`. `gemini-cli` есть в enum фронта, но наполнять его нечем — адаптера нет |
| D2 | `Analysis.prTitle`, `prBranch` | **Готово.** Берутся из `pull_request` вебхука, без `GET /pulls/{n}` |
| D3 | Статус PR `ready/pending/reanalyzing` | **Готово** как рантайм-резолвер `dashboard.ts:statusOf` поверх `Job`. Колонки нет и не нужно |
| D4 | Время последнего прогона по PR | **Готово.** `latestPerPr` берёт первую строку из отсортированной выборки = `max(createdAt)` |
| D5 | Разрыв severity | **Закрыт.** `serialize.ts:uiSeverity`, `high→critical`, `medium→friction`, `low→assumption` |
| D6 | `anchorId` инсайта | **Закрыт.** Id сообщения транскрипта = `<uuid записи>-<индекс блока>`, инсайт резолвит `Signal.anchor.uuid` в него |
| D7 | `hotSpotSessions` | **Готово.** `distinct sessionIds` за 7 дней |
| D8 | `connectedRepos` | **Обходной путь.** Считается как `distinct Session.repoFullName`, а не по инсталляциям GitHub App — таблицы `Installation` по-прежнему нет |
| D9 | Liveness вебхука | **Обходной путь.** Счётчик в памяти процесса (`routes/webhooks.ts:webhookHealth`): сбрасывается при рестарте, один инстанс не видит трафик другого. Таблица метрик — апгрейд |
| D10 | Пометка субагентов | **Готово** в фиде (префикс лейбла). В `Analysis.signals` по-прежнему не попадает |
| D11 | `sizeBytes` / `rawPath` | **Готово** |
| D12 | Тайтл закрытого PR | **Закрыто** через D2 — кэш в `Analysis`, GitHub для этого не нужен |
| D13 | Повторы в фиде и в ящике | **Закрыто.** Транскрипт может держать один и тот же момент дважды (перезапись турна логом агента, привитая ветка отката, копия истории при resume). `report-view.ts:distinctBlocks` отдаёт фиду и транскрипту по одной строке на момент: вызов — по id, сообщение — по словам и миллисекунде. Индекс блока сохраняется, поэтому `anchorId` (D6) не меняется. Причину повтора в конкретном файле показывает `npm run inspect-transcript -w isy-server -- <путь>` |

---

## E. Что осталось

| Тема | Состояние |
|---|---|
| Права на репозиторий | Скоуп «кто загрузил сессию, тот и видит». Настоящие права GitHub — перед внешним пилотом |
| Отчёт по ссылке без проверки прав | Осознанный риск §11.3, не изменился |
| Таблица `Installation` | Нет. Пока хватает `distinct Session.repoFullName` (D8) |
| Метрики вебхука | В памяти процесса (D9) |
| Realtime | Поллинг вместо WS (см. B) |
| `gemini-cli` | В enum фронта есть, адаптера в клиенте нет |
| Логи вызовов модели (`$ISY_DATA_DIR/llm/`) | API поверх них нет и не планируется |
| «Load more» в логбуке | Клиентская пагинация по уже загруженной странице (100 строк). Счётчик показывает настоящий `total`; за 100-й строкой архив не листается |
