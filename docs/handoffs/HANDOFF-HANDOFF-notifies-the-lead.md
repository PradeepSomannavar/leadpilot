# HANDOFF — handoff warns lead before muting

> ⚠️ **PERMANENT INSTRUCTION:** read at the BEGINNING of every session working on this
> feature and UPDATE + COMMIT with each advancement. Progress only counts on PROOF
> VISIBLE (real test output, production log, screenshot). Commit this
> file together — changes only in the working tree are lost.

## The defect (reported by the product owner, with 2 screenshots)

The agent performs the handoff CORRECTLY, but does not send any message warning the
lead. The person speaks and no one responds.

## Root cause — MEASUREMENT in the production bench, and there are TWO

```
$ psql "$SUPABASE_DB_URL" -c "select c.status, c.bot_silenced_until, c.last_handoff_reason, ct.force_human
                                from conversations c join contacts ct on ct.id=c.contact_id
                               where c.contact_id in ('d9e198c1…','4435a78d…')"
status  | bot_silenced_until | last_handoff_reason | force_human
open    | infinity           | requested_human     | t            <- screenshot 2 (Lucas)
pending | infinity           | low_sentiment       | f            <- screenshot 1 (Dennis)
```

| Screenshot | Engine | Trigger | Archive |
|---|---|---|---|
| 2 — "I need to speak to an attendant" | `performHumanHandoff` (`pg`) | deterministic regex | `lib/agent-engine/agent/inbound-turn.ts` — `return` with "bot silences: no template, no submission" |
| 1 — could not access the course | `triggerHandoff` (`supabase-js`) | FEELING worker | `workers/ai-handoff-from-sentiment.handler.ts` → `lib/ai/handoff/orchestrator.ts` |

VPS log (`evidence/handoff-advance-notice/production-2026-08-26.txt`) — worst case
it's Dennis: at 14:50:32 the agent ASKED for his email; at 14:51:01 o
feeling triggered the handoff; at 14:51:27 the email arrived and the shift was skipped.
He answered a question from the AI itself into the void.

**There are two engines, in two worlds of bench.** A repair just for `inbound-turn`
fix screenshot 2 and leave 1 exactly as it is.

## Order is mandatory, not aesthetic

`performHumanHandoff` writes `contacts.force_human = true`, and gate 1 of the chain
sending (`stopGate`, `before-send.ts`) direct relay `(is_blocked or force_human)`
from the source on each attempt. **Warning later is warning no one.** Measured: reversing
the order, the shift registers `gate: stop → veto → contato_bloqueado`
(`evidence/handoff-advance-notice/sabotage-order-invertida.txt`).

## What was done

| Archive | What |
|---|---|
| `lib/escalation/notice-on-lead.ts` (new) | THE TEXT — pure, one for both worlds. It varies depending on the reason and the actual availability of the team; 3 variants per lead (hash) |
| `lib/agent-engine/agent/escalation-notice.ts` (new) | Send from ENGINE side, behind `runBeforeSend` (full chain), `seq: 0` |
| `lib/ai/handoff/notice-on-lead.ts` (new) | Sending from the CRM side, by `sendMessageHandler` (there is no `pg.Pool` or job there) |
| `lib/agent-engine/agent/inbound-turn.ts` | Warns about 3 deviations: explicit request, ambiguous opt-out, spending cap. Channel hosted before them |
| `lib/ai/handoff/orchestrator.ts` | `Step 0` warns before UPDATE; `Step 6` opens item in Central (did not open) |
| `lib/agent-engine/agent/human-handoff.ts` | `avisoAoLead` becomes a LINE in the Central item; return of the tool stops shutting up |
| `lib/agent-engine/guardrails/before-send.ts` | `spinningEnforced` — explicit disarming of the spinning gate just for the warning |
| `app/api/v1/ai/cases/[id]/reply/route.ts` | Case escalation warns ahead of time |

### Why is the spinning gate disarmed (the account that failed v1)

`decideSpinning` vetoes identical/almost candidate (Jaccard ≥ 0.8) to 2+ of the last
20 messages FROM THAT NUMBER — window that crosses leads. Measured with the real function:
with 3 variants, **14 out of 20** warnings in a row were vetoed. Variant is not
guarantee; disarming is. Frozen at `tests/unit/notice-on-lead.test.ts`.

## Observed evidence

