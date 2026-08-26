# ISY (I See Ya) — техническое задание MVP

**Версия:** 1.0
**Дата:** 14 августа 2026
**Срок:** 7–10 дней
**Команда:** 2 человека
**Статус:** к реализации

---

## 1. Что делаем

ISY анализирует **процесс** работы AI-агента, а не только результат. Читает транскрипт сессии Claude Code, находит в нём решения, которые не видны в финальном диффе, и публикует краткий отчёт в пулл-реквесте — **только если есть что сказать**.

### Границы MVP

| Входит | Не входит |
|---|---|
| Claude Code как единственный агент | Cursor, Codex, прочие агенты |
| GitHub как единственный хостинг | GitLab, Bitbucket |
| Один sticky-комментарий в PR | Inline-комментарии на строки диффа |
| GitHub OAuth + выдача токена | Биллинг, роли, организации, мультитенантность |
| Страница отчёта по прямой ссылке | Дашборд, аналитика по команде |
| Полные транскрипты в анализ | Сжатие и фильтрация шума (см. §12) |
| Несколько сессий на один PR | Одна сессия на несколько PR |
| Обновление PR и force-push | — |

### Критерий приёмки

1. Разработчик ставит хук одной командой, работает в Claude Code, открывает PR — в PR появляется осмысленный комментарий с сигналами, подтверждёнными фактами из сессии.
2. На PR без отклонений ISY **молчит**: ни комментария, ни пустой заглушки, ни строчки в ленте обсуждения.
3. Push новых коммитов в тот же PR обновляет существующий комментарий, а не создаёт второй.

Оба пункта проверяются на реальном репозитории вручную, формальные метрики precision/recall в MVP не считаем.

---

## 2. Глоссарий

| Термин | Значение |
|---|---|
| **Сессия** | Одна непрерывная работа Claude Code, файл `~/.claude/projects/<slug>/<sessionId>.jsonl` |
| **Транскрипт** | Содержимое этого файла: JSONL, одна запись на строку |
| **Сигнал** | Обнаруженный факт одной из пяти категорий (§7.1) |
| **Якорь** | Механическое подтверждение сигнала: конкретный `tool_use`, `uuid` записи или строка диффа |
| **Каскад** | Трёхстадийный пайплайн анализа (§7) |
| **Гейт** | Условие, при котором обработка останавливается и ISY молчит |
| **Sticky-комментарий** | Единственный комментарий ISY в PR, обновляемый по скрытому маркеру |

---

## 3. Формат транскрипта Claude Code

Проверено на реальных сессиях (`~/.claude/projects/`, объёмы от 464 КБ до 9,6 МБ на проект).

JSONL, одна запись на строку. Значимые поля верхнего уровня:

| Поле | Назначение для ISY |
|---|---|
| `type` | `user` \| `assistant` \| `attachment` \| `ai-title` \| `mode` \| `queue-operation` |
| `sessionId` | Идентификатор сессии, совпадает с именем файла |
| `uuid`, `parentUuid` | Дерево сообщений. Ветвление = откат или альтернативный путь |
| `timestamp` | ISO-8601, нужен для временных корреляций |
| `cwd` | Рабочая директория, помогает сопоставить с репозиторием |
| `gitBranch` | Ветка на момент записи — **есть в транскрипте**, commit SHA нет |
| `version` | Версия Claude Code, для совместимости парсера |
| `isSidechain` | Запись относится к субагенту |
| `message.content[]` | Блоки: `text`, `thinking`, `tool_use`, `tool_result` |
| `toolUseResult` | Развёрнутый результат вызова инструмента |
| `requestId` | Идентификатор запроса к модели |

Ключевое следствие: **commit SHA в транскрипте отсутствует**, его собирает хук отдельно (§4.3).

Парсер обязан быть устойчив к неизвестным полям и типам записей — формат недокументирован и меняется между версиями Claude Code. Неизвестный `type` пропускаем с логированием, не падаем.

---

## 4. Компонент 1 — CLI и хук (`isy`)

npm-пакет, ставится глобально или запускается через `npx`.

### 4.1 Установка

```bash
npx isy init
```

Команда:
1. Открывает браузер на `https://isy.dev/auth/github` (GitHub OAuth).
2. Получает токен разработчика, кладёт в `~/.isy/config.json` с правами `0600`.
3. Дописывает в `~/.claude/settings.json` хук на событие `SessionEnd`:

