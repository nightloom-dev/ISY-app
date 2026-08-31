# ISY Components

Спека компонентов страницы отчёта. Props, геометрия, состояния — без кода реализации.
Все цвета/размеры — токены из `globals.css`. Хардкод запрещён.

---

## Общие типы

```ts
type Severity = "critical" | "friction" | "assumption";

type NodeKind =
  | "message"    // system, user, assistant
  | "thinking"   // thinking / reasoning
  | "read"       // read, glob, grep, webfetch, websearch
  | "write"      // edit, write
  | "exec"       // bash
  | "delegate"   // task, skill, openchamber
  | "meta";      // todowrite, question

type FeedItem =
  | { type: "node";    id: string; t: number; kind: NodeKind; label: string; hasTrace: boolean }
  | { type: "group";   id: string; kind: NodeKind; items: FeedNodeData[] }
  | { type: "insight"; id: string; t: number; severity: Severity; body: string; anchorId: string };
```

`t` — секунды от старта **своей** сессии: лента разбита на секции по сессиям (J), у каждой свой ноль.
`anchorId` — id сообщения в транскрипте, к которому инсайт скроллит drawer.

---

## A. FeedNode

Обычный шаг агента. Пользователь должен **проскальзывать его взглядом** — нода нужна только для хронологии.

```tsx
interface FeedNodeProps {
  t: number;
  kind: NodeKind;
  label: string;
  hasTrace: boolean;
  selected: boolean;
  onSelect?: () => void;
}
```

### Геометрия

```
│  56px  │ 24px │            1fr                        │
├────────┼──────┼───────────────────────────────────────┤
│ +04:12 │  ⌕   │ Reading src/auth/session.ts           │
└────────┴──────┴───────────────────────────────────────┘
   11px    icon   13px mono
  mono     12px   fg
 fg-muted  fg-faint
```

| Свойство | Значение |
|---|---|
| Высота | 28px (`py-1.5`) |
| Rail | вертикаль 1px `border-subtle` по центру колонки 24px, непрерывна |
| Иконка | 12px `fg-faint`, на подложке `canvas` шириной 16px — перекрывает rail |
| Time | `text-meta` mono, `fg-muted`, `tabular-nums`, right-align |
| Label | `text-code` mono, `fg`, `clamp-2` |

> **Отклонение от исходного макета:** вместо точки без заливки — иконка. Семь групп нод точками неразличимы, а точка не несёт информации при 100 элементах.

### Состояния

| | Фон | Иконка | Прочее |
|---|---|---|---|
| default | — | `fg-faint` | — |
| hover | `hover` | `fg-muted` | `cursor: pointer` только при `hasTrace` |
| selected | `selected` | `fg` | левая полоса 2px `fg-muted` на всю высоту строки |
| `hasTrace: false` | — | — | не кликабельна, hover только по фону |

Переход `--duration-fast`.

---

## B. FeedGroup

Схлопывание шумных серий. Триггер: **>= 4 подряд** ноды одной `kind` без инсайта между ними.

```tsx
interface FeedGroupProps {
  kind: NodeKind;
  items: FeedNodeData[];
  defaultOpen?: boolean; // false
}
```

### Collapsed

```
│ +04:12 │  ▸   │ 6 file reads                    12s   │
```

| Свойство | Значение |
|---|---|
| Высота | 28px |
| Chevron | `ChevronRight` 12px `fg-faint`, поворот 90° при раскрытии, `--duration-base` |
| Label | `text-code` mono, `fg-muted`. Формат: `{n} {kind-plural}` — `6 file reads`, `4 shell commands`, `5 file edits` |
| Duration | `text-meta` mono `fg-muted`, right-align в колонке контента |
| Time | таймстемп **первой** ноды группы |
| Фон | `raised` при hover |

### Expanded

Chevron вниз, ниже — `FeedNode` с `padding-left: 24px` относительно колонки контента. Rail внутри группы становится `fg-faint` (вложенность), снаружи остаётся `border-subtle`.

Копирайт лейблов: `file reads` / `shell commands` / `file edits` / `web lookups` / `subagent tasks`. Никаких `tool_calls` — имя по тому, что человек узнаёт, а не по тому, как устроена система.

---

## C. InsightCard

То, ради чего строится продукт. Живёт на таймлайне как обычная строка: время в левой колонке, severity-иконка на оси rail, карточка занимает колонку контента.

```tsx
interface InsightCardProps {
  t: number;
  severity: Severity;
  body: string;
  onOpenTrace: () => void;
  selected: boolean;
}
```

### Геометрия

Те же три колонки, что у `FeedNode`: `[56px время][24px rail][1fr контент]`.

