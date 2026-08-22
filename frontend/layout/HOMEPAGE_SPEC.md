# ISY — Homepage (Triage)

**Route:** `/`
**Заголовок:** `Triage`
**Зависимости:** `globals.css` v2, `DESIGN_SYSTEM.md`, `DESIGN_SYSTEM_PATCH.md`

Новых токенов не вводится. Всё, что не покрывалось системой, вынесено в патч v2 и уже принято.

---

## 0. Задача экрана

Разработчик открывает `/`, чтобы за 3 секунды понять: **есть ли PR, куда надо лезть руками**. Всё остальное — вторично.

Отсюда приоритеты внимания:

1. Score активного PR — крупнее всего на экране
2. Бейджи инсайтов на карточке — крючок, ради которого проваливаются внутрь
3. Всё прочее — тускло и мелко

Архив, хитмап и статус существуют, но не имеют права перетягивать взгляд.

---

## 1. Лейаут

```
┌────┬─────────────────────────────────────────┬────────────────────┐
│    │  Triage                    [ Repo ⌄ ]   │  HOT SPOTS         │
│ ▣  │                                         │  ...               │
│    │  ACTIVE · 3                             │                    │
│ ⎘  │  ┌───────────────────────────────────┐  │  ────────────────  │
│    │  │  WidePRCard                       │  │                    │
│    │  └───────────────────────────────────┘  │  SYSTEM            │
│    │  ┌───────────────────────────────────┐  │  ...               │
│    │  │  WidePRCard                       │  │                    │
│    │  └───────────────────────────────────┘  │                    │
│    │                                         │                    │
│    │  HISTORY · 45 closed                    │                    │
│    │  ─────────────────────────────────────  │                    │
│    │  logbook × 5                            │                    │
│    │  [ Load more ]                          │                    │
│ ●  │                                         │                    │
└────┴─────────────────────────────────────────┴────────────────────┘
 48px          flex-1, max-width 1040px          clamp(360,28vw,460)
```

| Свойство | Значение |
|---|---|
| Ширина документа | `width: 100%` |
| `min-width` | `--layout-min` (1280px) |
| Rail | `--layout-rail-global` (48px), fixed, см. патч §2 |
| Aside | `--layout-aside`, левый бордер 1px `border-default`, фон `canvas`, sticky |
| Скролл | скроллится вся страница; aside `position: sticky; top: 0` |
| Padding центральной зоны | `24px 32px` |
| Padding aside | `24px 20px` |

> `100vw` из исходного макета заменён на `100%`: `100vw` включает ширину скроллбара и даёт горизонтальный скролл на всех страницах со скроллом.

Фиксированный `clamp` вместо `30%`: при 1920px тридцать процентов дали бы 560px под список из пяти имён файлов, при 1280px — 370px. `clamp(360px, 28vw, 460px)` держит колонку в рабочем диапазоне.

---

## 2. Компоненты

### A. PageHeader

```tsx
interface PageHeaderProps {
  repos: Repo[];
  activeRepo: string | null;   // null = все
  onSelectRepo: (id: string | null) => void;
}
```

```
Triage                                            [ All repositories ⌄ ]
```

| Элемент | Стиль |
|---|---|
| Заголовок | `text-display` sans `fg-strong` |
| Селектор | shadcn `Select`, высота 28px, `--radius-sm`, рамка 1px `border-subtle`, `text-body` `fg-muted` |
| Селектор hover | рамка `border-default`, текст `fg` |
| Отступ снизу | 24px |

Первый пункт списка — `All repositories`. Дальше репозитории с числом активных PR справа (`text-meta` mono `fg-muted`).

При одном репозитории в аккаунте селектор скрывается полностью.

---

### B. SectionLabel

Переиспользуемый заголовок зоны.

```
ACTIVE · 3
```

`.eyebrow` `fg-muted` · разделитель `·` в `fg-faint` · число в `fg-muted` mono. Отступ снизу 12px. Под `HISTORY` дополнительно горизонтальный `Separator` 1px `border-subtle`.

---

### C. WidePRCard

Главный компонент экрана.

```tsx
interface WidePRCardProps {
  score: number | null;          // null = ещё не проанализирован
  status: "ready" | "pending" | "reanalyzing";
  agent: AgentKind;
  repo: string;
  number: number;
  branch: string;
  title: string;
  updatedAt: string;             // ISO
  counts: Partial<Record<Severity, number>>;
  href: string;
}

type AgentKind = "claude-code" | "codex-cli" | "kimi-cli" | "gemini-cli" | "unknown";
```

#### Состояние `ready`

