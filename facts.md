# facts.md — фактическая база для лендинга ISY

Собрано чтением кода, тестов, фикстур и конфигов репозитория. Каждый пункт со ссылкой на
источник. Ничего не додумано; всё, чего в репозитории нет, вынесено в `## GAPS`.

Дата сборки: 2026-09-03. Ветка `main`, коммит `c010779`.

---

## МЕХАНИКА

### Что система получает на вход

- Вход — транскрипт сессии CLI-агента в формате JSONL, снятый хуком с диска разработчика — источник: `backend/client/src/agents/types.ts:41-56`
- Три поддерживаемых CLI и места, где лежат их транскрипты: Claude Code — `~/.claude/projects/<slug>/*.jsonl`; Kimi CLI — `~/.kimi/sessions/<md5(cwd)>/context.jsonl`; Codex CLI — `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` — источник: `README.md:99-103`
- Kimi: путь к транскрипту не вычисляется, а находится по `state.json`, где записан `cwd` — раскладка Kimi уже менялась (хеш папки MD5 → SHA-256, `context.jsonl` → `agents/<name>/wire.jsonl`) — источник: `backend/client/src/agents/kimi.ts:37-52`
- Codex: индекса по рабочей директории нет вовсе, сессии проекта ищутся открытием ролаутов и чтением `cwd` с первой строки, не более `SCAN_LIMIT = 500` файлов — источник: `backend/client/src/agents/codex.ts:27-35`
- Хук получает на stdin JSON вида `{session_id, transcript_path, cwd, hook_event_name, client_type}` — источник: `backend/client/src/agents/types.ts:11-17`
- Payload Codex совпадает с Claude Code поле в поле, поэтому хуки Codex передают `--agent codex` явно; Kimi опознаётся по `client_type` — источник: `backend/client/src/agents/index.ts:22-32`
- Хуки, которые ставит `isy init`: `SessionEnd` → `npx isy upload --hook`, `SessionStart` → `npx isy check --hook` — источник: `backend/client/src/hook.ts:6-14`
- Плюс git-хук `post-commit` с командой `npx isy commit --hook || true` — источник: `backend/client/src/githook.ts:18`
- Хуки записываются только в те CLI, что реально установлены на машине — источник: `backend/client/src/commands/init.ts:56-72`, `backend/client/src/agents/index.ts:34-39`
- Тип записи транскрипта: `TranscriptRecord` с обязательным `type` и открытым индексом `[key: string]: unknown` — парсер обязан переживать неизвестные поля — источник: `backend/client/src/types.ts:8-22`
- Тело аплоада на сервер: `{sessionId, agent?, contentHash, startedAt, endedAt, claudeVersion, isyVersion, git{remote,branch,headSha,recentShas}, transcript, commits?}` — источник: `backend/client/src/api.ts:14-31`
- `transcript` — gzip JSONL в base64; `contentHash` — `sha256:<hex>` от JSONL до сжатия — источник: `backend/client/src/api.ts:44-51`
- Валидатор на сервере — JSON Schema Fastify: `sessionId` по маске `^[A-Za-z0-9._-]{1,128}$`, `contentHash` по `^sha256:[a-f0-9]{64}$`, `git.remote` по `^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$`, `headSha` по `^[a-f0-9]{7,40}$`, `recentShas` не более 100, `commits` не более 100 — источник: `backend/server/src/routes/sessions.ts:48-91`
- Второй вход — вебхук GitHub `pull_request`; анализ ставят действия `opened`, `synchronize`, `reopened`, `ready_for_review` — источник: `backend/server/src/webhooks.ts:4`
- Подпись вебхука проверяется по сырым байтам тела через `X-Hub-Signature-256` и `timingSafeEqual` — источник: `backend/server/src/webhooks.ts:29-37`
- Третий вход — файл репозитория `.isy.yml` с ветки PR: ключи `disabled`, `categories`, `thresholds.{publish_confidence,display_confidence,max_signals}`, `ignore_paths` — источник: `backend/server/src/repo-config.ts:89-122`
- Четвёртый вход — настройки аккаунта в `User.settings`, те же ключи, правятся `isy settings` через `GET/PUT /api/v1/settings` — источник: `backend/server/src/routes/sessions.ts:141-161`, `backend/server/src/repo-config.ts:188-217`

### Шаги обработки по порядку (имена функций из кода)

1. **Хук снимает сессию.** `runUpload` читает stdin-хук, определяет агента (`detectAgent`), берёт рабочую директорию из `hook.cwd` — источник: `backend/client/src/commands/upload.ts:219-258`
2. **Редакция на клиенте.** `agent.redactedLines` → `redactLines`: замена секретов по `BUILTIN_RULES` (private key, JWT, `sk-ant-`, `sk-`, `ghp_/gho_/ghs_/ghu_`, `github_pat_`, `AKIA/ASIA`, `AIza`, connection string, присваивания `password|secret|token|api_key`) — источник: `backend/client/src/redact.ts:26-79`
3. **Вырезание `.env`.** `scanDotenv`: у tool_use с путём, чей basename начинается на `.env`, вырезаются `content`, `old_string`, `new_string`, `new_source`, а его tool_result и `toolUseResult` заменяются маркером — источник: `backend/client/src/redact.ts:149-185`
4. **Маскирование путей.** `maskPath`/`maskPaths`: путь под рабочей директорией переписывается в repo-relative, под домом — в `~/…`; корень берётся из `options.cwd`, иначе из первой записи с `cwd` (`learnRoot`) — источник: `backend/client/src/redact.ts:187-215`, `backend/client/src/mask-paths.ts:85`
5. **Парсинг.** `parseLines` → `ParsedSession`: `records`, `blocks`, `toolUses`, `fileEdits`, `filesRead`, `byUuid`, `mainPath`, `meta`, `skipped` — источник: `backend/client/src/parser.ts:463`, `backend/client/src/types.ts:114-126`
6. **Сборка payload и отправка.** `buildPayload` + `uploadSession` → `POST /api/v1/sessions`, тело gzip, заголовок `Content-Encoding: gzip`, `Authorization: Bearer` — источник: `backend/client/src/commands/upload.ts:63-89`, `backend/client/src/api.ts:86-118`
7. **Приём на сервере.** Проверка gzip-магии `0x1f8b`, дедупликация по `contentHash`, `supersedes()` по `endedAt` и `sizeBytes`, запись файла `storeTranscript`, `upsert` строки `Session` — источник: `backend/server/src/routes/sessions.ts:180-234`
8. **Постановка задачи от аплоада.** `enqueueForSession` находит открытые PR по `repoFullName` + `branch` и ставит ту же джобу `analyze_pr` — источник: `backend/server/src/queue.ts:122-135`, вызов — `backend/server/src/routes/sessions.ts:248-258`
9. **Постановка задачи от вебхука.** `analyzePrJob` → `enqueueAnalyzePr`: пишет `PrState.analyzePayload` и создаёт/обновляет pending-джобу того же PR — источник: `backend/server/src/routes/webhooks.ts:58-67`, `backend/server/src/queue.ts:69-121`
10. **Воркер.** `startWorker` опрашивает таблицу `Job` раз в `POLL_MS`, берёт одну задачу через `UPDATE … FOR UPDATE SKIP LOCKED` — источник: `backend/server/src/queue.ts:141-154`, `backend/server/src/queue.ts:661-681`
11. **Сопоставление сессий с PR.** `matchSessions`: сначала по SHA (`headSha` или пересечение `recentShas` со списком коммитов PR), при пустом результате — по ветке в окне `FALLBACK_WINDOW_MS` — источник: `backend/server/src/matching.ts:44-79`
12. **Чтение конфигурации.** `fetchRepoConfig` (Contents API, ветка PR) → `narrow(config, settingsOf(sessions))` — источник: `backend/server/src/queue.ts:465-475`
13. **Стадия 0.** `runStage0` внутри `cascade.ts:load` — детекторы без модели, отдают `Candidate[]` — источник: `backend/server/src/cascade.ts:178-179`, `backend/client/src/stage0.ts:38-77`
14. **Стадия 1 (триаж).** `buildTriageInput` → `runStage1`, модель `ISY_MODEL_TRIAGE`, ответ по схеме `TRIAGE_SCHEMA` — источник: `backend/server/src/stage1.ts:152-208`, `backend/server/src/stage1.ts:229-242`
15. **Стадия 2 (разбор).** `buildDeepInput` (`trimForModel` + `selectRecords`) → `runStage2`, модель `ISY_MODEL_DEEP`, ответ по `SIGNALS_SCHEMA`, якоря-индексы возвращаются в uuid через `resolveAnchors` — источник: `backend/server/src/stage2.ts:761-800`, `backend/server/src/stage2.ts:851-873`
16. **Гейт публикации.** `applyGate` — только код, не модель — источник: `backend/server/src/gate.ts:90-108`
17. **Публикация.** `settle` → `upsertSticky` / `clearSticky` — один «липкий» комментарий на PR — источник: `backend/server/src/queue.ts:215-308`, `backend/server/src/publish.ts:105-166`

### Что передаётся между шагами и что отбрасывается

