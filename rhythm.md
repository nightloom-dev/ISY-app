## 01
width:   full
density: low
tempo:   fast
surface: base
mobile:  stack
padding: 120
scale:   pinnacle

## 02
width:   narrow
density: high
tempo:   fast
surface: raised
mobile:  stack
padding: 72
scale:   normal

## 03
width:   full
density: high
tempo:   fast
surface: raised
mobile:  collapse
padding: 72
scale:   normal

## 04
width:   split
density: low
tempo:   fast
surface: raised
mobile:  stack
padding: 120
scale:   normal

## 05
width:   narrow
density: low
tempo:   fast
surface: sunken
mobile:  stack
padding: 120
scale:   minor

## 06
width:   full
density: high
tempo:   fast
surface: sunken
mobile:  collapse
padding: 72
scale:   normal

## 07
width:   split
density: low
tempo:   fast
surface: base
mobile:  stack
padding: 72
scale:   normal

## 08
width:   narrow
density: high
tempo:   fast
surface: base
mobile:  collapse
padding: 72
scale:   minor

## 09
width:   narrow
density: low
tempo:   fast
surface: raised
mobile:  stack
padding: 72
scale:   normal

---

**Ритм**

```
          01    02     03    04    05     06    07    08     09
width:    full  narr   full  spl   narr   full  spl   narr   narr
surface:  base  rais   rais  rais  sunk   sunk  base  base   rais
density:  low   high   high  low   low    high  low   high   low
padding:  120   72     72    120   120    72    72    96     96
scale:    pinn  norm   norm  norm  minor  norm  norm  minor  norm
anchor:   centr 292    64    152   292    64    152   152    292
```

**Разрывы между секциями** (низ предыдущей + верх следующей)

```
01→02  192      02→03  144      03→04  192      04→05  240  ← поворот
05→06  192      06→07  144      07→08  168      08→09  192
```

**Смена surface**

```
01→02  пик → корпус аргумента
04→05  результат → оборона        (совпадает с разрывом 320)
06→07  доверие к находке → доверие к машине
08→09  оборона → установка
```

---

**Проверка**

```
width:   full · narrow · full · split · narrow · full · split · narrow · narrow
surface: base · raised · raised · raised · sunken · sunken · base · base · raised
```

---

**Оговорка к таблице**

Шкала вертикальных отступов сжата до `72 / 96 / 120` (было `96 / 128 / 160`) —
на той длине, которую секции набрали в вёрстке, прежние разрывы читались не как
пауза между двумя утверждениями, а как закончившаяся страница. Три класса ритма
и их назначение по секциям при этом не менялись, только сами числа; живут они в
одном месте — `PADDING` в `components/landing/chrome.tsx`.

Назначение по секциям в коде местами разошлось с таблицей выше раньше и не
этой правкой: 01 идёт на нижнем классе, а не на верхнем, а 05 вообще перестала
быть секцией — это полоса во всю ширину с отступами, скопированными руками
(`section-05.tsx` объясняет, почему). Источник правды о назначении — код.