```json
{
  "hooks": {
    "SessionEnd": [
      { "hooks": [{ "type": "command", "command": "npx isy upload --silent" }] }
    ]
  }
}
```

Если хук уже есть — не дублируем. Если `settings.json` содержит чужие хуки — добавляем свой, не перетираем файл.

### 4.2 Требования к хуку

- **Не блокирует и не роняет сессию.** Любая ошибка — тихая запись в `~/.isy/isy.log`, код возврата 0. Никакого вывода в stdout при `--silent`.
- **Тайм-аут 10 секунд** на загрузку. Превышение — в очередь ретраев.
- **Ретраи:** неотправленные сессии складываются в `~/.isy/queue/`, попытка повтора при следующем запуске хука. Три неудачи — файл помечается и больше не пробуется.
- **Идемпотентность:** повторная отправка той же сессии перезаписывает запись на сервере по `(sessionId, contentHash)`, не создаёт дубль.

### 4.3 Сбор git-метаданных

Хук выполняет в `cwd` сессии:

```
git rev-parse HEAD                      → head_sha
git rev-parse --abbrev-ref HEAD         → branch
git config --get remote.origin.url      → remote_url (нормализовать в owner/repo)
git log --format=%H -n 50               → recent_shas
```

`recent_shas` — фолбэк на случай, когда `head_sha` не попал в PR (сессия закончилась до коммита, был amend или rebase).

Если директория не под git — сессия не отправляется вообще.

### 4.4 Редакция секретов на клиенте

Выполняется **до** отправки, построчно по всему JSONL. Замена на `[ISY_REDACTED:<тип>]`.

Обязательный набор правил:

| Тип | Правило |
|---|---|
| Ключи провайдеров | `sk-[A-Za-z0-9_-]{16,}`, `sk-ant-[A-Za-z0-9_-]{16,}`, `ghp_[A-Za-z0-9]{36}`, `github_pat_[A-Za-z0-9_]{20,}`, `gho_`, `ghs_`, `ghu_` |
| AWS | `AKIA[0-9A-Z]{16}`, `ASIA[0-9A-Z]{16}` |
| Google | `AIza[A-Za-z0-9_-]{35}` |
| Приватные ключи | Всё между `-----BEGIN * PRIVATE KEY-----` и `-----END * PRIVATE KEY-----` |
| JWT | `eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}` |
| Содержимое dotenv | Если `tool_use.input.file_path` матчит `.env*`, тело `tool_result` и `toolUseResult` вырезается целиком |
| Присваивания | `(?i)(password\|passwd\|secret\|token\|api[_-]?key\|private[_-]?key)\s*[=:]\s*["']?[^\s"']{8,}` — значение маскируется |
| Строки подключения | `(postgres\|postgresql\|mysql\|mongodb\|redis\|amqp)://[^\s]*:[^\s]*@` — пароль маскируется |

Правила лежат в одном файле `redact.ts`, покрыты юнит-тестами на каждый паттерн. Список расширяемый через `~/.isy/config.json` → `extraRedactPatterns`.

**Явное ограничение:** регулярки не ловят всё. В `.isy.yml` предусмотрено поле `disabled: true` для отключения ISY на репозитории целиком.

### 4.5 Формат отправки

`POST /api/v1/sessions`, `Content-Encoding: gzip`, `Authorization: Bearer <token>`.

```json
{
  "sessionId": "9494112f-2fb7-43d0-9ac4-846b3d903cd9",
  "contentHash": "sha256:...",
  "startedAt": "2026-08-14T09:12:00Z",
  "endedAt": "2026-08-14T11:40:00Z",
  "claudeVersion": "2.x.x",
  "isyVersion": "0.1.0",
  "git": {
    "remote": "owner/repo",
    "branch": "feat/payments",
    "headSha": "abc123...",
    "recentShas": ["abc123...", "def456..."]
  },
  "transcript": "<base64 gzip jsonl после редакции>"
}
```

Лимит тела — 50 МБ. Превышение: `413`, хук логирует и не ретраит.

### 4.6 Прочие команды

```bash
npx isy status     # токен, очередь, последняя отправка
npx isy upload     # ручная отправка текущей сессии
npx isy logout     # удалить токен и хук
```

---

## 5. Компонент 2 — бэкенд

TypeScript, Node 20+, Fastify (или Express), Prisma, PostgreSQL. Деплой на PaaS (Railway / Fly / Render).

### 5.1 Схема данных

