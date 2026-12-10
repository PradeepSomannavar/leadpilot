# X-ray of silence — what the user sees when real time dies

> Measured on 7/25, commits `c3b6259` (radius) and `f8bcec4` (clock).
> Probe: `tests/evidence-silence-radius.ts`.

## The question

Today it was proven that the delivery of `postgres_changes` can die while the
channel continues declaring itself `SUBSCRIBED`. This makes a question urgent that is
of **product** and survives any repair of that root: with dead delivery,
Does the screen warn? Does she recover on her own? Or does it show old data that looks like a
healthy?

The missing state is the **third**. It's not "live" versus "dead": it's live,
dead and **don't know**. A screen that only knows how to say "connected" transforms the I don't know
in healthy — and it is the worst of the three, because it disappears without leaving a trace.

## How the delivery was killed without taking down the channel

A WebSocket proxy swallows **only** the data frames and passes join,
`phx_reply` and heartbeat. The channel continues to confirm and the app continues to find
that is alive. Closing the socket would be another defect — visible — and would measure the screen
wrong.

Everything ran in the **healthy** pipeline: measuring in the broken pipeline would stack the two
deaths and the control round would not be able to pass.

## The pair, on each surface

Each surface runs twice with the same proxy in the path: once passing
everything (positive control), another swallowing the data. Without the transparent round,
"nothing appeared" would not distinguish "the delivery died" from "the proxy broke the
page" nor "the trigger produced nothing".

### Board

| live control | dead delivery |
|---|---|
| ![board with live delivery](radius-board-control.png) | ![board with dead delivery](radius-board-MORTO.png) |

Controle: changes in ~2-4s. Dead: **3/3 never within 30s**, and does not return even to the
return to the tab.

### Dossier

| live control | dead delivery |
|---|---|
| ![dossier with live delivery](radius-dossier-control.png) | ![dossier with dead delivery](radius-dossier-MORTO.png) |

Controle: changes in ~2s. Dead: **3/3 never in 30s**, same when returning to the flap.

### Inbox

| live control | dead delivery |
|---|---|
| ![inbox with live delivery](radius-inbox-control.png) | ![inbox with dead delivery](radius-inbox-MORTO.png) |

Controle: changes in ~2s. Dead: **four identical rounds gave three results
different** — 2/4 never, 1/4 only when returning to the flap, 1/4 alone in ~4s.

## What the images show

> I wrote here, before looking, that "there is no visible difference between the columns".
> It was false — and what the captures show is worse than I had supposed.

**The dossier is not blank: it states.** With live delivery, the timeline
brings up the new note ("Note · now"). With dead delivery, the same panel says
**"Nothing has happened with this deal yet."** It has. The screen is not omitting
information that you don’t have — you are declaring information that is wrong, and with
trust of a legitimate empty state.

**The board appears intact.** The catch with the dead delivery is a normal hopper,
columns counted, cards in place. Nothing distinguishes that screen from a healthy one.

**The inbox contradicts itself.** The capture came from the round in which the conversation
recuperou: the new message appears in the thread, and the SAME screen, in the list to the left
left, it keeps saying "No messages" for that conversation. The two panels
disagree with each other, in the same photo.

- **User warning: none**, on any surface and in any round. O
  criterion was "the screen says *something*" — large vocabulary on purpose
  (offline, no connection, out of date, reconnecting, paused) — not "the screen
  Say it my way."
- **The exposed state lies.** Board and dossier publish `data-realtime-status` and
  he says `subscribed` with the dead delivery, because it describes the **signature**, not
  the **delivery**.
- **There is no security refetch** on board and dossier: neither for a while nor upon return
  to the tab.

## The consequence that changes the direction

The old debt said "7 out of 9 consumers ignore the status", and the repair
implicit was to make them read. Measuring: there are **10 uses**, 8 discard the status and the 2
that they capture deposit in an attribute that exists for testing — **zero show
anything to a human**.

But displaying the available value would be **worse**: it would exchange absence of information for
confident and wrong statement. The real fix is to **produce the missing signal**
(was there a recent delivery?), not better distributing what already exists.

## And the real case

This is not a laboratory hypothesis. The "CRM Vivo — Clínica" pipeline was silent for
at least 2h32 on the same day, with **9 activities and 6 business changes**
written in that interval, none delivered live — and, by the measurements above,
no user would have any way of knowing.