```
┌╥────────────────────────────────────────────────────────────────────┐
│║                                                                    │
│║  8      ⬡ claude-code   cascade-rpc  #142   auth-refactoring   2h  │
│║ /10                                                                │
│║ CRITICAL   Add token-bucket rate limiter to the proxy layer        │
│║                                                                    │
│║ ────────────────────────────────────────────────────────────────── │
│║  ⬢ 1 CRITICAL   ◈ 2 ASSUMPTIONS              Review insights  →    │
└╨────────────────────────────────────────────────────────────────────┘
```

| Слой | Значение |
|---|---|
| Фон | `panel` |
| Рамка | 1px `border-default`, `--radius-md` |
| Левый акцент | 2px `--color-{threshold}-line` на всю высоту |
| Padding | `16px 20px` |
| Gap между карточками | 12px |
| Тень | нет |

**Score-блок** (слева, фиксированная колонка 64px):
- Число: `text-display` (20px) mono, цвет порога, `tabular-nums`
- `/10`: `text-meta` mono `fg-faint`, под числом
- Лейбл порога: `.eyebrow`, цвет порога, ниже

**Мета-строка** (справа от score):
- Иконка агента 14px `fg-muted` + имя агента `text-meta` mono `fg-muted`
- `repo` `text-body` `fg` · `#142` `text-body` `fg-muted`
- Ветка: `text-meta` mono `fg-muted`, в блоке `raised` с `--radius-sm`, padding `1px 6px`
- Возраст: `text-meta` `fg-muted`, прижат вправо. Формат `2h`, `3d`, `2w`. Tooltip с абсолютной датой.

**Заголовок PR**: `text-body` sans `fg-strong`, `clamp-1`, отступ сверху 8px.

**Футер** (отделён `Separator` 1px `border-subtle`, отступ 12px):
- Слева — бейджи инсайтов, gap 12px
- Справа — CTA

#### InsightBadge (вложенный)

```
⬢ 1 CRITICAL
```

| Свойство | Значение |
|---|---|
| Иконка | 12px, `--color-{sev}` |
| Число | `text-meta` mono, `--color-{sev}` |
| Лейбл | `.eyebrow`, `--color-{sev}` при 80% |
| Фон / рамка | нет — бейдж без контейнера |

Показываются **только ненулевые**. Порядок фиксированный: `critical` → `friction` → `assumption`. Если инсайтов нет вовсе — вместо бейджей строка `No hidden decisions` в `text-meta` `fg-muted`.

Формы множественного числа: `1 CRITICAL` / `2 CRITICALS`, `1 FRICTION` / `3 FRICTIONS`, `1 ASSUMPTION` / `2 ASSUMPTIONS`.

#### CTA

`Review insights →`, `text-body` sans, `fg-muted` → `fg-strong` при hover карточки. Без рамки и фона: карточка кликабельна целиком, CTA — визуальный якорь, а не единственная мишень.

#### Состояния карточки

| | Изменение |
|---|---|
| hover | рамка → `border-strong`, фон +`hover`, CTA → `fg-strong`, стрелка `translateX(2px)` `--duration-fast` |
| focus-visible | стандартный outline на всей карточке |
| active | фон `--color-active` |

Разметка: `<a>` на всю карточку. Вложенных интерактивных элементов нет.

#### Состояние `pending`

Сессия ещё не проанализирована.

```
┌╥────────────────────────────────────────────────────────────────────┐
│║  ──     ⬡ claude-code   cascade-rpc  #147   fix/ws-backoff    now  │
│║ /10                                                                │
│║ ● Analyzing session                                                │
│║ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬▬                                          │
│║ ▬▬▬▬▬▬▬▬▬▬▬▬▬▬                                                     │
└╨────────────────────────────────────────────────────────────────────┘
```

| Свойство | Значение |
|---|---|
| Левый акцент | 2px `border-subtle` (не цветной — порога ещё нет) |
| Рамка | 1px `border-subtle` (тусклее обычной) |
| Score | `──` в `fg-faint` |
| Точка | 6px `fg-muted`, `animate-pulse-slow` |
| Лейбл | `Analyzing session`, `text-body` `fg-muted` |
| Плейсхолдеры | `.skeleton-line`, ширины `w-3/4` и `w-1/2`, gap 8px |
| Интерактивность | не кликабельна, `cursor: default`, без hover |

Заголовок PR, ветка и мета показываются нормально — они известны из GitHub и не зависят от анализа. Скрывается только то, что производит ISY.

#### Состояние `reanalyzing`

Пришёл новый коммит, анализ запущен заново, но прошлый результат есть.

Всё как в `pending`, кроме:
- Score показывается прошлый, `opacity: .4`, tooltip `Result from the previous commit`
- Лейбл: `Re-analyzing · new commit`
- Карточка **остаётся кликабельной**, но CTA меняется на `Review previous run →` в `fg-faint`

