# FRONT ↔ BACK — реестр нереализованных на бэкенде возможностей

Контракт между фронтендом (макеты + компоненты) и бэкендом. Фронтенд сейчас на 100% моках
(`frontend/src/lib/mock.ts`), ни одного `fetch`/WebSocket. Прокси в `frontend/next.config.ts`:
`/api/*`, `/auth/*`, `/healthz`. Бэкенд реализовал весь пайплайн приёма и анализа
(upload → webhook → cascade → sticky-комментарий), но не отдаёт **ни одного** эндпоинта для UI.
Ссылка «full report» в PR-комментарии ведёт в 404 — страницы `/r/:analysisId` нет.

Источники: `TZ.md`, `frontend/layout/{HOMEPAGE_SPEC,COMPONENTS,DESIGN_SYSTEM,DESIGN_SYSTEM_PATCH}.md`,
типы `frontend/src/lib/{isy,mock}.ts`, схема `backend/server/prisma/schema.prisma`.

---

## A. Эндпоинты

| # | Метод и путь | UI-контекст | Ожидаемый запрос → ответ | Статус |
|---|---|---|---|---|
| A1 | `GET /r/:analysisId` | ТЗ §9. Ссылка «full report» из sticky-комментария (`report.ts:reportLink`). Страница без SPA | ТЗ §9: все сигналы (включая отсечённые по порогу отображения), ссылки на файлы в GitHub, таймлайн сессий, служебные данные прогона (стадии, токены, стоимость, длительность) | **Отсутствует.** Маршрута нет в `server/src/index.ts`. Данные готовы: `Analysis.signals`, `sessionIds`, `stage`, `outcome`, `tokensIn/Out`, `costUsd`, `durationMs` + сырьё транскриптов (`storage.readTranscript`) |
| A2 | `GET /api/v1/prs` | Triage Zone 1 «ACTIVE», `WidePRCard` | Без тела → `ActivePR[]` (mock.ts:195: id, score, status `ready/pending/reanalyzing`, agent, repo, number, branch, title, updatedAt, counts{critical,friction,assumption}, href) | **Отсутствует.** DB не хватает полей D1–D5; counts/score — агрегация по `Analysis.signals` |
| A3 | `GET /api/v1/history?limit&offset` | Triage Zone 2 «HISTORY», `Logbook` + «Load more» (5 → +20, mock.ts) | `{ rows: LogbookRow[]{date, repo, number, title, score, durationSec, insightCount, href}, total }` | **Отсутствует.** Нет `title` (D2), `score`/`durationSec` (C5). Пагинация по `Analysis.createdAt DESC` |
| A4 | `GET /api/v1/hotspots?window=week` | Aside «HOT SPOTS», `HotSpots` (max 6) | `{ items: {path, failures, dominant}[], sessions }` (mock.ts: HOT_SPOTS, HOT_SPOT_SESSIONS) | **Отсутствует.** Выводимо: распарсить `files` из `Analysis.signals`, группировка по файлу, dominant = мажоритарный severity, sessions = distinct `Analysis.sessionIds` за 7 дней |
| A5 | `GET /api/v1/system` | Aside «SYSTEM», `SystemStatus` | `{ webhook: live/down/degraded, lastSyncAt, connectedRepos, agentsSeen }` (mock.ts: SYSTEM) | **Отсутствует.** Не из чего собрать — liveness/инсталляции/agentsSeen см. D8, D9, D1 |
| A6 | `GET /api/v1/repos` | `PageHeader`, селектор репозиториев (скрыт при 1 репо, HOMEPAGE_SPEC §2.A) | `Repo[]{id, name, active}` (mock.ts: REPOS) | **Отсутствует.** Источник — инсталляции GitHub App (таблицы нет, D8) либо distinct `Session.repoFullName` |
| A7 | `GET /api/v1/reports/:id` (либо `/api/v1/prs/:id`) | Страница отчёта `/pr/[id]`, `ReportView` | `ReportViewData` = mock REPORT/REPORT_EMPTY (mock.ts:167): sessionId, startedAt, pr{title,repo,number,url}, breadcrumbRepo, friction{score,iterations,durationSec,tokens}, feed[], transcript[], switcherItems | **Отсутствует.** Нужен серверный билдер фида и транскрипта (C2–C4) и Friction Index (C5). Транскрипт есть как сырьё; парсер переиспользуется из пакета `isy` (server уже тянет `isy/parser`, `isy/stage0`) |
| A8 | `GET /api/v1/me` | Пока только CLI (`client/src/api.ts:verifyToken`), веб не вызывает | Реализован (routes/sessions.ts:117) | **Готов** для CLI. Для веб-дашборда авторизации нет — решение не принято (см. E5) |
| A9 | `GET /api/v1/prs/:id/status` (опция) | pending/reanalyzing без перезагрузки | `{ status, score, updatedAt }` | **Отсутствует.** Если делать поллинг — покрывает место WebSocket'а (см. B). Realtime вынесен за MVP |