```
+08:28  │  ┌──────────────────────────────────────────────┐
        ⚠  │ FRICTION                                     │
        │  │ Ten test-suite failures were labeled          │
        │  │ pre-existing without a clean-tree baseline …  │
        │  └──────────────────────────────────────────────┘
        │
```

| Слой | Значение |
|---|---|
| Время | левая колонка, `justify-end`, `text-meta` mono `fg-muted`; абсолютный штамп в `title` |
| Иконка | на оси rail, 14px в 16px-боксе с фоном `canvas`, цвет `--color-{sev}` |
| Rail | не прерывается: колонка растянута на всю высоту строки, включая внешние отступы карточки |
| Фон | `--color-{sev}-bg` (7–8%) |
| Рамка | 1px `--color-{sev}-border` (28–32%), `--radius-md` |
| Padding | `8px` |
| Отступ в фиде | `my-3` (12px сверху и снизу) |

> **Отклонение:** рамка 28–32% вместо заявленных 20%. На `#08080A` рамка в 20% практически невидима.

Левый край рамки стоит на границе rail и колонки контента, внутренний padding 8px — текст карточки попадает ровно под лейблы нод выше. Отступ сверху у времени и иконки — 20px (`my-3` карточки + её padding), чтобы оба сели на line-box заголовка, а не в центр карточки.

> **Отклонение от первой версии:** левая акцентная полоса 2px убрана. Severity-цвет несут иконка на оси и рамка; полоса дублировала их и ломала выравнивание левого края.

### Header

- Лейбл: `.eyebrow` (11px, uppercase, 600, tracking +0.06em), цвет `--color-{sev}`
- Между header и body: 8px
- Ни иконки, ни времени внутри карточки — они на оси и в левой колонке

### Body

`text-body` (13px), **sans**, `fg-strong`, `clamp-4`.

> **Отклонение:** тело инсайта — sans, не mono, и `fg-strong`, не `#FFF`. Правило «вся логика ИИ моноширинным» уточнено: **mono = сырьё из транскрипта** (ноды, логи, дифф), **sans = наша интерпретация**. Инсайт пишет ISY, а не агент.

### CTA

Нет. Строка `View in console →` убрана — внутри карточки живут только заголовок и саммари. Клик по всей строке открывает `Drawer` со скроллом к `anchorId`; аффорданс — курсор и hover-состояния.

### Состояния

| | Изменение |
|---|---|
| hover | рамка → `--color-{sev}` при 45%, фон +2% |
| selected | рамка → `--color-{sev}` полной насыщенности (drawer открыт на этом инсайте) |
| focus-visible | стандартный outline |

---

## D. FrictionIndex

Один индекс на весь PR. Показывает, насколько прямым был путь агента к результату.

```tsx
interface FrictionIndexProps {
  score: number;      // 1..10, целое
  iterations: number;
  durationSec: number;
  tokens?: number;
}
```

### Шкала

| Score | Label | Цвет |
|---|---|---|
| 1–4 | `CLEAN` | `fg-muted` |
| 5–7 | `FRICTION` | `friction` |
| 8–10 | `CRITICAL` | `critical` |

Сегментов 5, залитых = `ceil(score / 2)`.

> **Отклонение:** `ceil`, не `floor`. При `floor` score=1 даёт полностью пустой бар — выглядит как ошибка загрузки, а не как «чисто». При `ceil` каждый валидный score показывает минимум один сегмент.

### Геометрия

```
FRICTION INDEX                              CRITICAL
▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓  ▓▓▓▓▓▓▓▓  ░░░░░░░░
8 / 10

Iterations 15   ·   Time 4m 12s   ·   Tokens 128k
```

| Элемент | Значение |
|---|---|
| Заголовок | `.eyebrow`, `fg-muted` |
| Лейбл справа | `.eyebrow`, цвет по порогу |
| Сегмент | высота 8px, `flex-1`, `--radius-sm`, gap 4px |
| Залитый | `--color-{threshold}` |
| Пустой | `--color-fg-faint` при 30% opacity |
| Score | `text-display` (20px) mono, `tabular-nums`. Число — цвет порога, ` / 10` — `fg-muted` |
| Stats | `text-meta` mono `fg-muted`, разделитель `·` в `fg-faint` |

Отступы: заголовок → бар 8px, бар → score 8px, score → stats 12px.

Появление бара при загрузке: сегменты заливаются слева направо, stagger 40ms, `--duration-fast` каждый. Единственная не-функциональная анимация в системе — оправдана тем, что это главный элемент экрана. Гасится при `prefers-reduced-motion`.

---

## E. SummaryPanel

Левая панель. Паспорт PR.