Логика: старый отчёт лучше, чем ничего, но пользователь должен видеть, что он устарел.

---

### D. LogbookRow (Zone 2)

Плотная матрица закрытых PR. Выглядит как `git log --oneline`.

```tsx
interface LogbookRowProps {
  date: string;
  repo: string;
  number: number;
  title: string;
  score: number;
  durationSec: number;
  insightCount: number;
  href: string;
}
```

```
2026-08-19  cascade-rpc      #138  Fix WS reconnect backoff       3   4m12s   3
2026-08-18  cascade-rpc      #136  Add Prometheus exporter        7   11m03s  8
2026-08-18  isy-web          #22   Migrate to Tailwind v4         2   2m47s   1
```

| Колонка | Ширина | Стиль |
|---|---|---|
| Date | 92px | `text-code` mono `fg-faint` |
| Repo | 120px | `text-code` mono `fg-muted`, `clamp-1` |
| # | 56px | `text-code` mono `fg-faint` |
| Title | flex-1 | `text-code` mono `fg-muted`, `clamp-1` |
| Score | 32px | `text-code` mono, цвет порога, right-align, `tabular-nums` |
| Time | 64px | `text-code` mono `fg-faint`, right-align |
| Insights | 32px | `text-code` mono `fg-faint`, right-align |

| Свойство | Значение |
|---|---|
| Высота строки | 26px |
| Padding | `0 8px` |
| Gap колонок | 16px |
| Разделители | нет — плотность даёт сама сетка |
| hover | фон `--color-hover`, весь текст поднимается на ступень (`fg-faint`→`fg-muted`, `fg-muted`→`fg`) |

Визуальный шум снижен относительно Zone 1 намеренно: моно 12px вместо sans 13px, `fg-muted/faint` вместо `fg/fg-strong`, нет рамок и фонов. Архив должен читаться как фон, пока в него не всматриваются.

Шапка колонок отсутствует — колонки самоочевидны, а шапка добавила бы строку шума.

#### Показ и подгрузка

- По умолчанию — последние **5** строк
- Ниже кнопка `Load more`: высота 28px, полная ширина, `--radius-sm`, рамка 1px `border-subtle`, `text-body` `fg-muted`. Hover → рамка `border-default`, текст `fg`
- Клик подгружает следующие 20. Когда всё загружено — кнопка исчезает, вместо неё `text-meta` `fg-faint`: `45 of 45`
- Поиска и фильтров в MVP нет

Якорь `#history` — на этот блок ведёт иконка History из глобальной рельсы.

---

### E. HotSpots (Aside, блок 1)

Файлы, на которых агенты чаще всего спотыкаются.

```tsx
interface HotSpotsProps {
  window: "week";                      // фиксировано в MVP
  items: {
    path: string;
    failures: number;
    dominant: Severity;                // определяет цвет
  }[];                                 // максимум 6
}
```

```
HOT SPOTS                                    7d

▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░
routes/auth.py                                5
▓▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░░░░░░░
src/proxy/pool.rs                             3
▓▓▓▓▓░░░░░░░░░░░░░░░░░░░░░░
lib/quota.ts                                  2
```

| Элемент | Значение |
|---|---|
| Заголовок | `.eyebrow` `fg-muted`, справа `7d` в `text-meta` `fg-faint` |
| Строка | высота 32px, padding `0 8px`, `--radius-sm` |
| Фон-бар | абсолютный слой позади текста, ширина `failures / max * 100%`, фон `--color-{dominant}-bg`, слева направо |
| Путь | `text-code` mono `fg`, `clamp-1`, обрезка **слева** (`direction: rtl` + `text-align: left`) — важен файл, а не директория |
| Счётчик | `text-code` mono, `--color-{dominant}`, right-align, `tabular-nums` |
| hover | фон-бар +4% непрозрачности, путь → `fg-strong`, tooltip с полным путём и разбивкой по severity |
| Клик | нет — блок аналитический, не навигационный |

Максимум 6 строк. Ниже — `text-meta` `fg-faint`: `Based on 12 sessions this week.`

Пустое состояние: `Not enough data yet.` в `text-body` `fg-muted`, ниже `text-meta` `fg-faint`: `Hot spots appear after a few analyzed sessions.`

> Бар — это и есть «heatmap» из исходной идеи. Плашки-градиенты и цветовые матрицы в системе невозможны: заливок ярче 8% не существует.

---

### F. SystemStatus (Aside, блок 2)

```tsx
interface SystemStatusProps {
  webhook: "live" | "degraded" | "down";
  lastSyncAt: string;
  connectedRepos: number;
  agentsSeen: AgentKind[];
}
```