- `pnpm test:db tests/invariants/handoff-notifies-the-lead.test.ts` → **8/8**, shift
  REAL against Postgres of `baseline.sql`. Log in
  `evidence/handoff-advance-notice/order-in-turn-real.txt`: 10 gates → `spinning:
  skipped` → "lead warned" → **only then** "human handoff applied".
- Sabotage (reverse order) → **4 of 8 reds**, including
  `expected [] to have a length of 1` — the original defect reproduced.
- `tests/unit/notice-on-lead.test.ts` 14/14; sabotaged (collapse variants) → red.
- `tests/unit/handoff-notifies-the-lead.test.ts` 11/11 (AST scan of the 2 engines);
  3 different sabotages → 3 reds.
- `tests/unit/handoff-by-budget.test.ts` 24/24 (3 new cases).
- `pnpm typecheck` 0, `pnpm lint:channels` ok.

## The release cutoff — the work does NOT end at the merge

Instruction from Rafael (2026-08-26): *"every new update must respect the
packaging and releases doctrine, otherwise users cannot update in
their VPS."* Merge into `main` doesn't get any installation — the self-hoster pulls
PUBLISHED IMAGE by version number.

**This delivery is MINOR: v1.5.0 → v1.6.0** (changes behavior visible to the client).

Checklist at `docs/doctrine/packaging.md` (12 items). Already checked BEFORE the merge:

| Item | Status |
|---|---|
| 1 — section in CHANGELOG | ✅ three inputs in the voice of the operator |
| 2 — no new mandatory variables | ✅ `git diff ... -- .env.example` empty |
| 3 — the number was never published | ✅ empty local tag; `ghcr_status deskcommcrm 1.6.0` → 404, with positive (1.5.0 → 200) and negative (9.9.9 → 404) control |
| 4 — upstream pins revisited | ✅ **decided: stay** (waha 2026.7.2, redis:7-alpine, caddy:2-alpine, srh by digest). Infra bump does not go into corrective release |
| 5 — tag `v1.6.0` empurrada | ✅ de `bf386c19` |
| 6 — green publishing run | ✅ |
| 7 — the three images exist and are PUBLIC | ✅ 200/200/200, with negative control (9.9.9 → 404) |
| 8 — the image reports the version | ✅ label `1.6.0` |
| 9 — release on GitHub | ✅ notes taken from `git show v1.6.0:CHANGELOG.md`, not from disk |
| 10 — `stable` == `1.6.0` in the digest, in all three | ✅ HIT all three (the probe broke in zsh and the "EMPTY PROBE" guard took it) |
| 11 — orphaned branch tags | ⬜ demands `gh auth refresh -s delete:packages` |
| 12 — `update.sh` in a real installation | ✅ **made on the owner's VPS** — see below |

Item 12 (`update.sh` test in a real installation) is the only one that requires VPS and
**he is the one who answers Rafael's question** — whether the customer can update.

## The test on VPS (v1.6.0, image `bf386c19`)

`update.sh` from 1.5.0 → 1.6.0 **without the edit none file operator** (invariant 6).
Checked by artifact: the three containers with label `1.6.0` + revision
`bf386c19`; `/api/v1/health` responds 1.6.0 with supabase/redis/waha ok; domain
responds 307. The code arrived: `grep` of the new symbol found in image 1.6.0 and gives
**zero** in 1.5.0.

Real shift along the production path, with a synthetic number — the exact case of
screenshot 2:

```
21:46:15  cliente → Preciso de falar com atendente
21:46:34  IA      → Claro! Já estou chamando alguém da equipe para falar com você.
                    No momento ninguém está disponível, mas seu pedido ficou registrado.
```

The second sentence is the REAL state of the team at 9:46 pm. Log, in order:
`spinning=skipped/not_applicable` → `lead avisado` (21:46:36) → `handoff aplicado`
(21:46:38). Central: *"The client HAS ALREADY BEEN notified that someone will take over."*

Evidence at `evidence/handoff-advance-notice/vps-v1.6.0-turn-real.txt`. Contact
test removed from production after proof.

## What has NOT been proven yet

- **Delivery to the device.** The proof number is synthetic: the message comes out with
`status='sent'` and doesn't reach a real WhatsApp. Confirm by sending "I need
speak to an attendant" from a cell phone to **55 11 4863-3324**.
- **Screen E2E:** not written.
- **Known asymmetry:** the warning on the CRM side is marked
(`metadata.aviso_de_escalacao`); that of MOTOR does not — there the identity is `seq 0` in
`send_ledger`. It works, but the same message is declared in a path and not in the
other. Candidate for the next version.