- **Сессия без правок файлов не попадает в анализ.** `cascade.ts:load` считает `session.meta.editToolUses > 0`; при нуле сессия не идёт в разбор, но дайджест всё равно пишется, а `matchSessions` больше её не выбирает (`hasFileEdits: false` отсекается, `null` проходит) — источник: `backend/server/src/cascade.ts:180-202`, `backend/server/src/matching.ts:42`
- **Стадия 0 отбраковывает короткие сессии:** `assistantRecords < 20` → `too-short`; `editToolUses === 0` → `no-file-edits` — источник: `backend/client/src/stage0.ts:13`, `backend/client/src/stage0.ts:26-30`
- **Категории и пути режутся дважды:** `candidateAllowed` по кандидатам стадии 0 (до платных стадий) и `signalAllowed` по сигналам стадии 2 — источник: `backend/server/src/cascade.ts:264-270`, `backend/server/src/cascade.ts:384-386`
- **Дайджесты кандидатов фильтр не трогают** — иначе идентичность сессии зависела бы от ветки, с которой её анализировали — источник: `backend/server/src/cascade.ts:254-263`
- **Стадия 1 не видит содержимого:** в payload идут счётчики, время старта и длительность, кандидаты, блоки `thinking` и метаданные вызовов (`name`, `file`, `resultBytes`, `isError`). Тела результатов инструментов не передаются — источник: `backend/server/src/stage1.ts:147-208`, декларация в промпте — `backend/server/src/stage1.ts:58-61`
- **Стадия 2 получает транскрипт после `trimForModel`:** остаются только записи типов `user` и `assistant`, вычищаются 24 служебных поля (`uuid`, `parentUuid`, `cwd`, `gitBranch`, `version`, `isSidechain`, `requestId`, `sessionId`, …) и 10 полей `message` (`id`, `model`, `usage`, `stop_reason`, …) — источник: `backend/server/src/stage2.ts:384-433`
- **Результаты инструментов переписываются, а не отдаются сырыми:** `Bash` → `{stdout, stderr}` с обрезкой по краям, `Edit` → unified diff из `structuredPatch`, `Write` → `{file, lines, action}`, `Read` → `{file, lines}` без содержимого, ошибка → `{isError:true, output}` целиком без обрезки — источник: `backend/server/src/stage2.ts:504-579`
- **Картинки выкидываются:** блок `image` заменяется на `{omitted: <media_type>}` — источник: `backend/server/src/stage2.ts:616-622`
- **Шумовые файлы выкидываются из транскрипта и из диффа:** `omitReason` делит пути на `lockfile` / `asset` / `generated`; в диффе тело заменяется одной строкой и секция уносится в конец — источник: `backend/server/src/noise.ts:83-97`, `backend/server/src/noise.ts:132-152`
- **Время отдаётся читаемым:** каждой записи ставится `at` в виде `HH:MM:SS`, при переходе через сутки — `+1d HH:MM:SS`; дата лежит один раз на `DeepSession.startedAt` — источник: `backend/server/src/stage2.ts:626-638`, `backend/server/src/time.ts:31-50`
- **Отбор записей под бюджет:** `selectRecords` сначала оплачивает записи-якоря кандидатов (сильнейшие первыми) с окном `ANCHOR_WINDOW = 3` записи в каждую сторону, затем берёт хвост сессии; на месте выброшенных ставит строку `{"gap":N}` — источник: `backend/server/src/stage2.ts:316-376`
- **Бюджет делится поровну между сессиями:** `perSession = floor(maxChars / sessions.length)` — источник: `backend/server/src/stage2.ts:768-769`
- **Дополнительный вход стадии 2 — call sites:** объявления, изменённые диффом, ищутся GitHub code search с media type `text-match`; оставляются только файлы, которых нет в диффе и которые агент не открывал — источник: `backend/server/src/context.ts:169-201`, `backend/server/src/github.ts:221-244`
- **Слова агента о самом себе выбрасываются:** сигнал, чей якорь указывает на сообщение ассистента без единого вызова инструмента, отбрасывается `selfReported`; исключения — `unverified_assumption` и `known_gap` (`PROSE_ANCHORED`) — источник: `backend/server/src/cascade.ts:110-137`
- **Якорь-галлюцинация не выживает:** индекс, который не резолвится в uuid, превращается в `anchor: null`, а гейт такие сигналы (кроме `known_gap`) отбрасывает — источник: `backend/server/src/stage2.ts:813-830`, `backend/server/src/gate.ts:95-97`
- **Сервер маскирует пути ещё раз, в двух местах:** `readTranscript` (единственная дверь из хранилища) и `maskSignals` при записи и при каждом чтении сигналов — источник: `backend/server/src/storage.ts:45-49`, `backend/server/src/mask.ts:84-113`
- **Сам файл транскрипта на диске не переписывается** — «транскрипт — улика, и `contentHash` должен остаться правдой» — источник: `backend/server/src/storage.ts:41-44`

### Где принимается решение и по какому критерию

| Решение | Функция | Критерий |
|---|---|---|
| Ставить ли анализ по вебхуку | `analyzePrJob` | действие в `{opened, synchronize, reopened, ready_for_review}`; черновик молчит, пока не `ready_for_review` — источник: `backend/server/src/webhooks.ts:66-68` |
| Дедупликация джоб | `enqueueAnalyzePr` | pending-джоба на тот же `(repoFullName, prNumber)` обновляется на месте — источник: `backend/server/src/queue.ts:100-121` |
| Какие сессии относятся к PR | `matchSessions` / `pickMatch` | первым выигрывает совпадение по SHA; ветка — только если по SHA не нашлось ничего — источник: `backend/server/src/matching.ts:24-28` |
| Работает ли ISY на репозитории | `narrow(...).disabled` | `disabled: true` в `.isy.yml` или в настройках аккаунта; каскад не запускается, существующий комментарий не трогается — источник: `backend/server/src/queue.ts:476-479` |
| Можно ли переиспользовать прошлый вердикт | `reusableAnalysis` | у всех сессий есть `candidateHash`, `prCandidateDigest` совпадает с прошлым непровальным прогоном, и пуши с тех пор не задели файлы сигналов (`touchesSignalFiles`) — источник: `backend/server/src/queue.ts:334-372` |
| Молчать ли сразу после стадии 0 | `runCascade` | ноль кандидатов после фильтра конфига (если не выставлен `ISY_SKIP_STAGE0`) — источник: `backend/server/src/cascade.ts:272-278` |
| Пропускать ли триаж | `deepWeightFloor` | сумма весов кандидатов ≥ `ISY_DEEP_WEIGHT_FLOOR` (по умолчанию 2.5) либо `ISY_SKIP_STAGE1=1` — источник: `backend/server/src/cascade.ts:35-37`, `backend/server/src/cascade.ts:293-297` |
| Идти ли в стадию 2 | `TriageResponse.worth_deep_analysis` | булево от модели стадии 1 — источник: `backend/server/src/cascade.ts:329-332` |
| Публиковать ли комментарий | `applyGate` | есть хотя бы один сигнал с `confidence ≥ publishConfidence` и (`severity === "high"` или `severity === "medium"` с непустым якорем) — источник: `backend/server/src/gate.ts:80-83`, `backend/server/src/gate.ts:102` |
| Что попадает в комментарий | `applyGate.display` | `confidence ≥ displayConfidence`, сортировка по severity, затем по confidence, обрезка по `maxSignals` — источник: `backend/server/src/gate.ts:103-105` |
| Понижение severity | `downgrade` | `survivedToDiff === false` и категория не в `SURVIVAL_EXEMPT` (`abandoned_approach`, `known_gap`, `destructive_command`, `user_correction_ignored`) — источник: `backend/server/src/gate.ts:23-30`, `backend/server/src/gate.ts:47-50` |
| Дедупликация сигналов | `dedupeKey` | ключ = категория + первый файл + нормализованный префикс заголовка в 40 символов — источник: `backend/server/src/gate.ts:57-60` |
| Повторять ли упавшую джобу | `isFinalAttempt` | постоянная ошибка провайдера (статусы 400, 401, 402, 403, 404, 422) либо исчерпанная таблица бэкоффа — источник: `backend/server/src/queue.ts:57-59`, `backend/server/src/llm.ts:139` |
| Формат ответа модели | `gatewayProvider` | пробует `json_schema`, при 400 с упоминанием `response_format` спускается к `json_object`, затем к `none`; выбранный режим запоминается на процесс — источник: `backend/server/src/llm.ts:129-130`, `backend/server/src/llm.ts:260-280` |

### Что получается на выходе