```
SYSTEM

● GitHub webhook            live
  Last sync                 2m ago
  Repositories              3
  Agents seen               claude-code, codex-cli
```

| Элемент | Значение |
|---|---|
| Заголовок | `.eyebrow` `fg-muted`, отступ сверху 24px, выше — `Separator` |
| Точка | 6px. `live` → `--color-ok`, `degraded` → `--color-friction` + `animate-pulse-slow`, `down` → `--color-critical` |
| Ключ | `text-meta` `fg-muted` |
| Значение | `text-meta` mono `fg`, right-align |
| Высота строки | 24px |

При `down` — под блоком строка `text-meta` `--color-critical`: `Reports may be missing. Check the GitHub App installation.` со ссылкой на настройки.

Это то место, где живёт второй разрешённый зелёный. Он маленький, 6px, и это правильно: система работает — не событие.

---

## 3. Пустые состояния

### Нет активных PR

Вместо карточек, в блоке с рамкой 1px `border-subtle`, `--radius-md`, padding 32px, по центру:

```
                    No open pull requests

    ISY posts a report when an agent opens or updates a PR.
```

Первая строка `text-body` `fg`, вторая `text-meta` `fg-muted`. Без иконки и иллюстрации.

Zone 2 и aside при этом рендерятся нормально — если архив не пуст, в нём и есть весь смысл экрана в этот момент.

### Совсем пусто (первый запуск)

Zone 1 — как выше, но вторая строка: `Connect a repository to get started.` со ссылкой. Zone 2 скрывается целиком. HotSpots — своё пустое состояние.

---

## 4. Копирайт

Sentence case везде, кроме `.eyebrow` (uppercase). Никаких восклицательных знаков и извинений.

| Место | Строка |
|---|---|
| Заголовок | `Triage` |
| Секции | `ACTIVE · {n}` · `HISTORY · {n} closed` |
| CTA карточки | `Review insights →` |
| CTA устаревшей карточки | `Review previous run →` |
| Нет инсайтов на карточке | `No hidden decisions` |
| Анализ идёт | `Analyzing session` |
| Переанализ | `Re-analyzing · new commit` |
| Кнопка архива | `Load more` |
| Конец архива | `{n} of {n}` |
| Селектор репо | `All repositories` |
| Пусто, Zone 1 | `No open pull requests` / `ISY posts a report when an agent opens or updates a PR.` |
| Пусто, HotSpots | `Not enough data yet.` / `Hot spots appear after a few analyzed sessions.` |
| Webhook down | `Reports may be missing. Check the GitHub App installation.` |

---

## 5. Иконки агентов

Lucide не содержит логотипов вендоров. Решение: **моноширинный текстовый маркер** вместо аватара.

```
⬡ claude-code
```

Иконка — `Hexagon` 14px `fg-muted` для всех агентов, имя — `text-meta` mono `fg-muted`. Различает агентов текст, не форма.

Причина: рисовать или тащить SVG-логотипы Anthropic / OpenAI / Moonshot — это лицензионный вопрос и визуальный шум цветных глифов в монохромном интерфейсе. Текстовый идентификатор читается точнее и масштабируется на любой новый CLI без работы дизайнера.

`unknown` рендерится как `⬡ unknown agent` в `fg-faint`.

---

## 6. Motion

| Элемент | Анимация |
|---|---|
| Стрелка CTA | `translateX(2px)`, `--duration-fast`, на hover карточки |
| Точка pending / degraded | `animate-pulse-slow` |
| Раскрытие архива | новые строки появляются без анимации — при 20 строках stagger читается как лаг |
| Cmd+K popover | opacity + `translateY(-4px)`, `--duration-fast` |
| Коллапс/раскрытие чего-либо | `--duration-base` |

Всё остальное — без анимации. Появления карточек при загрузке страницы нет.

---

## 7. Что вынесено за MVP

- Поиск и фильтры по архиву
- Realtime-обновление статуса (сейчас — при перезагрузке / poll)
- Клик по строке HotSpots
- Настройки, биллинг, онбординг
- Отдельный роут `/history`
- Графики и тренды

---

## 8. Порядок сборки

1. `RailNav` + лейаут-каркас (влияет на обе страницы)
2. `WidePRCard`, состояние `ready` — главное на экране
3. `InsightBadge`, `ScoreBlock` — переиспользуются в Cmd+K и архиве
4. `PageHeader` + селектор репо
5. `LogbookRow` + `Load more`
6. `HotSpots`, `SystemStatus`
7. Состояния `pending` / `reanalyzing`
8. Пустые состояния
9. `PRSwitcher` (Cmd+K) — последним, зависит от 3