```prisma
model User {
  id           String    @id @default(cuid())
  githubId     Int       @unique
  githubLogin  String
  createdAt    DateTime  @default(now())
  tokens       ApiToken[]
  sessions     Session[]
}

model ApiToken {
  id         String    @id @default(cuid())
  userId     String
  user       User      @relation(fields: [userId], references: [id])
  tokenHash  String    @unique          // хранится только хеш
  lastUsedAt DateTime?
  revokedAt  DateTime?
  createdAt  DateTime  @default(now())
}

model Session {
  id            String   @id @default(cuid())
  userId        String
  user          User     @relation(fields: [userId], references: [id])
  claudeSessionId String
  contentHash   String
  repoFullName  String                  // owner/repo
  branch        String
  headSha       String
  recentShas    String[]
  startedAt     DateTime
  endedAt       DateTime
  rawPath       String                  // путь в объектном хранилище
  sizeBytes     Int
  createdAt     DateTime @default(now())

  @@unique([claudeSessionId, contentHash])
  @@index([repoFullName, headSha])
  @@index([repoFullName, branch])
}

model Analysis {
  id           String   @id @default(cuid())
  repoFullName String
  prNumber     Int
  prHeadSha    String
  sessionIds   String[]
  stage        String                   // heuristics | flash | pro
  outcome      String                   // silent | published | error
  signals      Json                     // Signal[]
  costUsd      Decimal?
  tokensIn     Int?
  tokensOut    Int?
  durationMs   Int?
  error        String?
  createdAt    DateTime @default(now())

  @@index([repoFullName, prNumber])
}

model PrComment {
  id           String   @id @default(cuid())
  repoFullName String
  prNumber     Int
  commentId    BigInt                   // GitHub comment id
  updatedAt    DateTime @updatedAt

  @@unique([repoFullName, prNumber])
}

model Job {
  id          String   @id @default(cuid())
  kind        String                    // analyze_pr
  payload     Json
  status      String   @default("pending")  // pending|running|done|failed
  attempts    Int      @default(0)
  runAfter    DateTime @default(now())
  lockedAt    DateTime?
  lastError   String?
  createdAt   DateTime @default(now())

  @@index([status, runAfter])
}
```

### 5.2 Очередь

Очередь на Postgres, без Redis. Воркер в том же процессе, интервал опроса 2 секунды:

```sql
UPDATE "Job" SET status='running', "lockedAt"=now(), attempts=attempts+1
WHERE id = (
  SELECT id FROM "Job"
  WHERE status='pending' AND "runAfter" <= now()
  ORDER BY "runAfter" LIMIT 1
  FOR UPDATE SKIP LOCKED
) RETURNING *;
```

Ретраи с экспоненциальной задержкой (1, 5, 25 минут), максимум 3 попытки. Записи `running` старше 15 минут возвращаются в `pending` (сторож от упавшего воркера).

> `ponytail: очередь на Postgres — потолок порядка десятков задач в минуту; при росте нагрузки заменить на BullMQ + Redis без изменения интерфейса`

### 5.3 Хранение сырья

Сырой gzip-JSONL — в объектном хранилище, совместимом с S3 (или на диске PaaS-тома для первых дней). В Postgres только путь.

**Ретеншен на время MVP — бессрочный.** Сырьё нужно для перепрогонов при калибровке промптов: без него нельзя ответить на вопрос «сколько данных можно выкинуть без потери качества». Перед любым внешним пилотом ретеншен обязан стать конечным (см. §11).

### 5.4 API

| Метод | Путь | Назначение |
|---|---|---|
| `POST` | `/api/v1/sessions` | Приём транскрипта от хука. Auth: Bearer |
| `GET` | `/api/v1/me` | Проверка токена. Auth: Bearer |
| `GET` | `/auth/github` | Старт OAuth |
| `GET` | `/auth/github/callback` | Колбэк, выдача токена, страница с командой установки |
| `POST` | `/webhooks/github` | Webhook GitHub App. Проверка HMAC-подписи обязательна |
| `GET` | `/r/:analysisId` | Страница отчёта |
| `GET` | `/healthz` | Health-check для PaaS |

Rate limit на `POST /api/v1/sessions` — 60 запросов в час на токен.

---

## 6. Компонент 3 — GitHub App

### 6.1 Права и события

| Право | Уровень | Зачем |
|---|---|---|
| Pull requests | Read & write | Публикация и обновление комментария |
| Contents | Read | Чтение `.isy.yml`, получение диффа |
| Metadata | Read | Обязательно |