```tsx
interface SummaryPanelProps {
  pr: { title: string; repo: string; number: number; url: string };
  friction: FrictionIndexProps;
  counts: Record<Severity, number>;
  activeFilters: Set<Severity>;
  onToggleFilter: (s: Severity) => void;
  collapsed: boolean;
}
```

### Развёрнутая (280px)

```
┌──────────────────────────────────┐
│ nightloom-dev/cascade-rpc  #142 ↗│  ← 11px mono fg-muted
│ Add token-bucket rate limiter    │  ← 13px sans fg-strong, clamp-2
├──────────────────────────────────┤
│ FRICTION INDEX          CRITICAL │
│ ▓▓▓ ▓▓▓ ▓▓▓ ▓▓▓ ░░░              │
│ 8 / 10                           │
│ Iterations 15 · Time 4m 12s      │
├──────────────────────────────────┤
│ FILTERS                          │
│ ⬢ Critical                    2  │
│ △ Friction                    5  │
│ ◈ Assumption                  3  │
└──────────────────────────────────┘
```

| Свойство | Значение |
|---|---|
| Фон | `panel`, правый бордер 1px `border-default` |
| Padding | 16px |
| Разделители | `Separator` 1px `border-subtle`, отступы 16px |
| PR title | ссылка на GitHub, `ExternalLink` 11px справа, hover → `fg-strong` |

### Collapsed (rail, 56px)

Появляется при открытии drawer'а. Содержит только вертикальный стек из трёх severity-индикаторов: иконка 14px + счётчик 11px под ней. Тултип по hover раскрывает полное имя фильтра. Клик по индикатору работает как фильтр.

Переход ширины `--duration-base` `--ease-isy`. Внутренности fade-out за `--duration-fast` до начала схлопывания, чтобы текст не сжимался.

---

## F. FilterToggle

```tsx
interface FilterToggleProps {
  severity: Severity;
  count: number;
  active: boolean;
  onToggle: () => void;
}
```

| Свойство | Значение |
|---|---|
| Высота | 28px, `--radius-sm`, padding `0 10px`, full width |
| Layout | иконка 12px · лейбл `text-body` · spacer · счётчик `text-meta` mono `tabular-nums` |

### Состояния

| | Фон | Рамка | Иконка / лейбл | Счётчик |
|---|---|---|---|---|
| off | — | 1px `border-subtle` | `fg-faint` / `fg-muted` | `fg-muted` |
| off + hover | `hover` | `border-default` | `fg-muted` / `fg` | `fg` |
| on | `--color-{sev}-bg` | 1px `--color-{sev}-border` | `--color-{sev}` / `fg-strong` | `--color-{sev}` |
| `count === 0` | — | — | disabled: `opacity .4`, не кликабелен | — |

Все три активны по умолчанию. Фильтр скрывает `InsightCard` соответствующего severity; обычные ноды не затрагивает.

---

## G. Drawer

Доказательство инсайта. Инспектор, а не дизайн.

```tsx
interface DrawerProps {
  open: boolean;
  anchorId: string | null;
  messages: TranscriptMessage[];
  onClose: () => void;
}
```

| Свойство | Значение |
|---|---|
| Ширина | 520px, фиксированная |
| Фон | `drawer` (`#0B0B0D`) — темнее фида |
| Левый бордер | 1px `border-default` |
| Тень | `--shadow-float` — единственное разрешённое место в системе |
| z-index | `--z-drawer` |
| Открытие | push: `width` 0 → 520px, `--duration-base` `--ease-isy`, синхронно с коллапсом левой панели |

### Header (40px, sticky)

```
│ TRANSCRIPT · session-4f2a                        [X] │
```

`.eyebrow` `fg-muted` слева, `X` 14px `fg-muted` → `fg-strong` при hover. Нижний бордер 1px `border-subtle`.

### Body

`ScrollArea`, padding 12px. При открытии — скролл к `anchorId` без анимации, затем подсветка якорного сообщения на 1.2s (фон `selected` → прозрачный).

Закрытие: `X`, `Esc`, клик по уже выбранной ноде.

---

## H. TranscriptMessage

```tsx
interface TranscriptMessageProps {
  role: "user" | "assistant" | "tool";
  content: string;
  lines?: number;         // для tool
  toolName?: string;
  isAnchor: boolean;
  defaultOpen?: boolean;  // tool: false
}
```

| Role | Левая полоса | Шрифт | Цвет | Поведение |
|---|---|---|---|---|
| `user` | 2px `border-strong` | `text-code` sans | `fg` | всегда развёрнут |
| `assistant` | 2px `fg-faint` | `text-code` sans | `fg` | всегда развёрнут |
| `tool` | 2px `border-subtle` | `text-code` **mono** | `fg-muted` | свёрнут по умолчанию |

