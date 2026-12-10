# History of leads captured + approach written by AI + automation stops lying

Delivery from 2026-08-24. Three things, and the third was born from a report of use
real: an automation turned on, a lead entering the form, and no
message reaching the customer.

## The report, reproduced before any repairs

Scenario assembled exactly as the screen assembles it (trigger "new contact via
webhook" → action "Send message on WhatsApp"), triggered by an actual POST on the
Source URL and drained via the same cron route that the scheduler hits:

```
run.status          = success      ← ✓ verde na aba Atividade
mensagem.status     = failed
mensagem.error_code = waha_error
```

The cause: `sendMessageHandler` **does not launch** when sending fails — it marks the
message line (`failed`, or leave it at `queued`) and return it normally,
because the person calling it on the screen is Inbox, which renders the bubble with the status
her. The automation action only checked if there was an exception.

After repair, on the same instrument:

```
run.status          = failed
texto na tela       = "Não conseguimos falar com o serviço de WhatsApp.
                       Confira se ele está no ar."
Central de avisos   = 1 item crítico, nomeando a automação
```

Two neighboring silences came together:

1. **The parallel window.** Automation evaluated 7am–10pm with
`new Date().getHours()` — the time of the SERVER CLOCK. In a container in
UTC, this is 4am–7pm Brasília, and an automation triggered at 7:30pm
commercial was blocked until 4 am. Worse: who opened Conexões and
changed the number window saw the change apply to the agent and not apply to
automation. Now the window comes from `channel_knobs`, by the SAME pure rule
(`janelaDeEnvioAberta`) that the agent uses.
2. **The invisible postponement.** When an action requested postponement, the engine returned
`retry` and exited without recording any lines — the Activity tab was empty. To
whoever created the rule, "nothing appeared" and "didn't run" were the same screen.
   Migration 0175 adds state `adiado`.

## Screen evidence

Produzida por `scripts/evidencia-webhooks.ts` contra o rig fresco (Supabase
local aplicado do `baseline.sql` + `bootstrap`/seed, `next build` + `next
start`), with the app run by Playwright:

| Image | What proves |
|---|---|
| `evidence/webhooks-history-and-ai/01-leads-received.png` | The new tab with the table: who, contact, source, when, origin, result — and a line **"Did not enter"** next to those that became a lead |
| `evidence/webhooks-history-and-ai/02-lead-capture-details.png` | The panel: form fields, date and time in full, source page, **IP address** and browser, with the link to the lead |
| `evidence/webhooks-history-and-ai/03-activity-says-falhou.png` | Report repair: badge **Failed** and the phrase "We were unable to reach the WhatsApp service. Check if it is online." — where before there was ✓ Success |
| `evidence/webhooks-history-and-ai/04-action-message-through-ai.png` | The new action in ENTÃO: published agent, number, and the field "What should the AI do with the data" filled in |
| `evidence/webhooks-history-and-ai/05-mobile-390.png` | 390px: stacked filters and the table scrolling INSIDE the container itself — the page body does not scroll horizontally (measured: `scrollWidth` 390 = `clientWidth` 390) |

Measurements by tool, not by eye (`getBoundingClientRect` via Playwright): a
`TabsList` with four tabs measures **431.94px** in 1440px viewport — the skeleton
of the first paint was corrected from 306px (the measurement of three tabs) to 432px.

## Living System Checklist — history of leads captured

- **Who feeds me?** `POST /api/v1/webhooks/in/[token]` — in ALL
  outcomes, including those who refuse (`registrarCaptacao`, call in 5
  route points).
- **Who do I feed?** Two real pieces: the "Incoming Leads" tab
  (`GET /api/v1/lead-captures`) and the action `send_ai_message`, which reads the fields of the
  form by `dadosDoFormularioDoContexto` to sign in to the agent.
- **What log do I output?** The line itself at `webhook_lead_captures` is the log
  durable; `api_audit_log` continues to receive `webhook.lead_received` and
  `webhook.inbound_invalid_signature`; failure to record goes to logger
  structured with the named cause (never in silence).
- **Where do I appear on the screen?** "Incoming Leads" tab in `/app/webhooks`, with
  table and detail panel.
- **Which door do you arrive at?** `/app/webhooks` is already in
  `lib/navigation/registry.ts` (Channels group). The flap is internal to the screen.
- **Anti-death mechanism?** Rejected capture is anti-death itself: rather,
  a poorly mapped form returned 400 to the site and disappeared. Now she appears with
  the motif in Portuguese and the raw fields.
- **Where is it configured?** The source, in the "Receive data" tab (name, pipeline, stage,
  secret, field_map). What appears if missing: the empty state explains.
- **AI↔human continuity?** History is the AI INPUT into the approach
  post-form. When returning, the generated text is at `detail.texto_gerado` of the run
  — is what allows you to adjust the instruction by seeing what it produced.
- **Loopback?** Failed send becomes `failed` no run **and** critical warning
  in Central (`agent_inbox_items`, kind `message_send_stuck`, the same as cron
  `recover-stuck-messages` — it's the same business fact).
- **Live map?** `docs/architecture/ai-360-organize.architecture.json`: 5
  new parts, 7 edges.

## Decisions worth re-reading before making changes

**Why a new table, not `webhook_events_log`.** That's a file
FORENSIC and is disposable by design: cron `webhook-log-retention` resets
`raw_body`/`payload_parsed`/`headers` in D+7 and deletes the line in D+90 (migration
0163). It was the right decision — in a real installation it was 468 MB of a database.
545 MB — but a business history built on it MIND from the
seventh day: the fields become `null` and nothing in the UI distinguishes "the form came
empty" from "the body was discarded yesterday". Debug file and memory
business have opposite life cycles.

**Why does RLS require `manager`.** `fields` is the form as the person
filled in. `webhook_events_log`'s policy is org-flat without paper gate, so
today any `viewer` reads that PII directly through PostgREST with the anon key —
even with the HTTP route requiring `manager`. The route is not the only door.

**Why LGPD is triggered.** `fn_lgpd_cascade_redact_contact` has 180
lines; a 9th step would require rewriting it entirely in the baseline appendix,
creating two copies that diverge at the first repair. The hook is the transition
`is_anonymized false → true` into `contacts`, which runs in the same transaction and
reaches any path that anonymizes a contact.

**Why doesn't the agent just receive a JSON.** A model that receives
`{"segmento":"clínica"}` without anything else writes OVER the JSON, not with it.
Two things are missing, and the prompt states both: the SITUATION (cold approach,
first message, no one said anything — the opposite of the agent's normal shift, which
always responds to someone) and the INTENTION of the business owner, which is the "What
what AI should do with this data." It's the same `prompt_hint` drawing of a
follow-up step, which has already proven to work.

**Why does the AI action not have `send_message` in the toolset.** The sender is the
automation, with window, opt-out and throttle. Giving the tool to the model would
the sender was his, and the guards would depend on him obeying.

## The pruning, which was a debt and was paid

The migration header 0174 already DESCRIBED the pruning when it did not yet exist
— a false state claim within the artifact itself, which is the defect that
the DoD 16 combats. It now exists:
`lib/webhooks/retencao-da-captacao.ts`, call on the SAME cron tick
`webhook-log-retention`.

Three decisions worth re-reading:

  * **A single horizon, without "emptying while maintaining the line".** In the forensic archive the
body is 97% weight and no one reads it after a week, so emptying and
Keeping the line makes sense. Here the line IS the product: either the registration serves
whole, or it won't work.
  * **The policy comes from the canonical module**, `lib/retention/politica.ts` — the same
that queue pruning and audit purging use. The first version of this
pruning had its own `Math.max(dias, 30)`, which is duplication without a source
    declarada: two copies of the floor diverge on the first adjustment. And the module
canonical returns something that the home version threw away — the WARNING. Without it, the
operator who wrote `LEAD_CAPTURE_RETENTION_DAYS=1` would see the number be
elevated in silence and would discover by the absence of effect: closed failure in the
action and also closed in information, which is the worst of both worlds.
  * **The module was more right than me, and the test records this.** I wrote the
case of `0` hoping it would fall to the 30 floor; `interpretarRetencao` treats
`<= 0` as GARBAGE and resolves to DEFAULT (365). That's right: fall to the floor
would shorten the retention from one year to one month because of a entered zero.
The case of the NEGATIVE value came together — without the guard, `-30` would give a limit
    30 days in the FUTURE and `lt(received_at, …)` would erase the entire history,
    including today.
  * **Same cron, not a new one.** An extra route would be another line in the
    `entrypoint.sh` of the scheduler for someone to forget to schedule — the defect that
    It has already cost `risk-watcher` and `routing-worker` months.

Saved by `tests/unit/retencao-do-historico-de-captacao.test.ts` (10 cases).
Sabotado: removing `Math.max` from the floor, 2 cases fail.

## What the adversarial review thought (and what I got wrong)

Before opening the PR, six independent lenses read the diff and each finding passed
by a skeptic who tried to overthrow him. **11 unique findings emerged, 2 refuted, 9
fixed** — all mine. The three that are worth reading by whoever inherits this:

**1. The fixed defect was resurrected one floor above.** `desfechoDoEnvio` passed
to return `postponed` honestly, and the engine AGGREGATOR kept doing
`failed === 0 ? "success"` — so a postponed action turned into a green "Success" in the
screen, for a message at `queued` that did not reach the client. It's exactly the
defect that this delivery came to kill, and I left it alive because I fixed it for
instance rather than per class. Saved now by `tests/unit/automacao-nao-diz-
sucesso-para-envio-morto.test.ts` (20 cases, the last one comparing the test rule
with the engine source); sabotaged by returning the old ternary, fails.

**2. The operator instruction and the public form lived in the same message.**
Separated only by markdown header (`## O que fazer com esses dados`) — which
any field forges, and closer to the end, which is the most weighty position. A
instruction went up to `system` (where public content never arrives) and data
descended to `user` inside `<dados id="{nonce}">`, with a random id per
call. It's not immunity — no injection mitigation is — it's the difference between
"two lines in the field" and "guess a uuid".

**3. `contacts`'s entire line went to the LLM provider.** `buildContext`
hydrates with `select("*")`, and I iterated the object: `cpf_hash`, `cpf_encrypted`,
`organization_id`, `created_at` and internal flags left the installation under the
label "what the person filled out" — with the template instructed to "personalize
truth" from this. It became an allowlist that iterates the ALLOWED fields, not the
presentes: new column in `contacts` tomorrow it won't leak by itself.

Mais: Malformed IP dropped the entire INSERT (`:::::` passed my regex and
Postgres refuses); capture `duplicado` recorded PII without `contact_id`, outside the
scope of the anonymization trigger; the screen showed the raw code of the AI failure
because `explicacao` was canceled precisely in `failed`; and query error if
presented as "No one has filled out their forms yet."

**Two things that only appeared because I measured, instead of reasoning:**

- `net.isIP`, which I took as "the exact tool", accepts `fe80::1%eth0` — and the
  Postgres refuses. My comment stated otherwise. The two outputs are
now side by side at `lib/http/ip-do-cliente.ts`, and the guard refuses `%` and `/`.
- The **disclosure has been disproved**, and I was about to implement it:
`insertDisclosureTemplateVersion` and `setDisclosureTemplatePointer` have ZERO
callers in the repo, then `loadDisclosureTemplate` returns `null` throughout
organization and the gate is no-op in all existing shipments. Even armed, this action
does not write to `send_ledger`, then the disclosure would continue arriving at
first message from the agent. It was code for protection that no one has.

## A control that doesn't control, found along the way (NOT fixed)

`checkDailyLimit` (`lib/automation/throttle.ts`) — the daily anti-ban cap
automation — reads `channel_session_warmup`. This table **does not have any writer
on the product**:

```bash
grep -rn "channel_session_warmup" --include='*.ts' app/ lib/ workers/ scripts/
#  → só o LEITOR (lib/automation/throttle.ts) e a declaração em database.types
grep -rn "pacing_ledger" --include='*.ts' lib/ workers/ | grep insert
#  → lib/agent-engine/pacing/store.ts:132  (o contador que o pacing REAL usa)
```

Therefore `sent` is always `0` and the daily automation cap **never triggers**. The only
`insert` in the table in the entire repository is within
`tests/invariants/automation-send-whatsapp.test.ts` — in other words, the case that
"proves" the cap sows by hand the table that no one writes.

There is a second defect in the same place: `checkDailyLimit` calculates "today" with
`new Date().toISOString().slice(0,10)` — the day in **UTC** — and returns the next
try with `setHours` in the **process** zone. It's exactly the spindle defect
that the shipping window just stopped having, surviving in the next brother.

**Why I didn't fix it:** connecting the automation to `pacing_ledger` changes the
real anti-ban behavior (the cap would actually come into effect, where today it does not
worth), and that is its own front — not something to be included with a delivery of
history and AI approach, on the eve of the merge. What I did was not let the
invisible finding: it is written here and in the comment on case 4 of the invariant, with
the commands that reproduce it.

## What was NOT done (debt declared)

- **The approach agent does not read the knowledge base (RAG).** `draft-reply`
doesn't read either; the clean way uses `runModelCall` without tools. If the message
needing to cite business material, that’s a matter for itself.
- **LGPD achieves capture by `contact_id`, and only by him.** The review
suggested an additional network — the trigger also reaches the return of the lead
(`lead_id in (select id from crm_leads where contact_id = …)`), so as not to
It depends on every call site remembering the link. I didn't implement it, and the reason is
that I looked for an REACHABLE scenario today without the bond and I couldn't find it: after the
route fix, paths with PII pass `contactId`; the form that
collects only name and email creates lead without contact, but then there is no contact to
anonymize — LGPD is indexed by contact, and the person has no record. What
the network would cover is a FUTURE call site forgetting. It is declared instead of
encoded; Whoever disagrees has the entire reasoning here to decide
  diferente.
- **No spec exercises AI by generating real text.** The rig has no key
of model (`.env.e2e` without `ANTHROPIC_API_KEY`), then the spec proves the
CONFIGURATION screen and error path; the text generated by a real model
was not measured in CI.
