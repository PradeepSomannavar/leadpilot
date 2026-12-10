# Almost native cell phone — evidence from 10/05/2026

Proof on screen (DoD 12) of delivery that implemented the principles of
[`docs/design-system/screen-flow/07-responsive-strategy.md`](../../docs/design-system/screen-flow/07-responsive-strategy.md)
and the movement language of
[`docs/design-system/07-motion-language.md`](../../docs/design-system/07-motion-language.md).

Browser-directed captures (Chromium, `hasTouch`, `isMobile`), with user login
real account **and 2-step verification completed**, in production build
(`next build` + `next start`). The fence that prevents regression is
[`tests/e2e/celular-cabe-na-tela.spec.ts`](../../tests/e2e/celular-cabe-na-tela.spec.ts).

## ⚠️ Two method corrections, before numbers

**The first round measured EMPTY screen, and for a while I reported that.**
Test account has two-step verification. Stopping at `/login/mfa`, the session
is somewhat authenticated: the shell draws (top bar, tab bar, title) and
every data search returns 403. The screens seemed loaded and were empty — the
panel "without short controls" had no control at all, and the count came out
underestimated on every list-dependent screen. The numbers below are from a
full session; the console closes with **zero errors**.

**The ruler changed from BOX to RANGE.** `getBoundingClientRect()` measures the box
of the element, and where the touch area has been expanded by pseudo-element
(`.ds-alvo-44`) the box remains small while the finger reaches 44px. The test
honest is `document.elementFromPoint` at 21px from the center, in four directions: it
responds for the real tree, pseudo-element included. A first version accepted
the point falling on the PAI element and produced two false passes — touching the queue
tabs does not activate the tab. Only the element itself or a descendant counts.

## Horizontal burst

**Zero** in all measured combinations — 4 surfaces × 2 widths, plus 10
internal screens in 360px (contacts, connections, team, settings, agents,
activities, quick responses, tasks, audit, commands).

Measured with `document.body.scrollWidth - document.documentElement.clientWidth` —
**never** `documentElement.scrollWidth`, than the `overflow-x: clip` of `html`/`body`
staple it to `clientWidth` and make the count zero with a child of 3000px. In this
product an overflow does not produce a scroll bar: the content disappears to the right.

> **⚠️ Correction 2026-10-23: The "zero" above was measured with a blunt ruler.**
> The `<main>` of the shell (`app/app/_components/AppShell.tsx`) has `overflow-auto`.
> Whatever goes beyond the width rolls INSIDE it, and `body` stays across the width of the window.
> So `body.scrollWidth - clientWidth` gives zero even when the screen bursts, and
> the combinations in this paragraph do not prove that nothing exploded inside the
> content. The fence ruler became
> `Math.max(body.scrollWidth - clientWidth, main.scrollWidth - main.clientWidth)`
> (`tests/e2e/celular-cabe-na-tela.spec.ts`, ADR-0006 F4). The finding that the
> reading the code predicts, and which the IC confirms or denies, is the Prediction of
> `/app/metrics`: A raw five-column table that spans the 390px screen.
> The number that counts is the one from the IC run with the new ruler, not the one in this paragraph.

## Touch Targets — 44px (Apple HIG, Strategy Principle 4)

The four cell phone surfaces, in 360px, full session:

| surface | before | after |
| ---------- | ----------------- | ------ |
| Inbox | 12 | 2 |
| Funnels | 4 | 2 |
| Agenda | 43 | 31 |
| Panel | — (not carrying) | **0** |

And the ten internal screens, before and after the four primitives:

| screen | before | after |
| ----------------- | ----- | ------ |
| Connections | 7 | **1** |
| Team | 2 | **0** |
| Atividades        | 3     | **0**  |
| Auditoria         | 4     | **0**  |
| Contatos          | 2     | **0**  |
| Agentes           | 5     | 3      |
| Tarefas           | 5     | 0      |
| Quick responses | 0 | **0** |
| Comandas          | 0     | **0**  |

What remains is deliberate and is written in the code:

- **Schedule (31)** — the half-hour cells of the grid (`230×24`). The density is
decision recorded in `components/calendar/CalendarGrade.tsx`: "seven columns in
360px gives ~44px each, and the half hour cell becomes a ~44x24" target.
- **Funnels (2)** — TEXT links within the list (`246×21`, `151×14`). The ruler of
44px is for control, not text.
- **Inbox (2)** — `Fila` (`35×44`) and the next tab caret (`16×44`). The two already
are 44px HEIGHT; lack of width, and in adjacent control in a queue the error
recoverable is to hit your neighbor.

## As telas

### 360px — the floor of the `mobile` range declared in the strategy (360–767)

![Inbox in 360px: search and chips with 44px, scrollable tab row with indicator, and the tab bar in the footer with "Inbox" lit](evidence/mobile-almost-native-20261005/360-inbox.png)

![Funnels in 360px: the footer tab bar with "Funnels" lit and filled icon, content ending above it](evidence/mobile-almost-native-20261005/360-pipelines.png)

![Agenda in 360px: Google card stacked, date in two uncut lines, separate avatars, history tabs in one line, and the notice in the footer instead of covering the top bar](evidence/mobile-almost-native-20261005/360-calendar.png)

![Panel in 360px: the error state with icon, explanation and "Try again", instead of the loose red phrase](evidence/mobile-almost-native-20261005/360-dashboard.png)

### 390px — iPhone 12/13/14, the width that the other ~20 specs in the repo use

![Inbox em 390px](evidence/mobile-almost-native-20261005/390-inbox.png)

![Funis em 390px](evidence/mobile-almost-native-20261005/390-pipelines.png)

![Agenda em 390px](evidence/mobile-almost-native-20261005/390-calendar.png)

![Panel at 390px](evidence/mobile-almost-native-20261005/390-dashboard.png)

## The footer contract, measured on the screen

The tab bar is a fixed part and declares what it occupies
(`lib/ui/rodape-ocupado.tsx`). Measured in the browser, at 390px:

```
altura 54px · folga até o fundo 0px · 5 vagas
--rodape-ocupado: 54px · padding-bottom do <main>: 54px
```

The last two beating numbers are the closed loop: the piece stated, the shell
discounted. Without this, the end of every list would be under the flaps — the defect
from issue #1305 on a new piece.

On the desktop, the bar remains in the DOM (the person hiding it is `md:hidden`) and the reservation
returns to **zero**, because it declares `altura: 0` and lets the measurement decide —
`getBoundingClientRect()` returns zero for hidden element. With a floor of
56px there, the laptop's `<main>` would lose 56px due to a bar that doesn't appear, and the
Inbox and pipeline frame would shrink together.

## Two findings that range measurement delivered

**The target expanded by pseudo-element is not enough if the neighbor covers it.** The five
Agenda people filter avatars measured 32px and overlapped. Expand to
touch area did not resolve: measured by `elementFromPoint`, the point at 21px to
right of center fell on the NEIGHBOR button. The pitch between centers was 38px, and
44px targets at this distance invade. With `gap-3` the step closes at 44 and each
avatar responds for its own space.

**Tap target may ruin reading.** Move up calendar history tabs
to 44px made them break into three torn lines inside the parent's `flex-wrap` —
the finger got better and the eye got worse. The fix was to change the break to scroll
horizontal, the same design that `components/ui/tabs.tsx` already used.

## What this evidence does NOT prove

Movement. The animations of the overlays (drawer, modal, menu, selector, tip) are
transitions, and static capture doesn't show them. What the capture shows is the state
stable after them, which is what the spec measures, on purpose: measuring in the middle of a
transition gives false red today and false green tomorrow.