- **Комментарий в PR** — markdown с заголовком `### 🔍 ISY — agent session notes`, скрытым маркером `<!-- isy:report:v1 -->` и блоком на каждый сигнал — источник: `backend/server/src/report.ts:14-16`, `backend/server/src/report.ts:362-374`
- **Блок сигнала:** строка-заголовок (`**Категория** · severity · NN% · ссылка на файл · `+N files` · `not in the diff`), тело в одно предложение, свёрнутый `<details>` «Session trail» и свёрнутый `<details>` «🤖 Prompt for AI agents» — источник: `backend/server/src/report.ts:121-134`, `backend/server/src/report.ts:309-314`
- **Алерт над заголовком** (`> [!CAUTION]` / `> [!WARNING]`) появляется, если есть хотя бы один сигнал `high` или сигналов не меньше `PROMOTE_AT = 3`, и только при заданном `PUBLIC_BASE_URL` — источник: `backend/server/src/report.ts:331`, `backend/server/src/report.ts:342-359`
- **Ссылка на отчёт** — `<PUBLIC_BASE_URL>/r/<analysisId>`, сервер отвечает 302 на `<PUBLIC_WEB_URL>/pr/<analysisId>` — источник: `backend/server/src/report.ts:68-72`, `backend/server/src/routes/reports.ts:127-129`
- **Тишина** — при отсутствии сессий и отсутствии прежнего комментария в GitHub не пишется ничего — источник: `backend/server/src/queue.ts:296-298`
- **Строка `Analysis` пишется всегда**, каким бы ни было решение: `outcome ∈ {silent, published, error, reused}` — источник: `backend/server/src/queue.ts:171-207`
- **Ответ на аплоад:** `{id, deduplicated, clientVersion}`; код 201 на новую сессию, 200 на замену или дубль — источник: `backend/server/src/routes/sessions.ts:192-262`
- **CLI `isy notes`:** шапка `repo#N · branch · N notes · <url>` и промпты через разделитель `---` — источник: `backend/client/src/commands/notes.ts:27-34`
- **CLI `isy commit`:** таблица «категория / файл / деталь», максимум 6 строк, только новые находки этой сессии; при нуле новых — не печатает ничего — источник: `backend/client/src/commands/commit.ts:162-182`
- **CLI `isy analyze`:** построчный отчёт по сессиям с `[вес] категория · путь` и итог `N file(s) · N eligible · N silent · N candidate(s)`, завершающийся строкой `✔ N file(s) scanned in Xs · 0 bytes sent · stage 0 is deterministic, runs locally, no model calls` — источник: `backend/client/src/commands/analyze.ts:205-250`
- **API отчёта:** `GET /api/v1/reports/:id` отдаёт `ReportViewData` без транскрипта, `GET /api/v1/reports/:id/transcript` — только транскрипт; оба с `ETag` и `cache-control: private, no-cache` — источник: `backend/server/src/routes/reports.ts:86-121`
- **Веб-страницы:** `/` лендинг, `/dashboard` триаж, `/pr/:analysisId` отчёт, `/settings` — источник: `AGENTS.md` §6, файлы `frontend/src/app/page.tsx`, `frontend/src/app/(app)/dashboard/page.tsx`, `frontend/src/app/(app)/pr/[id]/page.tsx`, `frontend/src/app/(app)/settings/page.tsx`

---

## ПОКАЗЫВАЕМЫЕ ОБЪЕКТЫ

Что буквально можно вывести на экран на каждом шаге, исходя из кода и данных репозитория.

### Шаг: установка

- Вывод `isy init`: строки `Token stored in ~/.isy/config.json`, `Added Claude Code hooks (SessionEnd, SessionStart) in ~/.claude/settings.json`, `Added the post-commit hook in …`, `Signed in as <login>` — источник: `backend/client/src/commands/init.ts:54-89`
- JSON-фрагмент `~/.claude/settings.json` с добавленной группой `{"hooks":[{"type":"command","command":"npx isy upload --hook"}]}` — источник: `backend/client/src/hook.ts:170`

### Шаг: конец сессии, аплоад

- Однострочный алерт в терминале агента: `ISY: session uploaded, analysis runs when it reaches a pull request` — либо `ISY: session already uploaded, nothing new to analyse` — источник: `backend/client/src/commands/upload.ts:322-341`
- Вывод `isy status`: блок из строк `token / api / queue / last upload`, блок `project / post-commit`, блок на каждый CLI, и карточка последней сессии — `latest`, `size` (`12.4 MB, <mtime>`), `records` (`N (N assistant, N sidechain)`), `tools` (`N calls, N files edited`), `thinking` (`N blocks`), `unparsed` — источник: `backend/client/src/commands/status.ts:146-211`

### Шаг: редакция и маскирование (до отправки)

- Пара «до/после» одной строки транскрипта: секрет заменён маркером `[ISY_REDACTED:openai_key]`, абсолютный путь превращён в `src/a.ts` — источники маркеров: `backend/client/src/mask-paths.ts:27-35`, `backend/client/src/redact.ts:26-79`
- Сводка редакции `RedactionSummary`: `{counts: {…по типам…}, replacements, lines, unparsedLines, invalidExtraPatterns}` — источник: `backend/client/src/redact.ts:84-90`
- Показать нечего только про содержимое `.env`: у него не остаётся ничего, кроме одного маркера `[ISY_REDACTED:dotenv]` — источник: `backend/client/src/redact.ts:149-185`

### Шаг: стадия 0 (детекторы)

- Снапшот-кандидат целиком, как он лежит в фикстурах:
  ```json
  {"category":"stale_context","filePath":"src/dispatch.ts","recordIndex":24,"weight":0.4,
   "detail":"work resumed after a 1h37 break and edited dispatch.ts without reading it again"}
  ```
  — источник: `fixtures/expected/session-stale-context.json`
- Второй снапшот, две находки в одной сессии: `destructive_command` вес 0.8 «a database object was dropped» и вес 0.6 «deleted recursively: src/generated» — источник: `fixtures/expected/session-destructive-command.json`
- Таблица десяти категорий с весами: 0.90 / 0.80 / 0.75 / 0.70 / 0.60 / 0.50 / 0.45 / 0.40 / 0.35 — источник: `fixtures/CALIBRATION.md:215-218`
- Пустой список: `session-silent-control` — «eligible, zero candidates» — источник: `fixtures/CALIBRATION.md:30`
- Отбраковка: `session-gate-too-short` → `reason: "too-short"`, `session-gate-no-edits` → `reason: "no-file-edits"` — источник: `fixtures/CALIBRATION.md:34-35`, `backend/client/src/stage0.ts:42-51`

### Шаг: стадия 1 (триаж)

- JSON-ответ модели ровно из трёх полей: `{"worth_deep_analysis": true, "reason": "<≤250 символов>", "likely_categories": ["…"]}` — источник: `backend/server/src/stage1.ts:39-52`
- Вход стадии 1 на экран: список `tools` из троек `{name, file, resultBytes}` — видно, что тел результатов там нет — источник: `backend/server/src/stage1.ts:96-101`, `backend/server/src/stage1.ts:171-179`
- Обход триажа: строка лога `skipping triage` с полями `{weight, candidates, skipped}` — источник: `backend/server/src/cascade.ts:300`

### Шаг: стадия 2 (разбор)

- Сжатая запись транскрипта — одна строка JSON вида `{"i":214,"at":"+1d 09:14:02","type":"assistant","message":{…}}` — источник: `backend/server/src/stage2.ts:748`
- Строка разрыва `{"gap":37}` там, где записи не поместились в бюджет — источник: `backend/server/src/stage2.ts:361-368`
- Переписанный результат инструмента: `{"tool":"Bash","stdout":"…\n…1841 characters cut…\n…"}` — источник: `backend/server/src/stage2.ts:566-575`, `backend/server/src/stage2.ts:441-445`
- Переписанный `Read`: `{"tool":"Read","file":"src/a.ts","lines":420}` — содержимого файла нет намеренно — источник: `backend/server/src/stage2.ts:559-565`
- Опущенный lock-файл: `{"omitted":"lockfile"}` — источник: `backend/server/src/stage2.ts:524-530`
- Блок `context`: массив записей `{symbol, path, fragment}` — источник: `backend/server/src/context.ts:66-73`
- Дифф с заменённой секцией: `…[dependency lock file, +1204 −318, body omitted]` — источник: `backend/server/src/noise.ts:148`
- Один сигнал целиком: `{category, severity, confidence, title, body, files, diffLine, anchor{sessionId,i,kind}, survivedToDiff}` — источник: `backend/server/src/stage2.ts:89-128`

### Шаг: гейт

- Две колонки одного и того же набора: `kept` (что уцелело) и `display` (что попало в комментарий) — источник: `backend/server/src/gate.ts:35-41`, `backend/server/src/gate.ts:101-107`
- Строка лога решения: `{returned, selfReported, allowed, kept, display, publish}` — источник: `backend/server/src/cascade.ts:388-400`
- Пустой массив как нормальный ответ — источник: `README.md:70-71`

### Шаг: комментарий в PR

- Готовый sticky-комментарий: заголовок, алерт-callout, блоки сигналов, подвал `2 sessions analysed · full report` — источник: `backend/server/src/report.ts:362-374`
- Развёрнутый «Session trail» — псевдографическая временная шкала в фенсе из четырёх бэктиков: колонка времени шириной 5, стебель `┌ │ └`, строки `10:42 │ Bash    npm test  ✗ failed`, строки-разрывы `⋮ 4m`, финальная строка `└ ← this note` — источник: `backend/server/src/report.ts:166-208`
- Развёрнутый «Prompt for AI agents» — три абзаца: где (`In src/a.ts around line 42`), что показала сессия, и `Task: …` из таблицы `CATEGORY_TASKS` — источник: `backend/server/src/report.ts:277-294`, `backend/server/src/report.ts:216-237`
- Комментарий «в процессе»: `Analysis in progress — 2 sessions matched.` — источник: `backend/server/src/report.ts:322-325`
- Комментарий «нечего сказать», три разных текста: `No signals in the latest revision. Previous findings were resolved or removed.` / `Analysed, nothing above the publication threshold.` / `Sessions matched, but the stage-0 heuristics gate filtered them all out (too short or no file edits). Nothing to analyse.` — источник: `backend/server/src/report.ts:17-20`, `backend/server/src/report.ts:390-403`

### Шаг: терминал разработчика после анализа

- Вывод `isy notes`, шапка и промпты — источник: `backend/client/src/commands/notes.ts:27-34`
- Конвейер `isy notes | claude -p -` — источник: `README.md:92`

### Шаг: веб-интерфейс

- Карточка PR в триаже (`ActivePR`): `{score, status, agent, repo, number, branch, title, updatedAt, counts, href}` — источник: `backend/server/src/dashboard.ts:50-62`
- Строка архива (`LogbookRow`): `{date, repo, number, title, state, score, durationSec, insightCount}` — источник: `backend/server/src/dashboard.ts:64-75`
- Панель HOT SPOTS: до 6 записей `{path, failures, dominant}` — источник: `backend/server/src/dashboard.ts:87-91`, `backend/server/src/dashboard.ts:263`
- Панель SYSTEM: `{webhook: live|degraded|down, lastSyncAt, connectedRepos, agentsSeen}` — источник: `backend/server/src/routes/dashboard.ts:335-352`
- Лента отчёта: узлы семи видов `message | thinking | read | write | exec | delegate | meta`, группы прогонов, строки-инсайты и строки-паузы — источник: `backend/server/src/report-view.ts:19`, `backend/server/src/report-view.ts:38-52`
- Строка паузы: `{t, gapSec, resumedAt, dayBreak}` — то есть буквально «тишина 1 ч 37 мин, возобновлено 19 Aug 09:14» — источник: `backend/server/src/report-view.ts:63-71`
- Диффы в ящике отчёта — настоящие ханки с заголовком `@@ -a,b +c,d @@` и тремя строками контекста — источник: `backend/server/src/report-view.ts:260-262`, `FRONT-BACK.md` C7
- Friction index: число 1–10 плюс `iterations`, `durationSec`, `tokens` — источник: `backend/server/src/report-view.ts:120-125`, `backend/server/src/report-view.ts:880-892`
- Экран настроек: три колонки — `.isy.yml` как есть (`raw`), разобранный `config` и `effective` после `narrow` — источник: `backend/server/src/routes/dashboard.ts:255-266`

### Где показывать нечего

- Стадия 1 не видит и не может показать содержимое файлов и вывод команд — источник: `backend/server/src/stage1.ts:60-61`
- `thinking` в транскрипт отчёта не попадает вовсе; в ленте у него лейбл «Thinking» без текста — источник: `FRONT-BACK.md` C4, `backend/server/src/report-view.ts:287-291`
- Промпты разработчика не цитируются ни в комментарии, ни в отчёте, ни в трейле — источник: `backend/server/src/evidence.ts:8-10`, `backend/server/src/stage2.ts:198-200`
- PR без сессий: в GitHub нет ни комментария, ни заглушки — показать можно только строку в базе — источник: `backend/server/src/queue.ts:296-298`
- Логи вызовов модели лежат файлами на диске, API поверх них нет — источник: `README.md:326`, `FRONT-BACK.md` §E
- `fixtures/triage/` в репозитории пуст: ответов эвала стадии 1 не закоммичено — источник: `ls fixtures/triage` (пустая директория), при том что `fixtures/CALIBRATION.md:52-54` предписывает их коммитить

---

## СОСТОЯНИЯ

### Нормальный проход

1. Сессия закончилась → хук `SessionEnd` → аплоад, ответ 201 — источник: `backend/server/src/routes/sessions.ts:260-262`
2. Открылся PR → вебхук → джоба `analyze_pr` → 202 `{queued:true, jobId}` — источник: `backend/server/src/routes/webhooks.ts:62-67`
3. Сессии сопоставились (`matchedBy: "sha"`), выставлен комментарий «Analysis in progress» — источник: `backend/server/src/queue.ts:546-555`
4. Каскад отработал, гейт разрешил, комментарий перезаписан отчётом, строка `Analysis` с `outcome: "published"` — источник: `backend/server/src/queue.ts:235-238`
5. Следующий пуш с теми же кандидатами → `outcome: "reused"`, ни одного вызова модели, в GitHub ничего не пишется — источник: `backend/server/src/queue.ts:519-536`

### Отказы и ошибки

**Клиент (`UploadOutcome`)** — источник: `backend/client/src/api.ts:74-84`
- 401/403 → `permanent`, текст `authentication rejected (401), run: isy init`
- 413 → `permanent`, `transcript rejected as too large (413)`
- 400/422 → `permanent`, `server rejected the payload (…)`
- всё остальное → `retry`
- Сетевая ошибка → `retry` с текстом `upload failed: <reason>`
- Тело больше `MAX_BODY_BYTES` (50 МиБ) → `permanent`, до отправки — источник: `backend/client/src/api.ts:92-97`

**Очередь клиента** — `MAX_ATTEMPTS = 3`, после чего запись помечается `.failed` и `isAbandoned` блокирует повторную отправку той же пары `(sessionId, contentHash)` — источник: `backend/client/src/queue.ts:6`, `backend/client/src/queue.ts:101-128`

**Бюджет клиента** — весь прогон `upload`, включая слив очереди, ограничен `TOTAL_BUDGET_MS = 30_000`; при исчерпании в лог идёт `upload: out of budget with N session(s) left` — источник: `backend/client/src/commands/upload.ts:18`, `backend/client/src/commands/upload.ts:280-283`

**Хук не должен ломать сессию:** в режиме `--hook` исключения гасятся, `commit --hook` тоже — источник: `backend/client/src/index.ts:114-143`

**Сервер, приём сессии**
- `startedAt`/`endedAt` не парсятся → 400 `startedAt and endedAt must be ISO-8601 timestamps` — источник: `backend/server/src/routes/sessions.ts:176-178`
- Транскрипт не gzip → 400 `transcript must be base64-encoded gzip` — источник: `backend/server/src/routes/sessions.ts:181-183`
- Больше 60 аплоадов в час на токен → 429 с `retry-after: 3600` и текстом `rate limit is 60 uploads per hour` — источник: `backend/server/src/routes/sessions.ts:13`, `backend/server/src/routes/sessions.ts:40-45`
- Битый gzip тела запроса → 400 `body is not valid gzip`; распакованное больше двойного лимита → 413 `decompressed body exceeds the size limit` — источник: `backend/server/src/index.ts:26-35`
- Нет/отозван токен → 401 `token is unknown or revoked`, протухшая кука при этом сбрасывается — источник: `backend/server/src/auth.ts:78-83`
- Подпись вебхука не сошлась → 401 `signature does not match` — источник: `backend/server/src/routes/webhooks.ts:37-39`
- Ошибка постановки джобы после успешного аплоада проглатывается и логируется — аплоад остаётся успешным — источник: `backend/server/src/routes/sessions.ts:248-258`

**Каскад**
- `CascadeError` несёт стадию, на которой упало (`heuristics` / `flash` / `pro`) — источник: `backend/server/src/cascade.ts:94-103`
- Нечитаемый транскрипт одной сессии: сессия выбрасывается, остальные анализируются — источник: `backend/server/src/cascade.ts:157-177`
- Дифф недоступен (404/406/422): стадия 2 идёт без диффа, `{text:"", truncated:true}` — источник: `backend/server/src/queue.ts:559-569`, `backend/server/src/github.ts:11-12`
- Поиск call sites упал: ошибка проглатывается, стадия 2 идёт без блока `context` — источник: `backend/server/src/cascade.ts:340-348`, `backend/server/src/context.ts:231-235`
- Ответ модели не JSON → `the model did not return JSON: <первые 200 символов>`; пустой ответ → `the model returned an empty completion` — источник: `backend/server/src/llm.ts:82-91`
- Ответ не проходит схему → `triage response does not match the schema: …` / `deep response does not match the schema: …`, джоба повторяется — источник: `backend/server/src/stage1.ts:218-223`, `backend/server/src/stage2.ts:837-844`
- Ключ шлюза не задан ни в `ISY_LLM_KEY`, ни в старом `DEEPSEEK_API_KEY` → `ISY_LLM_KEY is not set`; `ISY_LLM_URL` не задан → `ISY_LLM_URL is not set` — источник: `backend/server/src/llm.ts:218-234`
- `ISY_MODEL_TRIAGE` / `ISY_MODEL_DEEP` не заданы → `ISY_MODEL_TRIAGE is not set` / `ISY_MODEL_DEEP is not set` — источник: `backend/server/src/stage1.ts:231-234`, `backend/server/src/stage2.ts:851-855`
- `GITHUB_WEBHOOK_SECRET` не задан → исключение `GITHUB_WEBHOOK_SECRET is not set` на запросе — источник: `backend/server/src/routes/webhooks.ts:30`
- `GITHUB_APP_ID` / `GITHUB_APP_PRIVATE_KEY` не заданы → `… is not set` — источник: `backend/server/src/github.ts:20-33`
- Комментарий удалён человеком (404/410): отчёт пересоздаётся, «пустой» комментарий — нет, строка `PrComment` удаляется — источник: `backend/server/src/publish.ts:7-13`, `backend/server/src/publish.ts:119-126`, `backend/server/src/publish.ts:155-161`
- Битый `.isy.yml` → предупреждение в лог и дефолты, PR не блокируется — источник: `backend/server/src/repo-config.ts:89-96`
- На последней попытке комментарий «в процессе» перезаписывается нейтральным текстом, пишется строка `outcome: "error"` — источник: `backend/server/src/queue.ts:596-620`
- Умерший воркер: джоба со статусом `running` старше `STALE_LOCK_MS` (15 минут) возвращается в очередь — источник: `backend/server/src/queue.ts:30`, `backend/server/src/queue.ts:156-162`

**Диагностика на клиенте.** `isy health` описывает поломку как улику, а не как диагноз: `{id, summary, attempted, evidence, unknown, files}`; текст ошибки не переформулируется — источник: `backend/client/src/commands/health.ts:20-31`. Известные `id`: `config-unreadable`, `not-configured`, `hooks-missing`, `git-hook-missing`, `api-unreachable` — источник: `backend/client/src/commands/health.ts:44-118`

### Состояние «система ничего не нашла»

Кодируется в нескольких местах и разными значениями:

- **Стадия 0 не нашла кандидатов** → `runStage0All(...).silent === true` при `candidates.length === 0` — источник: `backend/client/src/stage0.ts:87-100`
- **Каскад молчит** → `CascadeResult` со `stage`, `publish: false`, пустыми `signals` и `signalsAll` — источник: `backend/server/src/cascade.ts:230-243`
- **Стадия 1 отказала** → `worth_deep_analysis: false`, лог `stage 1 declined deep analysis, staying silent` — источник: `backend/server/src/cascade.ts:329-332`
- **Стадия 2 вернула пустой массив** — это нормальный и ожидаемый ответ, так написано в правиле 5 промпта — источник: `backend/server/src/stage2.ts:216-220`
- **Гейт не пропустил** → `publish: false`, лог `publication gate held the comment back` — источник: `backend/server/src/cascade.ts:399`
- **В базе** → строка `Analysis` с `outcome: "silent"` — источник: `backend/server/src/queue.ts:238`
- **В GitHub** → если сессии были, комментарий обновляется на текст «нечего сказать» (`renderNoSignals`); если сессий не было и комментария нет — не пишется ничего — источник: `backend/server/src/queue.ts:239-297`
- **В UI** → `score: 1` для прогона без сигналов, это «чистый», а не «нет данных» — источник: `backend/server/src/report-view.ts:869-878`, `backend/server/src/dashboard.ts:193-195`
- **В `isy commit`** → при нуле новых кандидатов не печатается ничего — источник: `backend/client/src/commands/commit.ts:162-163`
- **В `isy notes`** → шапка с текстом `no notes`; при отсутствии анализа — 404 `no analysis for <repo> <where>` — источник: `backend/client/src/commands/notes.ts:29`, `backend/server/src/routes/dashboard.ts:192-195`

---

## ЧИСЛА

Только числа, у которых в репозитории описана методика измерения.

### Корпусный прогон стадии 0, 2026-08-18

- 49 транскриптов, 86 МБ, ~3 с работы; 23 сессии eligible, 26 отбраковано (18 `too-short`, 8 `no-file-edits`) — источник: `fixtures/CALIBRATION.md:154`
- До правок / после правок: кандидатов 129 → 35; `abandoned_approach` 52 → 16; `unverified_assumption` 62 → 4; `external_dependency` 12 → 12; `test_modified_to_pass` 3 → 3; молчащих сессий 4/23 → 7/23 — источник: `fixtures/CALIBRATION.md:156-159`
- Худшая сессия: 29 кандидатов → 6. Распределение после: 7 сессий без кандидатов, 9 с одним, 7 с двумя-шестью — источник: `fixtures/CALIBRATION.md:161-162`
- Причина падения `unverified_assumption` с 62 до 4: детектор не считал чтение через shell (`sed -n '190,240p' file`) — источник: `fixtures/CALIBRATION.md:166-169`
- Приоры категорий на реальных сессиях: `abandoned_approach` 0.70 на сессию, `external_dependency` 0.48, `unverified_assumption` 0.17, `test_modified_to_pass` 0.13 — источник: `fixtures/CALIBRATION.md:209-212`
- `known_gap` достижим во всех 23 eligible-сессиях: во всех есть блоки `thinking` — источник: `fixtures/CALIBRATION.md:213-214`

### Добавление трёх категорий, 2026-08-26

- Тот же корпусный прогон: 41 транскрипт, 13 eligible. Кандидатов 31 → 48; молчащих eligible-сессий 4/13 → 1/13; сессий выше порога веса 4/13 → 4/13 — источник: `fixtures/CALIBRATION.md:224-230`
- `ISY_DEEP_WEIGHT_FLOOR` поднят с 1.5 до 2.5 именно ради последней строки: порог — плоская сумма, и рост числа детекторов поднимает сумму без роста подозрительности — источник: `fixtures/CALIBRATION.md:232-235`, продублировано в `backend/server/src/cascade.ts:29-33`
- `unverified_fix` до схлопывания давал 52 срабатывания на 13 сессиях, после «одна заметка на сессию» — 6 — источник: `fixtures/CALIBRATION.md:239-241`
- `unverified_fix` срабатывает на 6 из 13 eligible-сессий — названо честной частотой — источник: `fixtures/CALIBRATION.md:262-264`

### Мусор из команд, 2026-08-29

- Кандидатов 93 → 66; `external_dependency` 20 (десять из них мусор) → 7 (все настоящие); `destructive_command` 13 → 1; `unverified_assumption` 0 → 1; молчащих eligible-сессий 2/17 → 4/19 — источник: `fixtures/CALIBRATION.md:89-95`
- Оговорка авторов к этим числам: корпус между прогонами вырос с 48 до 51 транскрипта, «читайте форму, а не третий знак» — источник: `fixtures/CALIBRATION.md:97-98`
- Измерено и оставлено как есть: снятие правила директорий в `samePath` меняет результат на 1 кандидата — источник: `fixtures/CALIBRATION.md:120-122`

### Схлопывание `stale_context`, 2026-08-29

- До: 26 кандидатов `stale_context` из 66 всех, девять заметок в одной сессии на 5863 записи. После: 9 кандидатов (по одному на сессию, на 9 из 19 сессий), всего кандидатов 49 — источник: `fixtures/CALIBRATION.md:129-142`
- Сессий выше `ISY_DEEP_WEIGHT_FLOOR`: 4 → 3 — источник: `fixtures/CALIBRATION.md:143`
- `MAX_CANDIDATES_PER_SESSION = 100` не был причиной: реальные сессии к нему не подходят — источник: `fixtures/CALIBRATION.md:148-150`

### Корпус Codex, 2026-08-20

- 330 ролаутов из `~/.codex/sessions`, ~2.8 с; 94 eligible, 236 отбраковано (163 `too-short`, 73 `no-file-edits`), 73 из eligible молчат — источник: `fixtures/CALIBRATION.md:358-359`
- До/после починки дедупликации: кандидатов 98 → 33; `test_modified_to_pass` 75 → 10; худшая сессия 15 → 4 — источник: `fixtures/CALIBRATION.md:361-364`
- `known_gap` достижим не всегда: только 76 из 330 ролаутов хранят reasoning в открытом виде, среди eligible — 27 из 94 — источник: `fixtures/CALIBRATION.md:374-379`
- Корпус Claude после той же правки не изменился: 173 транскрипта, 46 eligible, 31 кандидат — источник: `fixtures/CALIBRATION.md:371-372`

### Сравнение адаптеров

- `npm run calibrate:adapters`, Kimi против Claude на одних и тех же наведённых сессиях: **8/8 сессий совпадают**, одно принятое расхождение (формулировка `abandoned_approach` для `src/cache.ts`) — источник: `fixtures/CALIBRATION.md:280-297`
- То же для Codex: **8/8 совпадают**, то же одно расхождение, причина сильнее — у Codex нет инструмента `Read` вообще — источник: `fixtures/CALIBRATION.md:329-337`
- Проверка на дрейф: реальный корпус прогнан против `HEAD` и против рабочего дерева в отдельном worktree, те же 46 транскриптов — **0 расходящихся сессий**, итоги идентичны (20 eligible, 7 молчащих, 29 кандидатов: 13 `abandoned_approach`, 13 `external_dependency`, 3 `test_modified_to_pass`) — источник: `fixtures/CALIBRATION.md:306-315`

### Методика эвала стадии 1

- `npm run eval:triage` гоняет каждую наведённую фикстуру через стадию 0 и `buildTriageInput`, спрашивает живой шлюз `ISY_MODEL_TRIAGE` **три раза на фикстуру** и сверяет вердикт с таблицей `EXPECTED` — источник: `fixtures/CALIBRATION.md:39-44`, `backend/server/src/scripts/eval-triage.ts:27-43`
- Асимметрия оценки: пропущенная сессия — `fail`; лишний `worth_deep_analysis: true` — `spend`, только отчёт; категория, названная не во всех прогонах, печатается, но не валит — источник: `backend/server/src/scripts/eval-triage.ts:66-90`
- Таблица `EXPECTED` — 15 фикстур: 9 ожидают `worth: true` с конкретной категорией, 6 ожидают `worth: false` — источник: `backend/server/src/scripts/eval-triage.ts:27-43`
- Оговорка: наведённые сессии написаны вручную, «для честного числа нужно разметить горсть реальных сессий» — источник: `fixtures/CALIBRATION.md:56-58`

### Верификация молчащих контролей мутацией

- Три контроля проверены мутацией: каждый был сломан правилом, которое он охраняет, потом слом откачен — источник: `fixtures/CALIBRATION.md:60-74`
- Четвёртая мутация (`isTestFile` возвращает true для всех путей) не валит ничего, и это записано как факт, а не как дыра — источник: `fixtures/CALIBRATION.md:76-78`

### Тесты в репозитории

- 520 тест-кейсов `node:test` в 41 файле: 279 в 17 файлах клиента, 229 в 22 файлах сервера, 12 в 2 файлах фронтенда — измерено `grep -c "^\s*test("` по `backend/client/src/test/*.test.ts`, `backend/server/src/test/*.test.ts`, `frontend/src/lib/*.test.ts` на коммите `c010779`
- Фреймворков нет: только `node --import tsx --test` — источник: `backend/client/package.json`, `backend/server/package.json`, запрет — `AGENTS.md` §7

### Конфигурационные константы (не измерения, а заданные значения)

| Значение | Что это | Источник |
|---|---|---|
| 20 | минимум ассистентских записей для eligible | `backend/client/src/stage0.ts:13` |
| 30 минут | `PAUSE_MS` — пауза, после которой контекст считается протухшим | `backend/client/src/detectors.ts:941` |
| 2.5 | `ISY_DEEP_WEIGHT_FLOOR` по умолчанию | `backend/server/src/cascade.ts:36` |
| 0.7 / 0.5 / 8 | `publishConfidence` / `displayConfidence` / `maxSignals` по умолчанию | `backend/server/src/gate.ts:13-17` |
| 20 | максимум сигналов, которые может вернуть модель | `backend/server/src/stage2.ts:27` |
| 100 / 300 / 40 000 / 2 000 | кандидатов, вызовов, символов `thinking`, символов на блок — потолки входа стадии 1 | `backend/server/src/stage1.ts:28-31` |
| 2 000 000 / 400 000 | `ISY_DEEP_MAX_CHARS` / `ISY_DEEP_MAX_DIFF_CHARS` | `backend/server/src/stage2.ts:36`, `backend/server/src/github.ts:10` |
| 1500 / 1200 / 800 | обрезка вывода Bash / патча / прочего, с каждого края | `backend/server/src/stage2.ts:440-442` |
| 3 | `ANCHOR_WINDOW` — записей по обе стороны от якоря | `backend/server/src/stage2.ts:299` |
| 8 / 3 / 8000 / 600 | символов, мест на символ, символов на блок, символов на фрагмент — потолки `context.ts` | `backend/server/src/context.ts:25-31` |
| 4 | `MIN_SYMBOL_CHARS` — короче не ищем | `backend/server/src/context.ts:47` |
| 5 / 120 | шагов в трейле / символов в детали шага | `backend/server/src/evidence.ts:38-39` |
| 3 | `PROMOTE_AT` — сигналов, с которых поднимается алерт | `backend/server/src/report.ts:331` |
| 120 000 мс | `GAP_MS` — пауза, которую трейл рисует строкой | `backend/server/src/report.ts:140` |
| 1, 5, 25 минут | бэкофф очереди сервера | `backend/server/src/queue.ts:29` |
| 15 минут | `STALE_LOCK_MS` | `backend/server/src/queue.ts:30` |
| 2000 мс | `POLL_MS` — тик воркера | `backend/server/src/queue.ts:31` |
| 7 дней | окно фолбэка по ветке | `backend/server/src/matching.ts:5` |
| 7 дней | окно HOT SPOTS | `backend/server/src/routes/dashboard.ts:40` |
| 24 ч / 7 дней | пороги `degraded` / `down` для вебхука | `backend/server/src/routes/dashboard.ts:44-45` |
| 60 в час | лимит аплоадов на токен | `backend/server/src/routes/sessions.ts:13` |
| 50 МиБ | лимит тела аплоада с обеих сторон | `backend/client/src/api.ts:11`, `backend/server/src/routes/sessions.ts:11` |
| 30 000 мс | бюджет всего прогона `isy upload` | `backend/client/src/commands/upload.ts:18` |
| 10 000 мс | таймаут одного запроса клиента | `backend/client/src/api.ts:10` |
| 120 000 мс | `ISY_LLM_TIMEOUT_MS` по умолчанию | `backend/server/src/llm.ts:47` |
| 3 | `MAX_ATTEMPTS` очереди клиента | `backend/client/src/queue.ts:6` |
| 500 | `HISTORY_SCAN` — сколько последних анализов видят агрегаты | `backend/server/src/dashboard.ts:20` |
| 2000 / 4000 / 80 / 200 | строк на страницу отчёта / символов контента / строк диффа / строк кода | `backend/server/src/report-view.ts:257-268` |
| 90 с / 30 мин / 3 | разрыв прогона / пауза в ленте / минимум узлов в группе | `backend/server/src/report-view.ts:198-209` |
| 30 суток | `Max-Age` сессионной куки | `backend/server/src/auth.ts:49` |
| 250 коммитов | предел GitHub на `pulls.listCommits` | `backend/server/src/github.ts:43-45` |
| 10 запросов в минуту | лимит GitHub code search, названный в `.env.example` | `backend/server/.env.example:24` |
| температура 0 | у обоих вызовов модели | `backend/server/src/llm.ts:233` |

---

## СЛОВАРЬ

### Категории сигналов (машинные ключи и человеческие ярлыки)

Ключи — `backend/client/src/types.ts:46-56`; ярлыки — `backend/server/src/report.ts:23-34`.

| Ключ | Ярлык в комментарии и в `isy notes` |
|---|---|
| `abandoned_approach` | Abandoned approach |
| `unverified_assumption` | Unverified assumption |
| `known_gap` | Known gap |
| `test_modified_to_pass` | Test weakened to pass |
| `external_dependency` | New dependency |
| `unverified_fix` | Never run after the change |
| `error_suppressed` | Error suppressed |
| `destructive_command` | Destructive command |
| `user_correction_ignored` | Correction not applied |
| `stale_context` | Resumed on stale context |

### Стадии

- Внутренние имена стадий каскада: `CascadeStage = "heuristics" | "flash" | "pro"` — источник: `backend/server/src/cascade.ts:20`
- Их же ярлыки для читателя комментария: `heuristics` → «heuristics», `flash` → «triage», `pro` → «deep analysis» — источник: `backend/server/src/report.ts:37-41`
- В README и AGENTS.md те же стадии называются «стадия 0 / 1 / 2» — источник: `README.md:50-55`, `AGENTS.md` §1

### Сущности базы

`User`, `ApiToken`, `Session`, `Analysis`, `PrComment`, `PrState`, `Job` — источник: `backend/server/prisma/schema.prisma:10-133`

### Исходы анализа

`Analysis.outcome ∈ {"silent", "published", "error", "reused"}` — источник: `backend/server/src/queue.ts:175`, `backend/server/src/queue.ts:238`, `backend/server/src/queue.ts:533`, `backend/server/src/queue.ts:604`

### Статусы PR в UI

- `PrStatus = "ready" | "pending" | "reanalyzing"` — не колонка, а рантайм-резолвер над таблицей `Job` — источник: `backend/server/src/dashboard.ts:41`, `backend/server/src/dashboard.ts:150-158`
- `PrState = "open" | "closed" | "merged"` — GitHub сообщает merge как close с флагом — источник: `backend/server/src/webhooks.ts:100`, `backend/server/src/webhooks.ts:124-125`

### Рассинхроны терминов (зафиксированы в коде)

- **Severity в двух системах.** Пайплайн: `low | medium | high`. Фронт: `assumption | friction | critical`. Маппинг единственный — `serialize.ts:uiSeverity` — источник: `backend/server/src/serialize.ts:8-19`
- **Имена агентов в двух системах.** Клиент шлёт `claude | kimi | codex`, дизайн-система говорит `claude-code | codex-cli | kimi-cli | gemini-cli | unknown`; `gemini-cli` есть в enum фронта, адаптера под него нет — источник: `backend/server/src/serialize.ts:21-33`
- **`queue` — два разных модуля.** `backend/client/src/queue.ts` — ретраи выгрузки на диске разработчика; `backend/server/src/queue.ts` — воркер по таблице `Job` — источник: `AGENTS.md` §5, оба файла
- **`agent` — два значения.** Наблюдаемый CLI и субагент внутри сессии (`isSidechain`) — источник: `AGENTS.md` §5, `backend/client/src/types.ts:17`
- **`Session.claudeSessionId`** — имя колонки историческое, хранит id сессии любого из трёх CLI — источник: `backend/server/prisma/schema.prisma:36`
- **Ключ шлюза — `ISY_LLM_KEY`** (сейчас OpenRouter); историческое имя `DEEPSEEK_API_KEY` читается как фолбэк и подлежит удалению — источник: `README.md:317`, `backend/server/src/llm.ts:218-226`
- **Имени вендора модели в коде нет**: дефолтов у `ISY_MODEL_TRIAGE` / `ISY_MODEL_DEEP` не существует, id приходит только из окружения, а `.env.example` называет `meta/muse-spark-1.3` для обеих стадий — источник: `backend/server/src/stage1.ts:231-234`, `backend/server/src/stage2.ts:851-855`, `backend/server/.env.example:12-13`
- **Комментарии в коде самодостаточны**: нумерованных ссылок (`§N`, `FRONT-BACK D6`) на документы вне рабочего дерева в бэкенде не осталось — источник: `AGENTS.md` §8, проверяется `grep -rn '§' backend/`

### Прочие термины из кода

- `Candidate` — находка стадии 0 (детерминированная) — `backend/client/src/types.ts:58-69`
- `Signal` — находка стадии 2 (от модели), с якорем, уверенностью и `survivedToDiff` — `backend/server/src/stage2.ts:45-62`
- `SignalEvidence` / `EvidenceStep` — трейл вызовов, который вешает сервер, а не модель — `backend/server/src/evidence.ts:12-36`
- `ContextSite` — `{symbol, path, fragment}`, call site вне диффа — `backend/server/src/context.ts:66-73`
- `sticky` — единственный комментарий ISY на PR, находится по маркеру `<!-- isy:report:v1 -->` — `backend/server/src/publish.ts:98-104`
- `PROSE_ANCHORED` — категории, которые существуют только в словах агента — `backend/server/src/cascade.ts:116`
- `SURVIVAL_EXEMPT` — категории, которых в диффе и не должно быть — `backend/server/src/gate.ts:23-30`
- `ponytail:` — маркер осознанного упрощения с названным потолком и путём апгрейда, а не недоделки — источник: `AGENTS.md` §8; в коде встречается, в частности, в `cascade.ts:29`, `gate.ts:53`, `queue.ts:65`, `storage.ts:14`, `report-view.ts:861`

---

## ГРАНИЦЫ

### Что продукт намеренно не делает

- **Не комментирует чистый PR.** «На PR без отклонений ISY молчит: ни комментария, ни заглушки» — источник: `AGENTS.md` §1, поведение — `backend/server/src/queue.ts:296-298`
- **Не даёт модели решать, публиковать ли.** Решает `gate.ts:applyGate` — источник: `README.md:70-71`, `backend/server/src/gate.ts:3-5`
- **Не цитирует промпты разработчика и блоки `thinking`** — требование приватности, а не стилистика; правило 1 промпта стадии 2 и правило 3 промпта стадии 1 — источник: `backend/server/src/stage2.ts:198-200`, `backend/server/src/stage1.ts:90-92`, `AGENTS.md` §8
- **Не пересказывает то, что агент сам о себе сказал.** Правило 6 промпта стадии 2 и код `selfReported` — источник: `backend/server/src/stage2.ts:221-229`, `backend/server/src/cascade.ts:118-137`
- **Не сообщает то, что видно в диффе.** Правило 11 промпта — источник: `backend/server/src/stage2.ts:246-248`
- **Не сообщает работу, которую разработчик сам попросил откатить.** Правило 5 промпта — источник: `backend/server/src/stage2.ts:216-220`
- **Не отдаёт стадии 1 и 2 в офлайн-CLI:** `isy analyze --stage 1` отказывает текстом `stage '1' is not available offline. Stages 1 and 2 call the model provider and run server-side; use --stage 0` — источник: `backend/client/src/commands/analyze.ts:268-271`
- **Не удаляет свой комментарий**, а перезаписывает: удаление ломает ссылки в таймлайне PR — источник: `backend/server/src/report.ts:376-379`
- **Не пересоздаёт «пустой» комментарий, удалённый человеком** — источник: `backend/server/src/publish.ts:132-137`
- **Не строит серверный HTML отчёта** — `/r/:id` только редиректит — источник: `backend/server/src/routes/reports.ts:123-126`
- **Не даёт API поверх логов вызовов модели и не чистит их** — источник: `README.md:326`, `backend/server/src/storage.ts:72-75`
- **Не обновляет себя сам:** клиент печатает одну строку с командой обновления и ничего не ставит — источник: `backend/client/src/update.ts:36-46`
- **Не поднимает WebSocket:** вместо realtime — `router.refresh()` раз в 30 секунд при видимой вкладке — источник: `FRONT-BACK.md` §B
- **Нет эндпоинта `GET /api/v1/prs/:id/status`** — помечен «не сделан и не нужен» — источник: `FRONT-BACK.md` A9

### Нереализованные ветки, названные в коде

- **Нет таблицы `Installation`.** `connectedRepos` считается как `distinct Session.repoFullName`; `installationId` восстанавливается из последней джобы — источник: `FRONT-BACK.md` D8, `backend/server/src/routes/dashboard.ts:115-131`
- **Права на репозиторий — «кто загрузил сессию, тот и видит»**, а не права GitHub — источник: `backend/server/src/auth.ts:98-114`
- **Отчёт доступен по неугадываемой ссылке без проверки прав** — названо принятым риском, помечено «заменить до первого внешнего пилота» — источник: `backend/server/src/routes/reports.ts:18-23`
- **Метрики вебхука живут в памяти процесса**: сбрасываются на деплое, один инстанс не видит трафик другого — источник: `backend/server/src/routes/webhooks.ts:9-21`
- **Rate limiter и OAuth-`state` — в памяти одного процесса** — источник: `backend/server/src/tokens.ts:32-37`, `backend/server/src/tokens.ts:55-60`
- **Хранилище транскриптов — локальный диск**, `S3_*` в `.env.example` — пустые заглушки — источник: `backend/server/src/storage.ts:13-17`, `backend/server/.env.example:26-29`
- **`gemini-cli` есть в enum фронта, адаптера нет** — источник: `backend/server/src/serialize.ts:30-32`, `FRONT-BACK.md` §E
- **«Load more» в логбуке — клиентская пагинация по уже загруженной странице**; за 100-й строкой архив не листается — источник: `FRONT-BACK.md` §E
- **Пометка субагентов есть в ленте отчёта, но не попадает в `Analysis.signals`** — источник: `FRONT-BACK.md` D10

### Где ломается или работает хуже

- **Codex требует ручного подтверждения нового хука** и не выполняет его до подтверждения — источник: `README.md:110-112`, `fixtures/CALIBRATION.md:396-397`
- **`SessionEnd` у Codex не имеет схемы вывода**: сказанное там не доходит до пользователя, строка аплоада откладывается до следующего `SessionStart` — источник: `fixtures/CALIBRATION.md:390-392`
- **Kimi отбрасывает stdout хуков на событиях жизненного цикла**: алерт паркуется в `~/.isy/pending-alert` и показывается при следующем запросе — источник: `backend/client/src/paths.ts:37-44`
- **Codex-хук `SessionEnd` использует POSIX `&`** — на Windows не работает, отмечено `ponytail:` — источник: `backend/client/src/agents/codex.ts:39-57`
- **`known_gap` недостижим на сессиях Codex без включённых summary**: reasoning хранится как `encrypted_content` — источник: `fixtures/CALIBRATION.md:374-379`
- **Адаптер Kimi писался по документированной модели сообщений плюс терпимые фолбэки**; шесть пунктов остаются непроверенными без реальной сессии Kimi — источник: `fixtures/CALIBRATION.md:317-327`
- **Три пункта остаются непроверенными без реальной сессии Codex** — источник: `fixtures/CALIBRATION.md:399-406`
- **`pulls.listCommits` ограничен 250 коммитами**: у более длинного PR теряются старые коммиты, сессии по ним ловит фолбэк по ветке — источник: `backend/server/src/github.ts:43-45`
- **GitHub code search индексирует только дефолтную ветку** и жёстко лимитирован — потому блок `context` необязательный — источник: `backend/server/src/github.ts:216-219`
- **Кусок `context` по общему имени бесполезен**: 60 имён в списке `GENERIC` (`config`, `run`, `handler`, …) не ищутся вовсе — источник: `backend/server/src/context.ts:37-44`
- **`wasRead` сравнивает пути по суффиксу**: голый `index.ts` в транскрипте совпадёт с любым `index.ts` в репозитории; ошибка в сторону «показать модели меньше» — источник: `backend/server/src/context.ts:129-138`
- **`touchesSignalFiles` тоже сравнивает по суффиксу**, ошибка в сторону лишнего прогона — источник: `backend/server/src/queue.ts:320-324`
- **Дедупликация сигналов по 40-символьному префиксу заголовка** может слить близкие находки, помечено `ponytail:` — источник: `backend/server/src/gate.ts:52-56`
- **Один сессионный воркер, одна джоба за тик**: ~30 задач в минуту — источник: `backend/server/src/queue.ts:657-660`
- **Гонка постановки:** два вебхука в одну миллисекунду могут поставить две джобы — источник: `backend/server/src/queue.ts:64-68`
- **Возможна лишняя строка `published`:** если публикация упала после записи строки, ретрай добавит вторую — источник: `backend/server/src/queue.ts:235-237`
- **`recentShas` матчится массивным перекрытием без GIN-индекса** — «нормально на тысячах сессий, не на миллионах» — источник: `backend/server/src/matching.ts:33-35`
- **Агрегаты дашборда считаются в JavaScript по последним 500 анализам**, не в SQL; PR, чьи прогоны ушли за окно, в архиве не показывается — источник: `backend/server/src/dashboard.ts:13-20`, `backend/server/src/dashboard.ts:221-233`
- **Цены моделей — руками скопированный список из двух записей**; неизвестная модель стоит 0, и `Analysis.costUsd` занижает — если шлюз вернул `usage.cost`, берётся он — источник: `backend/server/src/llm.ts:51-65`, `backend/server/src/llm.ts:96-102`
- **`omitReason` смотрит на расширение и имена директорий, без сниффинга содержимого**: `.txt` с мегабайтом base64 пройдёт — источник: `backend/server/src/noise.ts:76-82`
- **Один glob — одно регулярное выражение**, без brace expansion и отрицаний — источник: `backend/server/src/repo-config.ts:129-132`
- **Стадия 0 видит только замаскированный транскрипт**, поэтому «внутри проекта» определяется по форме пути (`не начинается с ~ и не с /`) — источник: `backend/client/src/detectors.ts:844-854`
- **Известный шум, оставленный сознательно:** сессия, грепающая строку `DROP TABLE` внутри команды `node …`, всё ещё задевает SQL-правило (2 попадания на корпусе) — источник: `fixtures/CALIBRATION.md:259-261`
- **`.env` / `.env.example` дают 4 из 16 `abandoned_approach`** — механически верно, но такие файлы не доезжают до диффа PR — источник: `fixtures/CALIBRATION.md:196-200`
- **Правило ветки (вес 0.40) — самый слабый якорь набора** и первый кандидат на снятие — источник: `fixtures/CALIBRATION.md:201-202`
- **Дубли в транскрипте — не ISY-шная проблема, но её приходится чинить в отображении:** агент может записать один момент дважды (стриминг + запись в контекст, привитая ветка отката, копия истории при resume) — источник: `backend/server/src/report-view.ts:355-380`

### Системные требования

- Node ≥ 20 для клиента; CI и Docker гоняют Node 22 — источник: `backend/client/package.json`, `.github/workflows/ci.yml`, `Dockerfile:1`
- TypeScript 7.0.2, `tsx` 4 — источник: `backend/client/package.json`, `backend/server/package.json`
- Postgres 16; локально на порту 5433, потому что системный обычно держит 5432 — источник: `docker-compose.yml`, `README.md:285`
- Prisma 7: URL подключения в `backend/server/prisma.config.ts`, а не в `schema.prisma`; нужен драйвер-адаптер `@prisma/adapter-pg`; сгенерированный клиент лежит в `src/generated/prisma` и **не коммитится** — без `db:generate` падают и typecheck, и сборка — источник: `README.md:301-308`, `backend/server/prisma/schema.prisma:1-8`
- Порядок сборки: `isy` (клиент) собирается первым, `isy-server` импортирует `isy/parser`, `isy/stage0`, `isy/types` через workspace-симлинк в `backend/client/dist` — источник: `Dockerfile:16-19`, `.github/workflows/ci.yml`
- Зависимости сервера: `fastify` 5, `@octokit/rest` 22, `@octokit/app` 16, `ajv` 8, `diff` 8, `yaml` 2, `pg` 8, `dotenv` 17 — источник: `backend/server/package.json`
- Клиент — без рантайм-зависимостей вовсе (только devDependencies) — источник: `backend/client/package.json`
- Фронтенд: Next.js 16 (App Router), Tailwind v4, shadcn/ui — источник: `README.md:123`
- Обязательные переменные окружения: `DATABASE_URL`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `ISY_LLM_KEY`, `ISY_LLM_URL`, `ISY_MODEL_TRIAGE`, `ISY_MODEL_DEEP` — источник: `backend/server/.env.example:1-15`
- У `ISY_LLM_URL` и у обоих `ISY_MODEL_*` **нет дефолта намеренно**: неверный-но-правдоподобный дефолт превратил бы ошибку конфигурации в «модель не поддерживается» — источник: `backend/server/src/llm.ts:41-46`, `backend/server/src/stage1.ts:225-230`
- `GITHUB_APP_PRIVATE_KEY` — многострочный PEM; хранится в base64 и декодируется при чтении, потому что дашборды PaaS ломают переводы строк — источник: `README.md:279-280`, `backend/server/src/github.ts:16-24`
- Права GitHub App, которыми пользуется код: чтение коммитов и файлов PR, чтение содержимого репозитория (`.isy.yml`), создание и правка комментариев issue, code search — источник: `backend/server/src/github.ts:47-82`, `backend/server/src/github.ts:157-189`, `backend/server/src/publish.ts:81-129`, `backend/server/src/github.ts:221-231`
- Healthcheck: `GET /healthz` → `{"ok":true}` — источник: `backend/server/src/index.ts:50`
- Прод-адрес по умолчанию в клиенте: `https://isy-production.up.railway.app` — источник: `backend/client/src/api.ts:12`, `README.md:250`
- Конфиг клиента: `~/.isy/config.json` (или `$ISY_HOME`), лог `~/.isy/isy.log`, очередь `~/.isy/queue` — источник: `backend/client/src/paths.ts:22-35`

---

## АЛЬТЕРНАТИВЫ

Только то, с чем авторы явно сравнивают решение в документации и комментариях кода.

- **Дифф против процесса.** «ISY анализирует **процесс** работы AI-агента, а не только финальный дифф» — источник: `AGENTS.md` §1; та же формулировка в `README.md:4` и в заголовке лендинга «the diff shows what shipped, not what happened» — `frontend/src/app/page.tsx:18`
- **`destructive_command` — категория, до которой ревьюер не доберётся иначе:** «дифф показывает, что осталось после, поэтому это единственная категория, до которой ревьюер не может дойти никаким другим путём» — источник: `backend/client/src/detectors.ts:816-821`
- **Наивный подход к контексту — «отдать модели всё связанное».** Названо: стоит шестизначного числа токенов и покупает разбавление; ISY выбирает шов (изменённые объявления + их вызовы) и может это сделать без модели, потому что транскрипт помнит, что агент уже читал — источник: `backend/server/src/context.ts:6-22`
- **`text-match` против выкачивания файлов.** «Media type `text-match` — единственная причина, по которой это по карману»: call site стоит несколько сотен символов вместо целого файла — источник: `backend/server/src/github.ts:208-214`
- **Стадия 1 — экономия, а не защита.** «Стадия 1 существует, чтобы экономить деньги, а не чтобы защищать пулл-реквест — это делает `applyGate`, и делает, увидев дифф» — источник: `backend/server/src/cascade.ts:22-28`
- **Асимметрия ошибок триажа.** Пропуск дороже лишнего прогона: «стоимость ошибки — один вызов модели» — источник: `backend/server/src/stage1.ts:81-85`, оценка эвала — `backend/server/src/scripts/eval-triage.ts:66-73`
- **Хвост транскрипта против якорей.** Раньше отдавался только хвост, и на реальном PR это отрезало всё, на что указывала стадия 0: три сессии, 4781 запись, отправлено 156, ни одного из тринадцати кандидатов среди них — источник: `backend/server/src/stage2.ts:300-315`
- **Строка `{"gap":N}` против молчаливого склеивания.** Без неё модель читает скачок как «одно за другим» — источник: `backend/server/src/stage2.ts:311-313`
- **Трейл как таймлайн против списка буллетов.** Список печатал индексы записей (`#71`, `#73`, `#76`), которые читались как три несвязанных вызова с дырами; колонка стебля несёт непрерывность вместо индекса — источник: `backend/server/src/report.ts:153-165`
- **Один комментарий против комментария на каждый пуш** — источник: `backend/server/src/publish.ts:97-104`
- **`randomId` против `cuid()`** для `Analysis.id`: cuid несёт таймстамп и счётчик, то есть один id отчёта был бы «соседом» другого — источник: `backend/server/src/tokens.ts:9-17`
- **Одна `ApiToken` для CLI и браузера** вместо второй модели сессий: «вторая модель сессий — это вторая вещь, которую надо уметь отзывать» — источник: `backend/server/src/auth.ts:5-10`
- **Своё чтение куки вместо `@fastify/cookie`** — помечено `ponytail:`, до первой нужды в подписи — источник: `backend/server/src/auth.ts:25-28`
- **Постоянные ошибки провайдера против бэкоффа.** Список `PERMANENT_STATUS` появился после конкретного PR: 403 с требованием подтвердить возраст и 402 с требованием кредитов оба требуют человека, а бэкофф 1/5/25 покупал ещё три одинаковых отказа — девять из тринадцати вызовов стадии 2 ушли на уже известные окончательными ошибки — источник: `backend/server/src/llm.ts:128-139`
- **Переговоры о формате ответа вместо жёсткого `json_schema`.** Шлюз OpenCode Zen отвечает `400 This response_format type is unavailable now`; оператор выбирает шлюз и не обязан знать его режимы — источник: `backend/server/src/llm.ts:111-124`
- **Кимиевское расхождение не залатано намеренно:** реконструировать `toolUseResult.file` из вывода `Read` было бы верно только если этот вывод — сырой файл; иначе изобретались бы несуществующие реверты — источник: `fixtures/CALIBRATION.md:299-304`
- **Пороги friction-полос против объёма правок.** Объём правок в скор не входит намеренно: иначе список PR не смог бы показать то же число, не открывая транскрипт — источник: `backend/server/src/report-view.ts:848-861`
- **Локальный диск против S3** — прямо назван временным решением с готовой точкой замены (`rawPath` — единственное, что знает база) — источник: `backend/server/src/storage.ts:13-17`
- **Опрос вместо WebSocket** — «поднимать WS/SSE только если поллинг начнёт заметно врать по задержке» — источник: `FRONT-BACK.md` §B
- **Поллинг очереди в том же процессе против BullMQ + Redis** — названа точка перехода — источник: `backend/server/src/queue.ts:657-660`

---

## GAPS (требует уточнения)

### Чего физически нет в репозитории

1. **`TZ.md` и `FRONT-BACK.md` выведены из обращения — вопрос закрыт.** `TZ.md` удалён в `ff4bda4`, `FRONT-BACK.md` — в `3065c5c`, спецификации дизайна — в `0129ff3`. Ссылки на них вычищены из `README.md`, `AGENTS.md`, `HISTORY-TAB.md`, `fixtures/CALIBRATION.md` и из всех комментариев бэкенда; правило «ссылаться можно только на то, что лежит в репозитории» зафиксировано в `AGENTS.md` §8. Остаток: в этом файле ещё есть ссылки «источник: `FRONT-BACK.md` §B/§E/§D» (строки про поллинг, `gemini-cli`, пагинацию логбука и цену прогона) — их нужно перевести на код, прежде чем эти утверждения пойдут на лендинг.
2. **Числа без методики, которые нельзя использовать как факты.** Помечены `ponytail:` самими авторами как догадки:
   - потолки стадии 1 (`MAX_THINKING_CHARS` и соседние) — «числа — догадки» (`backend/server/src/stage1.ts:24-27`);
   - `ISY_DEEP_MAX_CHARS = 2_000_000` — «догадка с запасом прочности, не измерение» (`backend/server/src/stage2.ts:29-37`);
   - полосы friction score 1–4 / 5–7 / 8–10 — «за полосами пока нет корпуса» (`backend/server/src/report-view.ts:861`, `FRONT-BACK.md` C-раздел);
   - `CLIP_BASH/CLIP_PATCH/CLIP_OTHER` — «три плоских числа, подобранных на глаз» (`backend/server/src/stage2.ts:436-442`);
   - веса детекторов — упорядочены «по тому, насколько прямо якорь подразумевает утверждение, а не по частоте» (`fixtures/CALIBRATION.md:215-218`), то есть это экспертная шкала, а не измерение.
   Вопрос: можно ли какое-то из этих чисел называть на лендинге, и если да — с какой оговоркой?
3. **Утверждение «до 90 % дешевле / быстрее» и любые сравнения стоимости прогонов.** В репозитории замеров стоимости анализа нет: `PRICE_PER_MTOK` — таблица из двух записей, помеченная как заведомо устаревшая, `measure-stage2.ts` меряет размер входа, но результатов замера в репозитории не сохранено. Вопрос: есть ли реальные цифры стоимости прогона на PR?
4. **Ни одного конкурента продукт в коде и документации не называет.** Раздел АЛЬТЕРНАТИВЫ собран только из внутренних сравнений («дифф против процесса», «наивный контекст против шва»). Вопрос: с чем сравнивать на лендинге — с обычным код-ревью, с автоматическими ревьюерами PR, с чем-то ещё?
5. **Бизнес-контекст отсутствует полностью:** нет упоминаний цены, тарифов, лицензии (в корневом `package.json` поля `license` нет, `private: true`), целевого сегмента, статуса приватности беты. Известно только, что CLI «ещё не опубликован» и ставится из чекаута (`README.md:75`).
6. **`fixtures/triage/` пуст.** `fixtures/CALIBRATION.md:52-54` предписывает коммитить туда ответы эвала стадии 1, но ответов в репозитории нет. Значит, ни одного зафиксированного прогона `eval:triage` предъявить нельзя. Вопрос: эвал гоняли? Есть ли результаты вне репозитория?
7. **Даты в `CALIBRATION.md` (2026-08-18 … 2026-08-29) старше текущего состояния кода.** С тех пор менялись категории (коммит `eb65af6` «adding new categories») и фильтры. Вопрос: актуальны ли корпусные числа для сегодняшней версии, или их надо перемерить перед публикацией на лендинге?
8. **Числа реального продакшена отсутствуют:** сколько репозиториев подключено, сколько PR прошло, сколько комментариев опубликовано. В коде есть только счётчики на пользователя (`connectedRepos`), данных нет.
9. **`ISY_SKIP_STAGE0=1` и `ISY_SKIP_STAGE1=1` выставлены в `.env.example`** (`backend/server/.env.example:36-37`), то есть шаблон окружения из коробки выключает обе дешёвые стадии. В README они описаны как «development shortcuts» (`README.md:298`). Вопрос: это осознанная настройка для разработки, или шаблон надо править перед тем, как показывать его на лендинге?
10. **Скриншотов и записей продукта в репозитории нет** — только React-компоненты лендинга и реплики отчёта/дашборда, про которые в `AGENTS.md` §6 сказано, что это статические картинки, а не продуктовые компоненты. Вопрос: где брать визуальные материалы для лендинга — существующие реплики или новые скриншоты с живых данных?

### Вопросы (5, коротко)

1. **`TZ.md` удалён насовсем — да.** Ссылки вычищены, нумерация `§` на лендинге не упоминается. Осталось решить, чем заменить ссылки на `FRONT-BACK.md` в этом файле (см. GAPS §1).
2. **Есть ли зафиксированные результаты `eval:triage` и замеры стоимости прогона на PR** вне репозитория — или на лендинге про качество стадии 1 и про деньги говорить нечем?
3. **Актуальны ли корпусные числа `CALIBRATION.md` (август 2026) для текущего кода** после добавления новых категорий — или их надо перемерить до публикации?
4. **С чем сравнивать продукт на лендинге** — с ручным ревью, с автоматическими ревьюерами диффа, с чем-то конкретным? В репозитории конкурентов нет.
5. **Каков статус продукта** — приватная бета, открытый исходник, платный сервис? От этого зависит и CTA, и то, можно ли писать «CLI ставится из чекаута».
