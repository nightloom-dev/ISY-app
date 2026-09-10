## 01
width:   full
density: low
tempo:   fast
surface: base
mobile:  stack
padding: 160
scale:   pinnacle

## 02
width:   narrow
density: high
tempo:   fast
surface: raised
mobile:  stack
padding: 96
scale:   normal

## 03
width:   full
density: high
tempo:   fast
surface: raised
mobile:  collapse
padding: 96
scale:   normal

## 04
width:   split
density: low
tempo:   fast
surface: raised
mobile:  stack
padding: 160
scale:   normal

## 05
width:   narrow
density: low
tempo:   fast
surface: sunken
mobile:  stack
padding: 160
scale:   minor

## 06
width:   full
density: high
tempo:   fast
surface: sunken
mobile:  collapse
padding: 96
scale:   normal

## 07
width:   split
density: low
tempo:   fast
surface: base
mobile:  stack
padding: 96
scale:   normal

## 08
width:   narrow
density: high
tempo:   fast
surface: base
mobile:  collapse
padding: 128
scale:   minor

## 09
width:   narrow
density: low
tempo:   fast
surface: raised
mobile:  stack
padding: 128
scale:   normal

---

**Ритм**

```
          01    02     03    04    05     06    07    08     09
width:    full  narr   full  spl   narr   full  spl   narr   narr
surface:  base  rais   rais  rais  sunk   sunk  base  base   rais
density:  low   high   high  low   low    high  low   high   low
padding:  160   96     96    160   160    96    96    128    128
scale:    pinn  norm   norm  norm  minor  norm  norm  minor  norm
anchor:   centr 292    64    152   292    64    152   152    292
```

**Разрывы между секциями** (низ предыдущей + верх следующей)

```
01→02  256      02→03  192      03→04  256      04→05  320  ← поворот
05→06  256      06→07  192      07→08  224      08→09  256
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