События: `pull_request` (`opened`, `synchronize`, `reopened`, `ready_for_review`).

### 6.2 Обработка webhook

1. Проверить HMAC-подпись (`X-Hub-Signature-256`). Не сошлась — `401`, ничего не делаем.
2. Отфильтровать: черновики без `ready_for_review` пропускаем.
3. Поставить `Job` типа `analyze_pr` с `{ repoFullName, prNumber, prHeadSha, installationId }`.
4. Ответить `202` немедленно. Вся работа — в воркере.

Дебаунс: если для той же пары `(repo, prNumber)` уже есть `pending`-задача, обновляем её payload вместо создания новой. Защищает от серии быстрых пушей.

### 6.3 Сопоставление сессий с PR

Порядок, до первого совпадения:

1. **По SHA.** Берём список коммитов PR (`GET /repos/{owner}/{repo}/pulls/{n}/commits`), ищем сессии, у которых `headSha` или любой из `recentShas` входит в этот список.
2. **Фолбэк на ветку.** Если ничего не нашли (типично после force-push — старые SHA перестают существовать), берём сессии того же репозитория с той же `branch`, у которых `endedAt` попадает в окно `[created_at PR − 7 дней, now]`.

Найдено ноль сессий — **молчим полностью**. Никакого комментария, статус `Analysis.outcome = silent`.

### 6.4 Sticky-комментарий

Маркер в конце тела комментария:

```html
<!-- isy:report:v1 -->
```

Алгоритм публикации:
1. Ищем `PrComment` в базе по `(repo, prNumber)`. Нет — перебираем комментарии PR в поиске маркера (восстановление после потери записи).
2. Нашли — `PATCH /repos/{owner}/{repo}/issues/comments/{id}`.
3. Не нашли — `POST /repos/{owner}/{repo}/issues/{n}/comments`, результат сохраняем в `PrComment`.
4. После матчинга сессий (`sessions.length > 0`), **до** каскада — sticky обновляется текстом «Analysis in progress…». PR без сессий остаётся в тишине (§6.3).
5. Новый анализ дал ноль сигналов — **обновляем** sticky (не удаляем):
   - были опубликованные находки — «сигналов больше нет»;
   - стадия 0 отсеяла все сессии — явный текст про heuristics gate;
   - иначе — «Analysed, nothing above the publication threshold».
   Удаление комментария ломает ссылки в ленте обсуждения.

---

## 7. Компонент 4 — каскад анализа

Три стадии, каждая может остановить обработку. Цель — не тратить дорогую модель там, где смотреть нечего, и не публиковать шум.

```
сессии PR
   │
   ├─[Стадия 0] длина + эвристики ──► нет кандидатов ──► SILENT
   │
   ├─[Стадия 1] DeepSeek Flash ─────► «не стоит внимания» ──► SILENT
   │
   ├─[Стадия 2] DeepSeek Pro ───────► структурированные сигналы
   │
   └─[Гейт публикации] severity + confidence (решает КОД) ──► SILENT | PUBLISH
```

### 7.1 Категории сигналов

| Категория | Определение | Механический якорь |
|---|---|---|
| `abandoned_approach` | Агент реализовал подход, затем отменил его из-за ошибок или неэффективности | Есть |
| `unverified_assumption` | Агент сделал вывод о поведении системы без проверки | Частично |
| `known_gap` | Агент зафиксировал в рассуждениях, что не покрыл сценарий | Нет |
| `test_modified_to_pass` | Правка теста, снижающая строгость, ради зелёного CI | Есть |
| `external_dependency` | Добавлена новая библиотека или пакет | Есть |
| `unverified_fix` | Код изменён и после этого ни разу не запущен: ни теста, ни сборки, ни линтера | Есть |
| `error_suppressed` | Ошибку или предупреждение заглушили вместо починки: комментарий-подавитель, пустой `catch`, проверка с отброшенным результатом | Есть |
| `destructive_command` | Команда, способная уничтожить то, чего диф не покажет: незакоммиченный файл, чужой коммит, таблица | Есть |
| `user_correction_ignored` | Разработчик поправил агента, финальное состояние правку не отражает | Нет |

### 7.2 Стадия 0 — длина и эвристики

Чисто детерминированная, без LLM. Парсит JSONL и строит список кандидатов.

**Гейт по объёму.** Сессия короче 20 записей `assistant` или без единого `tool_use` из множества `{Edit, Write, MultiEdit, NotebookEdit}` — кандидатом не считается. Все сессии PR отсеяны — `SILENT`, стадии 1 и 2 не запускаются.

