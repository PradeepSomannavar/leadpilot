# On-screen test of the Agenda — by the conductor, after repairs

**Ruler:** worktree `/Users/rafaelmelgaco/wt/cal-integra` (mine), `integra/w0`
@ `90c6bb1f`, clean tree. **production app** (`next build` + `next start`) on
3012, against the isolated stack `deskcomm-cal` (54421). Login using the form,
click navigation.

## The two defects I had found — DEAD

### DEFECT 1 · the "New schedule" button was inactive

```
ANTES                              DEPOIS
temOnClick: false                  disabled: true
não estava disabled                motivo VISÍVEL em texto:
252 nós antes → 252 depois         "Disponível quando a agenda estiver conectada"
(clique não fazia nada)            229 nós antes → 229 depois (não clicável)
```

It stopped being **decorative control** and became **unavailability
declared**. And the reason is in **text on the side**, not in `title` — decision of the
VPS that went beyond my instructions: *hover attribute does not exist for those who use it
ring, and the clinic owner is on the cell phone*.

### DEFECT 2 · the capitalized preposition in pt-br

```
ANTES     "23 De Ago — 29 De Ago"          (e "Terça-Feira, 25 De Ago" na coluna)
DEPOIS    "23 de ago — 29 de ago"
varredura por  /\d\s+De\s+\w|-Feira/  →  false
```

I reported **one** instance; he went to look for the **class** and there were **four** —
two of them visible in the screenshot he himself had looked at an hour before.

## What I exercised now, and it passed

The three views change by clicking, and the period label changes correctly in each one —
**with the correct capitalization in all three**:

```
Dia     →  "26 de agosto"
Semana  →  "23 de ago — 29 de ago"
Mês     →  "Agosto de 2026"
```

## What remains UNproven, and why

Book, reschedule, cancel, filter by person with real and historical data
**depend on front 1** (API), which has not yet exposed a route. The grid was not
exercised with real data for the same reason.

According to **DECISION 21**, this does not block the closure of front 1 — but the delivery
The entire process only closes when the front spec 2 proves this flow on screen.