---

## B. WebSocket-события

| Событие | UI-потребитель | Пейлоад | Статус |
|---|---|---|---|
| `analysis:updated` (опция) | Обновление `WidePRCard` pending/reanalyzing → ready без перезагрузки | `ActivePR` (та же форма, что A2) | **Не требуется по макетам.** HOMEPAGE_SPEC §7: «Realtime-обновление статуса (сейчас — при перезагрузке / poll)». MVP покрывается refetch `A2`. Поднимать WS/SSE только когда poll окажется недостаточно |
| Альтернатива WS: refetch `GET /api/v1/system` (A5) | Rail, точка-индикатор вебхука | — | Poll по таймеру |

---

## C. DTO (серверные типы, которых нет)

| # | DTO | Где потребляется | Контракт | Статус |
|---|---|---|---|---|
| C1 | `ReportViewData` | `/pr/[id]` → `ReportView` (report-view.tsx:19) | mock REPORT (mock.ts:167) + REPORT_EMPTY | **Нет.** Агрегирует A7 |
| C2 | `FeedItem[]` = node / group / insight | `Feed` (isy.ts:36–50) | node{id,t,kind,label,hasTrace}; group{id,kind,items,durationSec?}; insight{id,t,severity,body,anchorId} | **Нет.** Серверного билдера из транскрипта нет. Группу триггерит `>=4` подряд ноды одной kind (COMPONENTS §B), `durationSec` группы = `last.t − first.t` (маркер GroupStart/End в транскрипте отсутствует) |
| C3 | `FeedNodeData` | ноды фида | isy.ts:25. `label` — «Reading src/x» / «Editing src/x» / «pnpm test…», `kind` из 7 групп (isy.ts:62), `t` — секунды от старта сессии, `hasTrace` | **Нет.** Источник — `ContentBlock`/`ToolUse` из `isy/parser` |
| C4 | `TranscriptMessageData[]` | Drawer → `TranscriptMessage`, `UnifiedDiff` | isy.ts:179: id, role(user/assistant/tool), content, lines?, toolName?, diff?, defaultOpen? | **Нет.** `role: tool` разворачивает `tool_result` (lines = число строк вывода, свёрнутый заголовок «bash · N lines»); `diff` — из Edit/Write-блоков (old_string/new_string/hunk) |
| C5 | `FrictionIndex` {score 1–10, iterations, durationSec, tokens} | `SummaryPanel` (COMPONENTS §E), карточки, логбук | mock.ts:177. Пороги score: 1–4 CLEAN / 5–7 FRICTION / 8–10 CRITICAL | **Нет и не считается нигде.** Ни score (эвристика по сигналам/итерациям), ни iterations (правки/агрессивные ретраи). `durationSec` = Σ сессий (есть в `Session`), `tokens` = `Analysis.tokensIn + tokensOut` |
| C6 | `ActivePR`, `LogbookRow`, `HotSpot`, `SystemStatusData`, `PRSummary` | Triage + Cmd+K switcher | mock.ts:14, 195, 253, 341, 349; switcher — PRSummary (mock.ts:361) | **Нет.** Серверные эквиваленты по формам mock |
| C7 | `UnifiedDiffData` {file, lines[]} | Drawer, инлайн-доказательство insight'а | isy.ts:171–175; DiffLine{kind: meta/context/add/del, num?, text} | **Нет** серверной сериализации (фронтовый тип есть). Для insight'ов источник — файлы PR-диффа или edit-блоков |

---

## D. Вспомогательные поля данных (схема / модель / контракт)