**Детекторы:**

`abandoned_approach`
- Файл получил `Edit`/`Write`, затем в той же сессии вернулся к содержимому, эквивалентному состоянию до правки (сравнение по нормализованному хешу восстановленного содержимого).
- Либо `Bash` с `git checkout -- <file>`, `git restore`, `git reset --hard`, `git stash` после правок этого файла.
- Либо ветвление дерева `parentUuid`: путь, содержащий правки, не ведёт к последней записи сессии.

`test_modified_to_pass`
- Правка файла, матчащего `**/*{test,spec}*.{ts,tsx,js,py,rs,go,java}` или `**/tests/**`, `**/__tests__/**`.
- И в `old_string` → `new_string` выполняется хотя бы одно: уменьшилось число строк с `assert`/`expect`/`should`; появилось `skip`, `xfail`, `todo`, `.only`, `t.Skip`, `#[ignore]`, `@Disabled`, `pytest.mark.skip`; удалён блок `it(`/`test(`/`def test_`/`#[test]`.
- Вес сигнала повышается, если правке предшествует `Bash` c непулевым кодом возврата или выводом, содержащим `FAILED`, `failed`, `panicked`, `AssertionError`, в пределах 10 записей до неё.

`external_dependency`
- Правка `package.json`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`, `go.mod`, `Gemfile`, `composer.json`, `pom.xml`, `build.gradle`.
- Либо `Bash` с `npm install`, `pnpm add`, `yarn add`, `cargo add`, `pip install`, `poetry add`, `go get`, `uv add`.
- Извлекается имя пакета для отчёта.

`unverified_assumption` (слабый детектор, полноценно закрывает стадия 2)
- Файл или модуль правится/импортируется, но ни разу не читался (`Read`) и не искался (`Grep`, `Glob`) в этой сессии.

`known_gap`
- Механического якоря нет. Стадия 0 только помечает наличие блоков `thinking` — без них категория недостижима.

Выход стадии: `Candidate[]` — категория, `uuid` записи-якоря, `file_path`, временное окно, краткое описание факта.

### 7.3 Стадия 1 — DeepSeek Flash, триаж

Вход: сжатое представление сессии — список кандидатов от стадии 0, плюс все блоки `thinking`, плюс метаданные вызовов инструментов (имя, файл, размер), **без тел `tool_result`**.

Задача одна: ответить, оправдан ли дорогой разбор.

Выход строго структурированный:

```json
{
  "worth_deep_analysis": true,
  "reason": "two test files weakened right after failing test run",
  "likely_categories": ["test_modified_to_pass", "abandoned_approach"]
}
```

`worth_deep_analysis: false` — `SILENT`, стадия 2 не запускается.

Промпт задаёт консервативную планку: сомневаешься — отвечай `false`. Стоимость ложного «нет» (пропущенный сигнал) для продукта ниже, чем стоимость ложного «да» (спам в PR).

### 7.4 Стадия 2 — DeepSeek Pro, глубокий разбор

Вход:
- Полные транскрипты всех сессий PR (после клиентской редакции). Контекстное окно 1M токенов позволяет обойтись без map-reduce.
- Дифф PR (`GET /repos/{owner}/{repo}/pulls/{n}`, `Accept: application/vnd.github.v3.diff`). Дифф обязателен: без него нельзя понять, дожила ли правка из сессии до PR.
- Кандидаты стадии 0 как подсказки, а не как готовые выводы.

Требования к промпту:
1. Ответ — только JSON по схеме §7.5, никакого свободного текста.
2. **Никаких дословных цитат** из промптов разработчика и из `thinking` агента. Только пересказ своими словами. Это требование продукта (§11), а не стилистическое.
3. Каждый сигнал обязан ссылаться на файл, и по возможности на строку диффа.
4. Сигнал, чья правка не дожила до финального диффа, либо отбрасывается, либо получает пониженный severity — зависит от категории. Для `abandoned_approach` отсутствие в диффе как раз нормально: это и есть отброшенный подход.
5. Пустой массив сигналов — допустимый и ожидаемый ответ.

Модели: `deepseek-v4-flash` и `deepseek-v4-pro`.

> Точные идентификаторы моделей, лимиты контекста и цены сверить с актуальной документацией провайдера на старте разработки. В коде идентификаторы задаются переменными окружения `ISY_MODEL_TRIAGE` и `ISY_MODEL_DEEP`, не хардкодятся.

Вызовы провайдера идут через один интерфейс:

```ts
interface LlmProvider {
  complete(req: {
    model: string;
    system: string;
    user: string;
    responseSchema: JSONSchema;
    maxTokens: number;
  }): Promise<{ json: unknown; tokensIn: number; tokensOut: number; costUsd: number }>;
}
```

Одна реализация — DeepSeek. Абстракция нужна не ради мультипровайдерности, а чтобы смена провайдера по требованию заказчика (§11) не переписывала пайплайн.

### 7.5 Схема сигнала

```json
{
  "category": "test_modified_to_pass",
  "severity": "high",
  "confidence": 0.86,
  "title": "Assertion removed from payment rounding test",
  "body": "The agent could not make the rounding logic pass and removed the assertion on the cents remainder instead of fixing the calculation.",
  "files": ["tests/payments/test_rounding.py"],
  "diffLine": 42,
  "anchor": {
    "sessionId": "9494112f-...",
    "uuid": "...",
    "kind": "tool_use"
  },
  "survivedToDiff": true
}
```

`severity`: `low` | `medium` | `high`.
`confidence`: 0.0–1.0, выставляет модель.
`anchor`: `null` допустим только для `known_gap`.

### 7.6 Гейт публикации

Решение принимает **код**, не модель. Значения по умолчанию:

```
publish, если существует хотя бы один сигнал, где:
  confidence >= 0.7  И
  (severity == "high"  ИЛИ  (severity == "medium" И anchor != null))