Общее: `padding-left: 12px`, `margin-bottom: 12px`. Над содержимым — роль в `.eyebrow` `fg-faint`.

Свёрнутый `tool`:
```
▸ bash · 247 lines
```
Фон `raised`, `--radius-sm`, padding `4px 8px`, `text-meta` mono. Раскрытие `--duration-base`.

Полосы ролей нейтральные и различаются только яркостью. Цвета severity
зарезервированы за severity: иначе `assistant` не отличить от `assumption`,
на который указал инсайт.

**Якорь** (`isAnchor: true`): фон `selected`, левая полоса меняется на `--color-{sev}` инсайта, из которого пришли. Это визуальная нить «инсайт → улика».

---

## I. UnifiedDiff

Инлайн внутри `Drawer`, когда сообщение содержит правку файла.

```
  …/src/auth/session.ts                        ← каталог fg-muted, имя fg
 ─────────────────────────────────────────────
  @@ -42,7 +42,6 @@                            ← diff-meta, фон hover
  41   const user = await db.users.find(id);   ← синтаксис
  42 - if (!user) throw new AuthError();       ← синтаксис + diff-del-bg
  43 + // TODO                                 ← синтаксис + diff-add-bg
  44   return user.session;                    ← синтаксис
       ↑  ↑
       │  колонка знака
       номер строки, 11px fg-faint
```

| Элемент | Значение |
|---|---|
| Формат | unified inline (side-by-side в 520px нечитаем) |
| Шрифт | `text-code` mono, лигатуры выключены |
| Номера строк | 11px `fg-faint`, `tabular-nums`, `user-select: none` |
| Колонка знака | `+`/`-` отдельным столбцом, `diff-add` / `diff-del`, `user-select: none` |
| `+` строка | фон `diff-add-bg` на всю ширину |
| `-` строка | фон `diff-del-bg` на всю ширину |
| Контекст | без фона |
| Hunk header | `diff-meta`, фон `hover` |
| Контейнер | фон `raised`, рамка 1px `border-subtle`, `--radius-sm` |
| Шапка с путём | вне зоны горизонтального скролла; последние два каталога + имя файла, полный путь в `title` |
| Перенос | горизонтальный скролл, без wrap |

Подсветка синтаксиса есть — Shiki, тема `github-dark-default`, `frontend/src/lib/highlight.ts`.
Токенизация идёт **на сервере**: страница отчёта — server component, грамматики в бандл
браузера не попадают. Расширение, для которого грамматики нет, рендерится без токенов —
тогда цвет строки задаёт её `kind`, как было до подсветки.

Знак `+`/`-` живёт в своей колонке, а не в тексте: так скопированный дифф остаётся
вставляемым, а цвет текста освобождается под синтаксис. Дифф на строке несут заливка
и колонка знака.

Колонка номеров одна, не две. Номера относительны фрагменту, с которым позвали `Edit`
(`report-view.ts:diffOfEdit`), — вторая колонка тратила бы ширину на точность, которой нет.

---

## J. SessionDivider

Граница сессий. На один PR может прийти несколько сессий, и раньше они лежали
одной непрерывной лентой: пауза в сутки читалась как продолжение того же прогона.

```tsx
interface SessionDividerProps {
  index: number;        // 1-based, в порядке старта
  startedAt: string;    // ISO; печатается как `August 28, 14:00 UTC`
  durationSec: number;
  agent: AgentKind;
  model?: string;
  first?: boolean;      // первой секции не нужен отступ сверху
}
```

### Шапка секции

```
──[ SESSION 2 ]─ August 29, 09:15 UTC ⬡ claude-sonnet-4-5 ──────────── 12m 04s ──
```

Линия 1px `border-default` во всю ширину, поверх неё на фоне `canvas`: пилюля
`.eyebrow` на `raised`, дата моно 11px `fg-muted`, гексагон агента и его модель
(нет модели — имя агента, как на карточке PR). Справа — длительность сессии
`fg-faint`. Отступ сверху 40px, снизу 12px; у первой секции сверху 4px.

### Закрывающая строка

```
+15:32  ■  Session ended
```

Раскладка фида — `[56px время][24px рельс][1fr]`. Рельс обрывается на середине
строки: ниже неё этой сессии уже нет. Всё `fg-faint` — это не событие, а точка.

---

## Порядок сборки

1. `FrictionIndex` — главный элемент экрана, задаёт тон всему
2. `FeedNode` + `FeedGroup` — каркас фида
3. `InsightCard` — три варианта
4. `SummaryPanel` + `FilterToggle`
5. `Drawer` + `TranscriptMessage` + `UnifiedDiff`
6. Empty state
7. `SessionDivider` — секции по сессиям