| # | Поле | Нужно для | Где должно жить | Статус |
|---|---|---|---|---|
| D1 | `Session.agent` (AgentKind) | `WidePRCard.agent`, `SystemStatus.agentsSeen` (mock.ts) | клиент знает (`detectAgent`, `commands/upload.ts:133`), но **не шлёт**: `buildPayload` (`commands/upload.ts:54`) соответствует §4.5 без agent. В схеме `Session` поля нет | **Отсутствует.** Контракт §4.5 расширить опциональным `agent`, добавить колонку. **Плюс разрыв enum**: клиент знает только `claude/kimi/codex` (`agents/index.ts:AgentId`, третьего — `gemini` — нет вообще, фикстуры есть только для codex/kimi/claude); фронт ждёт `claude-code/codex-cli/kimi-cli/gemini-cli/unknown` (isy.ts:52). Нужен маппинг на сериализаторе вдобавок к колонке, `gemini-cli` пока нечем наполнять |
| D2 | `Analysis.prTitle` (и `prBranch`) | логбук, switcher, карточки — заголовок PR | у `Analysis` только `repoFullName, prNumber`. Добирать через GitHub API (`GET /pulls/{n}`) либо кэшировать в `Analysis`/`PrComment` | **Отсутствует.** Данные живут только в GitHub |
| D3 | Статус PR `ready/pending/reanalyzing` | `WidePRCard.status` | выводимо в рантайме: `Job(kind=analyze_pr, repo, pr).status` в `pending/running` → `pending` (или `reanalyzing`, если есть прошлый `Analysis`); иначе `ready` | Поля в схеме нет; нужен резолвер поверх `Job` + `Analysis` |
| D4 | Время последнего прогона по PR | сортировка карточек и логбука, `age()` (format.ts:37) | у `Analysis` только `createdAt`; каждый прогон создаёт новую строку | **Частично:** новая строка = новый `createdAt`; для `age` по PR — `max(createdAt)` на (repo, pr) |
| D5 | **Разрыв контракта severity** | все инсайты/бейджи | фронт: `critical/friction/assumption` (isy.ts:14); бэкенд: `low/medium/high` (stage2.ts:15) | **Разрыв.** Нужен маппинг на сериализаторе: `high→critical`, `medium→friction`, `low→assumption`. От него зависят `WidePRCard.counts` и бейджи |
| D6 | `anchorId` в insight | прокрутка Drawer и подсветка улики (COMPONENTS §G) | `Signal.anchor.uuid` — uuid записи JSONL; фронт ждёт `id` сообщения транскрипта (report-view.tsx:openInsight) | **Отсутствует маппинг** uuid → messageId при сборке C2/C4 |
| D7 | `hotSpotSessions` = «Based on N sessions this week» | футер `HotSpots` | count distinct `sessionIds` по Analysis за 7 дней | **Отсутствует.** Агрегат, поля нет |
| D8 | `connectedRepos` (инсталляции GitHub App) | `SystemStatus` | таблицы `Installation` нет; бэкенд держит один app-токен без учёта инсталляций (`github.ts`) | **Отсутствует.** Нужны либо миграция, либо счёт distinct `Session.repoFullName` |
| D9 | liveness вебхука: время последнего `POST /webhooks/github`, доля ошибок | `SystemStatus.webhook` (live/degraded/down) | в webhook-роуте (routes/webhooks.ts) пишется только лог, не метрика | **Отсутствует.** Нужна таблица-счётчик или метрик-запись |
| D10 | `isSidechain` / метка субагентов в отчёте | ТЗ §14 «Записи субагентов включаются, помечаются в отчёте» | парсер клиента знает (`ContentBlock.isSidechain`), в `Analysis.signals` не попадает | **Отсутствует** в сигналах/отчёте |
| D11 | `sizeBytes` / `rawPath` | отчёт A1 | уже есть в `Session` | **Готово** |
| D12 | PR-тайтл «старой» строки | логбук за закрытые PR | см. D2 | **Отсутствует** |

---

## E. Общий статус готовности

| Слой | Состояние |
|---|---|
| Сквозной бэкенд-пайплайн (upload, oauth CLI, webhook, очередь, каскад, sticky-комментарий) | **Готов** |
| HTTP для CLI (`/api/v1/me`, `/api/v1/sessions`) | **Готов** |
| Страница отчёта `/r/:analysisId` (A1) | **Не реализовано.** Первое в списке отсечения ТЗ §15, но ссылка уже публикуется в PR — сейчас ведёт в 404 |
| Веб-дашборд (`/` Triage) | **Не реализовано** ни на одном слое: нет эндпоинтов A2–A6, нет полей D1–D4, нет Friction Index (C5) |
| Страница отчёта `/pr/[id]` | **Не реализовано** на бэкенде: фронт рендерит моки. Не хватает A7 + C1–C5 |
| Авторизация веб-интерфейса | **Не решено.** ТЗ §9 — страница отчёта по неугадываемой ссылке без прав. Дашборд требует авторизации; серверный GitHub OAuth уже есть (`routes/auth.ts`), но браузерного flow (cookie/session) нет |

### Приоритет реализации

1. **A1 (`/r/:analysisId`)** — уже публикуемая ссылка ведёт в 404. Данные готовы, нужен только рендер.
2. **A7 + C1–C5 (отчёт по PR)** — ядро продуктового UI, покрывает фид, транскрипт и Friction Index.
3. **A2 + D1–D5 (Triage)** — главный экран; требует точечных миграций (`Session.agent`) и маппинга severity.
4. **A3–A6** — вторичные зоны (логбук, хотспоты, системный статус), чистые агрегаты по тем же данным.

### Известные дефекты контракта, чинить до первого эндпоинта

- Severity: бэкенд `low/medium/high` ↔ фронт `critical/friction/assumption` (D5).
- Агент: клиент детектит, но не передаёт; нужен `agent` в §4.5 и колонка в `Session`. Плюс разные enum'ы (`claude/kimi/codex` ↔ `claude-code/codex-cli/kimi-cli/gemini-cli/unknown`), `gemini` бэкенд не поддерживает вовсе (D1).
- Якорь: `Signal.anchor.uuid` не совпадает с фронтовым `messageId` (D6).