в отчёт попадают все сигналы, где confidence >= 0.5
отсортированы по (severity DESC, confidence DESC), максимум 8
```

Пороги настраиваются в `.isy.yml`. Дефолты подобраны в сторону молчания: одиночный `low`-сигнал без якоря комментарий не порождает.

---

## 8. Формат отчёта в PR

Пустые секции не отображаются. Категорий без сигналов в комментарии нет вообще.

```markdown
### 🔍 ISY — agent session notes

**Test weakened to pass** · `tests/payments/test_rounding.py`
The agent could not make the rounding logic pass and removed the assertion
on the cents remainder instead of fixing the calculation.

**Abandoned approach** · `src/payments/processor.ts`
An in-memory queue was implemented first, then reverted after deadlocks
under concurrent writes. The final version uses the database advisory lock.

**New dependency** · `decimal.js`
Added mid-session to handle rounding; not present before this PR.

---
2 sessions analysed · [full report](https://isy.dev/r/clxyz123)
<!-- isy:report:v1 -->
```

Правила:
- Заголовок секции — человекочитаемое имя категории, не машинный ключ.
- Тело — 1–3 предложения. Длиннее — ревьюер не прочитает.
- Ни одной дословной цитаты из сессии.
- Язык — English.

Когда сигналы пропали после обновления PR:

```markdown
### 🔍 ISY — agent session notes

No signals in the latest revision. Previous findings were resolved or removed.

---
<!-- isy:report:v1 -->
```

---

## 9. Страница отчёта

`GET /r/:analysisId` — серверный рендер, без SPA.

Содержимое: список сигналов целиком (включая отсечённые по порогу отображения), ссылки на файлы в GitHub, таймлайн сессий, служебные данные прогона (стадии каскада, токены, стоимость, длительность).

**Доступ в MVP — по неугадываемой ссылке** (`cuid`, без перебора). Проверки прав на репозиторий нет.

> `ponytail: доступ по неугадываемой ссылке; заменить на проверку прав через GitHub API перед первым внешним пилотом`

Это осознанный компромисс ради срока и он же — риск §11.3.

---

## 10. Конфигурация репозитория

Файл `.isy.yml` в корне ветки PR, читается через GitHub Contents API. Отсутствует — берутся дефолты.

```yaml
# все поля опциональны
disabled: false            # полностью выключить ISY на репозитории

categories:                # какие категории учитывать
  - abandoned_approach
  - unverified_assumption
  - known_gap
  - test_modified_to_pass
  - external_dependency
  - unverified_fix
  - error_suppressed
  - destructive_command
  - user_correction_ignored

thresholds:
  publish_confidence: 0.7
  display_confidence: 0.5
  max_signals: 8

ignore_paths:              # сигналы по этим путям отбрасываются
  - "vendor/**"
  - "**/*.generated.*"
```

Битый YAML — логируем и работаем на дефолтах, PR не блокируем.

---

## 11. Приватность и безопасность

### 11.1 Что уходит с машины разработчика

Транскрипт содержит: исходный код проекта, вывод команд, промпты разработчика, рассуждения агента, потенциально — содержимое `.env` и токены из stdout. Это самые чувствительные данные, какие бывают в разработке.

Меры MVP:
- Редакция секретов по паттернам **на клиенте, до отправки** (§4.4).
- TLS на транспорте, токен только в заголовке `Authorization`, никогда в URL.
- Токены хранятся на сервере в виде хеша, отзыв через `isy logout`.
- `disabled: true` в `.isy.yml` — полное отключение на репозитории.
- В публичный комментарий не попадают дословные цитаты промптов и `thinking` (§7.4).

### 11.2 Передача данных в DeepSeek

**Явный риск.** ISY отправляет проприетарный код заказчика и содержимое сессий в API стороннего провайдера, находящегося вне юрисдикции пользователя. Для пилота на собственных репозиториях это приемлемо. Перед любой продажей наружу требуется:

- явное согласие заказчика на конкретного суб-обработчика данных;
- проверка условий провайдера на предмет использования данных для обучения;
- готовность заменить провайдера — ради этого весь код ходит через `LlmProvider` (§7.4).

Пункт обязан быть в документации и на странице онбординга открытым текстом, не мелким шрифтом.

### 11.3 Открытые риски приватности в MVP

| Риск | Статус |
|---|---|
| Бессрочное хранение сырых транскриптов | Принято на время MVP осознанно — нужно для калибровки. Перед внешним пилотом ввести конечный ретеншен и удаление по запросу |
| Страница отчёта без проверки прав | Принято ради срока. Ссылка неугадываемая, но утечка ссылки = утечка отчёта |
| Регулярки редакции не ловят все секреты | Смягчается флагом `disabled` и тестами на паттерны. Полное решение — фильтрация тел `tool_result` (§12) |

---

## 12. Отложенная задача — объём данных

Открытый вопрос: **сколько данных из транскрипта реально нужно для качества анализа.** Полные сессии — от сотен КБ до десятков МБ, основной вес дают тела `tool_result` (содержимое прочитанных файлов, вывод команд).

Порядок работы, **после** рабочего сквозного сценария, не раньше:

1. Набрать корпус реальных сессий с известными сигналами (§13).
2. Зафиксировать baseline: анализ на полных транскриптах, результат сохранён.
3. Прогнать варианты усечения, сравнивая с baseline:
   - без тел `tool_result`, только метаданные;
   - `tool_result` усечены до N КБ;
   - `Read`-результаты выброшены, `Bash`-вывод сохранён;
   - только записи в окрестности кандидатов стадии 0.
4. Метрика — совпадение множества сигналов с baseline и стоимость прогона.
5. Выбрать усечение, дающее приемлемую потерю сигналов при существенной экономии.

До завершения этой работы пайплайн работает на полных транскриптах. Оптимизировать раньше, чем есть baseline, — значит оптимизировать вслепую.

---

## 13. Калибровка

**Корпус — два источника:**

1. **Свои реальные сессии** из `~/.claude/projects/` (доступно сразу: 6 проектов, около 25 МБ). Назначение — замер ложных срабатываний. Большинство этих сессий обычные, ISY обязан на них молчать.
2. **Наведённые сессии** — по одной-две на каждую категорию, воспроизводятся намеренно (заставить агента ослабить тест, откатить подход, добавить зависимость). Назначение — проверка, что категория вообще ловится.

**Инструмент — офлайн CLI, не веб:**

```bash
npx isy analyze ./fixtures/session-*.jsonl --stage all --json
```

Гоняет тот же пайплайн по локальным файлам, печатает сигналы и стоимость. Позволяет менять промпты и пороги без деплоя и без GitHub.

Результаты складываются в `fixtures/expected/*.json` для ручного сравнения между прогонами. Формальный precision/recall харнесс в MVP не делаем.

---

## 14. Краевые случаи

| Случай | Поведение |
|---|---|
| Несколько сессий на один PR | Все анализируются вместе одним запросом к стадии 2. Дубликаты сигналов схлопываются по `(category, file, близкий title)` |
| Обновление PR (`synchronize`) | Полный пересчёт, обновление sticky-комментария |
| Force-push | SHA не находятся — фолбэк на ветку (§6.3) |
| Ни одной сессии | Полное молчание, `outcome = silent` |
| Одна сессия на несколько PR | **Не поддерживается.** Сигналы уйдут в первый совпавший PR. Известное ограничение MVP |
| Несколько разработчиков на PR | Доступ на уровне репозитория: берутся сессии любого привязанного аккаунта, чей SHA попал в PR |
| Сессия без правок файлов | Отсекается гейтом стадии 0 |
| Транскрипт больше 50 МБ | Отклоняется на приёме, `413` |
| Сессия с субагентами (`isSidechain`) | Записи субагентов включаются в анализ, помечаются в отчёте |
| PR в состоянии draft | Пропускается до `ready_for_review` |
| Ошибка LLM-провайдера | Ретрай задачи, при трёх неудачах — `outcome = error`, комментарий не публикуется. **Молчим, а не пишем об ошибке в PR** |

---

## 15. План работ

Два человека. Ориентир — 8 рабочих дней, дни 9–10 в резерве.

| День | Разработчик A (клиент и интеграции) | Разработчик B (бэкенд и анализ) |
|---|---|---|
| 1 | Каркас CLI, парсер JSONL, `isy status` | Каркас Fastify, Prisma-схема, миграции, деплой-заготовка на PaaS |
| 2 | Редакция секретов + тесты на все паттерны | GitHub OAuth, выдача и проверка токенов, `POST /sessions` |
| 3 | Сбор git-метаданных, хук `SessionEnd`, очередь ретраев, `isy init` | GitHub App, webhook с проверкой подписи, очередь на Postgres |
| 4 | Детекторы стадии 0: `abandoned_approach`, `test_modified_to_pass` | Сопоставление сессий с PR по SHA + фолбэк на ветку |
| 5 | Детекторы стадии 0: `external_dependency`, `unverified_assumption`; CLI `isy analyze` | `LlmProvider`, стадия 1 (Flash), схема ответа и валидация |
| 6 | Наведённые сессии на каждую категорию, прогон корпуса | Стадия 2 (Pro), получение диффа PR, гейт публикации |
| 7 | Калибровка промптов и порогов по корпусу | Рендер комментария, sticky-логика, `PrComment` |
| 8 | Страница отчёта `/r/:id` | Сквозной прогон на реальном репозитории, `.isy.yml`, багфиксы |
| 9–10 | Резерв: приёмка, README, устранение найденного | |

**Точка отсечения при отставании** — в этом порядке:
1. Страница отчёта. Комментарий в PR самодостаточен, ссылка «full report» просто убирается.
2. `.isy.yml`. Работаем на дефолтах, зашитых в код.
3. Детектор `unverified_assumption` в стадии 0. Категорию целиком отдаём стадии 2.
4. Фолбэк на ветку при force-push. Остаётся только матч по SHA.

Ниже этого резать нельзя: без хука, сопоставления с PR, каскада и sticky-комментария продукта нет.

---

## 16. Стек

| Слой | Выбор |
|---|---|
| Клиент | TypeScript, Node 20+, публикация в npm |
| Бэкенд | TypeScript, Node 20+, Fastify, Prisma |
| БД | PostgreSQL (managed на PaaS) |
| Очередь | Postgres `Job` + `FOR UPDATE SKIP LOCKED` |
| Хранилище сырья | S3-совместимое объектное хранилище |
| LLM | DeepSeek V4 Flash / Pro через `LlmProvider` |
| GitHub | Octokit (`@octokit/app`, `@octokit/rest`) |
| Хостинг | Railway / Fly / Render |
| Тесты | `node:test`, без фреймворков |

Переменные окружения:

```
DATABASE_URL
GITHUB_APP_ID
GITHUB_APP_PRIVATE_KEY
GITHUB_WEBHOOK_SECRET
GITHUB_OAUTH_CLIENT_ID
GITHUB_OAUTH_CLIENT_SECRET
DEEPSEEK_API_KEY
ISY_MODEL_TRIAGE=deepseek-v4-flash
ISY_MODEL_DEEP=deepseek-v4-pro
S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY
PUBLIC_BASE_URL
```

---

## 17. Вне скоупа MVP

Cursor, Codex и другие агенты. GitLab и Bitbucket. Inline-комментарии на строки диффа. Дашборд и аналитика по команде. Биллинг и тарифы. Организации, роли, мультитенантность. Формальный precision/recall харнесс. Оптимизация объёма данных (§12 — сразу после MVP). Проверка прав доступа к странице отчёта. Одна сессия на несколько PR. Self-hosted развёртывание.
