# HANDOFF — Conversation becomes lead (spec 17)

> Branch `feat/conversa-vira-lead`, stacked on top of `feat/tres-papeis-do-agente` (spec 16, PR #181).
> Worktree `/Users/rafaelmelgaco/DeskcommCRM-tres-papeis`. Spec:
> [`docs/specs/17-spec-conversation-becomes-lead.md`](../../docs/specs/17-spec-conversation-becomes-lead.md).
> Predecessor: [`HANDOFF-tres-papeis.md`](HANDOFF-tres-papeis.md) — the working rules at the end
> from that file are still valid here.

---

## Status per step

| # | step | status |
|---|---|---|
| 1 | **conversation becomes lead** | ✅ **complete** — code, invariants, screen test and 5 sabotages |
| 2 | contact is no longer anonymous | ✅ **complete** — 3 live bugs, @lid phone number, unique label, card title and end-to-end confirmation queue |
| 3 | scope per pipeline | ✅ schema, gate, screen, warning in the Center and screen test |
| 4 | translation of steps with surface | ✅ the gap appears next to the marking, and only where it costs |
| 5 | the loop (undo becomes a sign) | ✅ detected, recorded on the timeline and aggregated by stage |

---

## Step 1 — what entered (`ab36fe88`)

| file | paper |
|---|---|
| `lib/leads/nascimento-do-lead.ts` | the rule: where the lead is born and when it is **not** born |
| `lib/waha/ingest.ts` | the connection between STOP and dispatch |
| `lib/leads/activity-vocabulary.ts` | `lead_created` → "Entered at WhatsApp" |
| `tests/pg-como-supabase.ts` | adapter that allows running Supabase code against Postgres of `test:db` |
| `tests/invariants/nascimento-do-lead.test.ts` | 12 cases |
| `tests/invariants/pg-como-supabase.test.ts` | 6 cases — **the instrument measured before measuring** |

### Ingest position is the rule, not detail

`ingest.ts` → `markConversation` → **STOP** (writes `is_blocked`) → audit → **birth** → dispatch.

- **After STOP:** whoever just asked to leave doesn't become an opportunity. The function rereads the contact,
  so order is what guarantees this.
- **Before dispatch:** the agent's turn resolves the contact's active lead. Create later would do the
  first turn run without lead — the hole this piece exists to close.
- **Group (`@g.us`)** doesn't even get here: `ingest.ts:374` already returns first.

---

## What was measured

### The defect, in production (2026-08-06)

| measure | value |
|---|---:|
| conversations × leads | 32×15 |
| leads **no linked contact** | 13 / 15 · 87% |
| code that inserts into `crm_leads` from conversation | **none** |

### The suite

`pnpm test:db` — **73 files / 495 green tests** (the 2 new files are +18 cases).
`pnpm typecheck` and `pnpm lint` reset (185 pre-existing warnings, 0 errors).

### The sabotages — prediction declared BEFORE running

| # | what was broken | predicted | measured | which |
|---|---|---:|---:|---|
| S1 | filter `status='open'` of existing lead | 1 | **1** | "after CLOSED … new demand opens" |
| S2 | filters `is_won`/`is_lost` for step selection | 2 | **2** | "sem_etapa" and "'Gain' at position 0" |
| S3 | refusal due to blocked contact | 1 | **1** | "those who asked to leave don't become an opportunity" |
| S4 | `.eq()` of the **adapter** became no-op | ≥10 (≥2 on instrument) | **12** (3 on instrument) | — |
| S5 | `funilDeEntrada` never finds the pipeline (**e2e**) | 3 | **3** | the three screen test cases |

S4 is the one that answers "what if the adapter lies?": an ignored filter drops 12 of the 18 cases, and 3
These are from testing the adapter itself.

S5 is the screen test control: the 3 cases pass in ~2s each, and green too fast deserves it
distrust. With the birth turned off, they take 22s, 30s and 22s — the timeout time — and
disapprove. The spec measures the card being born, not anything else that was already on the screen.

### A dead instrument on the way, registered

The first round of S1 called `bash scripts/test-db.sh` directly — `vitest` was not in the PATH, the
script died with 127, and the `grep` on the output returned **empty**. Empty and "no test failed"
they have the same face. It only appeared because the exit code was checked separately from the count.

---

## Screen proof

`tests/e2e/conversa-vira-lead.spec.ts` — **3/3 green**. The message comes through
`POST /api/v1/webhooks/waha/[token]`, the same route that WAHA calls, **no signature header**
(which is how the real WAHA Core arrives). No direct `insert` in `crm_leads`: insert by hand lies
about the origin and would only prove that the screen draws a line that someone put on the bench.

| # | what proves |
|---|---|
| 1 | card in the input pipeline board, with the NAME of the person who wrote it — and zero `@c.us`/`@lid` on the screen |
| 2 | the timeline says **"Joined at WhatsApp"** |
| 3 | the second message from the same contact **doesn't** open a second card |

Evidence: [`evidence/spec-17/card-nascido-of-the-conversation.png`](evidence/spec-17/card-nascido-of-the-conversation.png).
Recorded in the CI (`e2e.yml`, part 1) and on the journey map (J4.22–J4.25).

Ambiente: Supabase location (`.env.e2e`, 127.0.0.1:54321) + `next build` + `next start`. **Without
`.env.local` in this worktree** — no risk of writing in production.

---

## Step 2 — the contact is no longer anonymous

Step 2 **was not what the spec said**, and the measurements changed the job three times.

### What the production responded (31 active contacts, reading on 2026-08-06)

| measure | value | what does this bring down |
|---|---:|---|
| no phone | 22/31 · **71%** | all with identity `lid:` |
| no email | 25/31 · 81% | |
| `display_name` technical | **3**/31 | and the three with `notify_name` EMPTY — **there is no name to retrieve** |
| client messages WITH name in payload | **269 of 271 · 99.3%** | the name is **not** the problem |
| payloads `@lid` that bring the PHONE | **76 of 76 · 100%** | the phone always arrived |

### Slice A — three live bugs, one class (`10a3560f`, `39a7f8f2`)

Postgres refuses assignment to column `GENERATED ALWAYS … STORED` (428C9) and **aborts the statement
entire**. Three instances, each proven against real Postgres with positive control:

| where | what broke |
|---|---|
| `contacts/_handler.ts` | **save a contact's email using the screen → 500.** It's the "does not register their number and email" in the report |
| `lgpd/anonymize/route.ts` | **anonymization LGPD did not occur** — holder's right, with legal deadline |
| `waha/ingest.ts` | fim do warm-up abortava o UPDATE e levava junto o `status` do canal |

What really enters is the **gate**: `colunas-geradas-nao-sao-escritas.test.ts` QUESTION to Postgres
which columns are generated and scans `app/`, `lib/`, `scripts/`. The detector cost two versions — the
first reported 11 false positives (type declaration, HTTP response assembly), and gate that
screams where there is no defect, it is a gate that someone turns off.

Screenshot: [`evidence/spec-17/contact-with-email-saved.png`](evidence/spec-17/contact-with-email-saved.png)
(`contato-salva-email.spec.ts`, J4.26–J4.27).

### Slice B — the phone that always arrived (migration 0122)

```
"_data": { "key": {
    "remoteJid":    "550000000000000@lid",
    "remoteJidAlt": "5500000000000@s.whatsapp.net",
    "addressingMode": "lid" } }
```

The answer was in `webhook_events_log`, not in the documentation. **Inbound 56/56 and outbound 20/20**
bring the number — and in outbound the `remoteJid` is the recipient's chat, so the phone number is from
customer, not the store (only the **name** remains blocked there, because the `pushName` of `fromMe` is from the
operador).

**Recording the phone, however, would break the CRM.** `wa_identity` is generated with the phone in front of the
lid: filling in `phone_number` in a contact born `lid` changes the identity of `lid:X` to `phone:+Y`,
`on conflict` stops getting married and **a duplicate contact is born** — the defect that 0027 killed. Hence
`contacts.wa_lid`: WhatsApp correlation that does not depend on the phone, with unique index and dedup
self-healing BEFORE the constraint.

**And the sending channel does not change.** `resolveWahaChatId` preferred telephone; with the number engraved, all
live conversation `@lid` would go out as `@c.us` — which is for contact in privacy mode
is often not addressable. The symptom would be worse than an error: message marked as sent and
unresponsive customer. `lid` took the lead, and the **same reasoning was in a fourth
instance** (`session-reconciler.ts`), which resends what was stuck — diverging there would cause the redrive
send to a different address than the original shipping address.

`fn_upsert_wa_contact` gained the 7th parameter and changed the rule: before it only changed `display_name` in the
conflict, with `coalesce` — bad name froze forever and nothing discovered later entered. Now
**completes what is missing and never overwrites**, and finds it again by email *or* by phone (that's what
prevents the already imported client from becoming a second contact when writing to WhatsApp).

### What the mapping disproved

- **`Contato 543134@lid` is legacy, not live bug.** No code in HEAD produces the string; the producer
died at commit `c890b403`. There are 3 waste lines — backfill, not emitter repair.
- **`pushName` is not at the root of the payload.** The hypothesis that WAHA sent the name in a field that
the code ignored was "candidate cause #1" — and it's false: the name comes in `_data.pushName`, where the
code already looks, in 341 of 343 payloads.
- **The regex `^Contato ` collides with `Contato Anonimizado #…`**, which the LGPD route writes on purpose. THE
backfill takes `and is_anonymized = false` — without it, it would revert anonymizations (rule L-04,
exception "None"). It has its own test case.

### The sabotages of Slice B — prediction declared before running

| # | what was broken | predicted | measured |
|---|---|---:|---:|
| B1 | reunion by `wa_lid` | 2 | **4** |
| B2 | reunion by phone | 1 | **1** |
| B3 | phone OVERWRITE instead of completing | 1 | **1** |
| B4 | save `is_anonymized` from backfill | 1 | **0 → 1** |
| B5 | regex digit anchor | 1 | **1** |
| C1 | phone back in front of lid when shipping | 1 | **1** |
| C2 | extractor accepts `@lid` as telephone number | 1 | **1** |
| C3 | extractor ignores E.164 range | 1 | **1** |

**B1 failed more than expected, and the reason matters:** I had calculated that
some cases would "pass by accident" by falling into INSERT. They don’t pass — the index
single `uniq_contacts_org_wa_lid` refuses the second INSERT with the same lid, so
the function overflows. The credit went to the index, not the lookup; they both work.

**B4 failed ZERO on the first attempt — and it was the test that was wrong.** He
executed a COPY of `update` written inside the file itself, then sabotage
`baseline.sql` didn't affect him: I was testing the replica, not the artifact that the
self-hoster applies. Now the command is EXTRACTED from the baseline at test time
(with a guard that bursts if it finds zero or more than one).

That corrected, B4 **still** passed — and the second reason is another: `Contato
Anonimizado #<hex>` does not match the regex anchored in digits, that is, the regex
It alone protected me and I credited the protection to the guard. It took a case that
ISOLATE the guard (anonymized contact with name that matches the regex) so that it
become actually monitored. Two redundant mechanisms, and the test showed
to the wrong one.

### Measurements

`pnpm test:db` **75 files / 511 tests** · `pnpm test:unit` **285 / 2935** · `pnpm test:unit` 284 files · typecheck and lint zeroed.
19 new cases across `telefone-do-lid.test.ts` (database) and `telefone-alternativo-do-payload.test.ts`
(unit, with payloads TRANSCRIBED from production — no one would have invented the name `remoteJidAlt`).

### Slice C — the contact label, and the card title (`42d53ea6`, `41afbe6e`)

There were **six** copies of the string `display_name || name || phone_number || <literal>`, with **four**
different endings — and two of them (contact file, contact table) **didn’t even use the phone**:
Those who had a number and no name appeared as "No name" on one screen and with the number on another.

`lib/contacts/rotulo-do-contato.ts` is the only decision, with the rule that none of the six had:
**technical identifier is not a person's name**. And the commit brings the **gate** along — one case sweeps
`app/`, `lib/` and `components/` behind the chain signature so that the seventh copy fails
instead of being born with a final fifth.

This unlocked a defect from step 1: the card title came from PAYLOAD. How WAHA sends inbound
without `pushName` (2 of 271) and ALL ack like this, a known customer opened the card "New contact via
WhatsApp". Now it comes from the registration, for the same function as the screens — title and inbox cannot differ.

And the comment that was on that line **lies**: it said that "the caller guarantees" that the name is not
technician, and the caller passed the raw payload. Typecheck and green tests with the false claim
versioned.

### Slice D — the commit queue (spec 17 §4b)

**Two decisions by Rafael**, recorded in the spec before coding: (a) the data that the client says will
for a QUEUE, a human confirms; (b) the legal basis was at my discretion.

**I chose to apply, not invent.** Rule **L-05** already names the purposes (`marketing` /
`transactional` / `profiling`) and the field `consent.<finalidade>.granted_at`, and its exception already covers the
transaction initiated by the customer himself. And the jsonb format also already existed:
`export-collector.ts:197` **read** `{escopo:{granted,granted_at,source}}` — the reader was there and the
writer has never been written.

#### D1 — the prerequisite, which was already a defect (`84cd750e`)

| rule | what the code did | now |
|---|---|---|
| **L-05** | `patch.consent = input.consent` — the WHOLE object | merge by purpose: recording `transactional` stopped deleting `marketing` |
| **L-06** (exception "None") | audit only recorded the NAMES of the fields | `old_`/`new_` of the sensitive fields, spelling of `team.role_changed`, which already has a guard |

Loss of consent is no mistake — it’s the legal basis for future submissions disappearing into silence. And without the
previous value, a joking email deletes the correct one with no return, which is the risk that the queue
exists to contain.

**Adapter `pg-como-supabase` won `update` and `rpc`** — and won because it **POPPED** when being
called, instead of returning empty. If it had been returned empty, the 7 new cases would be green
measuring nothing.

**`from/to` is not measured against Postgres, and this is stated:** `audit()` creates its own client
admin and the test config points to unreachable port on purpose. I discovered why the control
positive ("the table RECEIVES the row") failed along with the others — it separated "the field is not
there" from "the LINE is not there". The coverage went to a unit that spies on the call.

| # | sabotage | predicted | measured |
|---|---|---:|---:|
| S1 | consent replaces again | 2 | **1** (the "update" case does not isolate the merge) |
| S2 | audit without the before/after pair | 3 | **4** |
| S3 | `update` of the adapter becomes no-op | ≥3 | **0 → 6** (invalid filter returned "No test files found") |

#### D2..D6 — built

| # | piece | commit |
|---|---|---|
| D2 | table `contact_field_proposals` (0123) | `03d06e09` |
| D3 | catalog tool `crm_propose_contact_field` | `a299c792` |
| D4+D5 | decision route + the screen in the contact form | `0b69c542` |
| D6 | due date (0124 + scheduled cron) | this |

**The queue closes the cycle:** the AI listens and proposes, the person sees the excerpt of the conversation and decides, the data enters
in registration with a legal basis (`transactional`, L-05) and audit on both sides (L-06), and what no one
decides **wins** — because a deadline that no one covers is worse than no deadline: it promises a limit that doesn’t
exists and the pending issue becomes a permanent badge, which simulates attention and postpones the decision.

Screenshot: [`evidence/spec-17/proposal-confirmed.png`](evidence/spec-17/proposal-confirmed.png)
(`confirmar-dado-do-contato.spec.ts`, J4.28–J4.30).

**e2e went through the wrong reason in the first version**, and only the evidence stuck: `getByText(email)`
matched the EXCERPT of the conversation (which contains the email itself), so it turned green without the data having
reached the record. I discovered **looking at the image**, which showed the EMAIL field empty while the test
it said green.

**The due date has its OWN cron, and does not piggyback on `risk-watcher`.** The temptation was to hang on to what already
scans organizations in the same tick — but it lists who has an OPEN LEAD, and an organization may have
pending proposal with no business in the pipeline. In these cases, the proposal would never win, and "nothing won"
has the same "nothing won yet" look. The gate `cron-routes-scheduled` guarantees that the route was born
agendada: `risk-watcher`'s comment tells what happened without this — a route with test and doc
that no one called for months.

**The test adapter grew by PRESSURE, three times.** `update`, `rpc`, `lt`/`gt` and
`insert().select().maybeSingle()` only exist because `naoImplementado` POPED when the real code
called them. If it had returned empty, 7 expiration cases would have turned green measuring nothing —
"no proposals won" is the natural result of an empty list.

#### Expiration sabotage — prediction declared before running

| # | what was broken | predicted | measured |
|---|---|---:|---:|
| V1 | deadline filter (`expires_at < agora`) | 1 | **3** |
| V2 | `decided_at` stamp when winning | 1 | **4** |
| V3 | reuse of the open notice in the Center | 2 | **1** |

**I changed the first two to LESS, and the reason is the same in both: cascading.** Without the filter
deadline, everything expires and the batch count breaks together; without the stamp, CHECK `decisao_datada` refuses
the UPDATE and NADA wins, dropping all cases that depend on something having won. Predict the
counting serves precisely that purpose — each divergence taught where the mechanisms are supported.

#### What was left OUTSIDE of slice D



The drawing has exited the mapping and **copies the shape of `crm_lead_reactivations`**, which is already a queue of
proposal with deadline, dated decision, decision maker and idempotence by partial index:

| # | piece | note |
|---|---|---|
| D2 | table `contact_field_proposals` (migration **0123**) | partial unique index `where status='pending'` provides idempotency — the tenth proposal for the same email hits 23505 in the database, not a race-prone check |
| D3 | **catalogue tool** `crm_propose_contact_field` | **cannot be native:** the Operator has ZERO native tools and only calls the model if `mcp !== null`; native would not enter the configuration screen, audit `mcp.tool_called` nor telemetry |
| D4 | confirm/reject route | records calling the **contact handler**, which already bars anonymized contact with 403 — L-04 is free |
| D5 | the screen where the human confirms | + kind in the Central only for the aggregate **expiration** |

It also needs to enter the `fn_lgpd_cascade_redact_contact` cascade, in the same commit as creation.

---

## Step 3 — the agent only writes to the marked funnels

### What was measured (production, 2026-08-07)

A **single organization** with **4 funnels and 5 different business agents** — a sales SDR,
two product support staff and a clinic attendant. Funnels: `Pedidos` (default),
`Comercial - Andrea`, `Comercial - Julia`, `Suporte - IA`. Any one of the five achieved any
one of four.

And not just "move card": `crm_close_demand` gives the deal for win/loss (takes it off the radar and
charges) and `crm_manage_tags` marks the other person's card. A scope that only covered movement
would protect the least important.

**It hasn't happened yet:** AI only touched the standard pipeline (4 records) and no business has AI as its
owner. Open door that no one went through — the best time to close it, with no dirty state to migrate.

### 🔴 What appeared on the way: leak BETWEEN ORGANIZATIONS

Mapping the paths, I found three holes **worse** than the pipeline scope (`a687a97c`, `db0e70eb`):

| tool | what he did |
|---|---|
| see business | **read** another client's business |
| edit business | **rewrote** another client's business (the test proved it by the title) |
| list deals | handed the model deals for **all** customers in the database |

CLAUDE.md anti-pattern 10: MCP injects service-role, which bypasses RLS, and handlers do not
filtered `organization_id`. Aggravation in the edition: the audit was recorded **in the victim's log**.

**Reading the code wasn't enough** — counting mentions of `organization_id` returns 5 to a handler that
I didn't use it in any filter. Just measuring behavior with two tenants did the trick.

**And my own test lied green, in two layers:** `.catch(() => null)` turned exception into
empty list, and I read `r.data` when the field is `r.leads`. "It didn't leak" was true even if it was leaking.

### The drawing

| decision | why |
|---|---|
| column at `ai_agent_versions` | permission goes up along with the rest when someone PUBLISHES; outside the draft→publish cycle, the reach would change without anyone publishing anything |
| born closed by TWO origins | `default '{}'` for the new agent, `?? []` for the clone without migration |
| **backfill derived from history** | Without it, on the day of deployment, every agent would stop touching cards at once. Measured: only 1 of 8 has a history |
| gate in a PURE function, called where it is known that it is the agent | handlers are shared with the HTTP route and with automations, where the pipeline was chosen by a human on purpose |
| unclassified writing is **refused** | prevents tool #22 from spawning outside the gate; with vacuum test + positive control |
| query error becomes `indisponivel`, never "out of scope" | translating a database failure into a permission denial would teach the model that the card is not its own — and it would stop trying forever |

**Mandatory repair that came with it:** `fn_ai_agent_version_content_immutable` stopped in the field
`followup` and ignored the **nine** subsequent columns — all editable in a PUBLISHED version, without
become a new, trackless version. Adding a PERMISSION to that list without fixing it would be
own lack of scope, with the appearance of control.

### Sabotage

| # | what was broken | predicted | measured |
|---|---|---:|---:|
| X1 | org filter on `getLeadHandler` | 1 | **1** |
| X2 | org filter in UPDATE (keeping the SELECT one) | 0 | **0** — declared: it is defense in depth, not monitored |
| X3 | the two update filters | 1 | **1** |
| X4 | org filter on listing | 1 | **1** |
| S1 | empty scope becomes ALL | 3+ | **3** |
| S2 | add input pipeline warning | 1 | **1** |
| S3 | emptiness releases the unknown | 1 | **1** |

---

## Steps 4 and 5 — the gap surface and the loop

### Step 4 — the translation gap appears WHERE IT COSTS

Measured: 6 of 36 stages translated, and **three of the four pipelines with ZERO**. In those pipelines, the assistant does not know
where to move, and the only way to find out was to enter pipeline by pipeline on the configuration screen.

**Step 3 created the right place for this charge.** pipeline MARKED without translation is a promise that is not
is fulfilled — the owner scheduled it thinking that the assistant was going to organize it. The gap appears next to
appointment, at the time of decision. And **just there**: pipeline out of scope with the same gap remains
quiet, because no one promised anything about it.

Two distinctions that avoid constant alarm: **mute ≠ incomplete** (with 3 of 5 it cycles through
part; with 0 it doesn't move anything, ever) and `won`/`lost` outside the account (they have their own column — charge them
would inflate the gap with a pending issue that does not exist, and a bar that never reaches 100% is learned to
ignore).

### Step 5 — the loop (invariant 7)

Steps 3 and 4 gave limits and visibility. None respond **what changes when the assistant
makes mistakes** — without this the product has a path and no cycle: the AI makes mistakes like tomorrow and someone corrects it
new, forever and silently.

A human moving a card that the AI moved **last** becomes its own activity
(`agent_move_corrected`), with two types that count: **return** (returned to where it was — the
stronger signal) and **redirection** ("it wasn't there", which ignoring would lose half the signal).

Half of the test cases exist for the OPPOSITE risk: if the previous movement was by another human,
moving the card is normal team work. Counting this as "the AI got it wrong" would inflate the number with
noise — and an indicator that rises without cause is learned to ignore.

And the aggregate responds "so what?" (invariant 5): not "12 corrections", but "12 in Qualifying, 11 of them
returns" — which says that the assistant qualifies too early, and the owner knows what to adjust.

### The screenshot of steps 3 and 4 (DoD 12) — taken on 2026-08-08

`tests/e2e/escopo-de-funil-do-agente.spec.ts`, 2/2 green, and **in workflow list** (`e2e.yml`
line 243) — new proof outside the gate would be to repeat the defect that the Operator spec records.

The marking appears closed and the screen **explains** instead of leaving it blank:
[`evidence/spec-17/scope-closed-is-created.png`](evidence/spec-17/scope-closed-is-created.png). After
mark, save and **reload**, it survives — and the pipeline marked without translation shows the charge for
step 4 next to the name:
[`evidence/spec-17/scope-survives-on-reload.png`](evidence/spec-17/scope-survives-on-reload.png).

**What the two CI failures were, and what they taught.** Neither product era:

1. `getByRole("button", {name: /operação/i})` never resolves — the button says **"Organizes the system"**.
   The screen speaks the business owner’s language; the label is not the internal name of the paper.
2. The spec logged in as **manager**, and only admin edits agent (`readOnly` in `page.tsx`). The symptom was
   `check()` overflowing in an input that exists — reads as a UI bug and is a working permission.

And three test infrastructure defects, fixed in the class:

| # | what | why it mattered |
|---|---|---|
| 1 | `semearCredenciais()` rewrites the WHOLE `.e2e-creds.json` | it is called INSIDE the login (TOTP rotated), so it dropped the fixture in the middle of execution: the error appeared as "run the seed before" right after a seed that printed ✅. Affected the 4 specs that use the helper |
| 2 | `seed-e2e-capacidades` ordered the prerequisite to run | within an execution of Playwright no one can "run before" anything — now it runs |
| 3 | The seed reset `tool_ids` and not `pipeline_ids` | same defect that the comment in the file itself documents from issue #162: the 2nd execution measured the rest of the 1st |

**Sabotage.** I removed `pipeline_ids` from the read copy (`page.tsx`) and predicted 1 gate failure
of columns: measured **1 failed | 3 passed**. **Not measured:** e2e case 2 sabotage (removal of
ALL copies, which only the screen captures) — login with MFA does not close the 30 s window with the machine running
load 27, and the column gate only covers partial removal.

**Incidental finding:** the local database was out of date; the symptom was `PGRST204` in a seed. Reapply
`supabase/baseline.sql` in an existing database ran with **0 errors** — which is the `update.sh` path of
clone, unintentionally proven.

---

## The epic, on a table

| step | what has changed for those who use it |
|---|---|
| 1 | whoever writes to WhatsApp **appears in the pipeline** — before, conversations outside the CRM were not charged for by anyone |
| 2 | the contact has a **phone number** (the data always arrived and was discarded), and saving the email via the screen **works** |
| 3 | each assistant only touches **his funnels** — 5 different business agents shared 4 funnels |
| 4 | pipeline that the assistant **does not know how to navigate** is marked where the decision is made |
| 5 | when someone **undo** what the AI did, it becomes a signal — the cycle closes |

### Defects found along the way (not in the spec)

| # | defect | gravity |
|---|---|---|
| 1 | **an agent from one organization read and rewrote business from another** (3 holes) | 🔴 leak between customers |
| 2 | save contact email via screen returned 500 | 🔴 item #1 from the original report |
| 3 | **anonymization LGPD did not happen** | 🔴 right of the holder, with legal deadline |
| 4 | end of the warm-up aborted the UPDATE and froze the channel state | 🟠 |
| 5 | consent was lost when recording a purpose (deleting the others) | 🟠 |
| 6 | audit did not record previous value (requirement with exception "None") | 🟠 |
| 7 | nine editable agent configurations in published, untracked version | 🟠 |
| 8 | organization and agent that already served **could not be deleted** | 🟠 |
| 9 | `GET` with invalid id returns 500 with the raw message from Postgres | 🟡 declared, not fixed |
| 10 | the same route has two response contracts | 🟡 declared, not fixed |

---

## 🔧 INFRASTRUCTURE BLOCKING (not code)

**Docker daemon stopped responding mid-session.** Symptoms measured:

- `test:db`'s ephemeral container rises and falls immediately;
- `docker version` does not return within 20s;
- local Postgres accepts TCP connection (port 54322 open) but **does not complete** connection;
- `curl` at Supabase location (54321) returns HTTP 000.

**Consequence:** `pnpm test:db` and all screenshots became unavailable from then on. What
continues measured: `typecheck`, `lint` and `pnpm test:unit`.

**What was pending at the time — and how it closed (2026-08-08, Docker back):**

| # | what | outcome |
|---|---|---|
| 1 | `veto-de-escopo-aparece.test.ts` (new invariant, never run) | ✅ green in the suite |
| 2 | `escopo-de-funil-schema.test.ts` under full suite | ✅ green in the suite |
| 3 | Screenshot of steps 3, 4 and 5 | ✅ steps 3 and 4 (spec above, 2 pieces of evidence). **Step 5 continues without screen** — human correction is measured by invariant, not by journey |
| 4 | `pnpm test:db` complete after 0125 | ✅ **81 files, 574 passed \| 1 skipped**, exit 0, measured in `ac7f36d6` with clean tree |

### Still open in step 3

| # | what | why |
|---|---|---|
| 1 | The warning in Central when the AI is vetoed | `fora_do_escopo` **cannot** enter `MIRROR_WARN_ONLY`: it would be 100% of movements vetoed silently on day 1, and the owner would read it as "the AI broke" |
| 2 | ~~Screen Proof (DoD 12)~~ | ✅ **closed on 2026-08-08**: `escopo-de-funil-do-agente.spec.ts` does save → reload → check, and it's on `e2e.yml`'s list. (The Operator spec, this one, remains outside of any CI) |
| 3 | Scope only applies to WRITING | declared, not forgotten: the discovery surface remains open (the model reads the org's business). Filtering reading is another day, after measuring what breaks in the context of the shift |
| 4 | Tagged pipeline that is ARCHIVED | `uuid[]` has no cascade; the screen doesn't show archived, so the marking may lie about how many funnels are worth |

### Still open in step 2

| # | what | why |
|---|---|---|
| 1 | **The Hand of the Operator** (save email/name mentioned in the conversation) | **2 decisions are Rafael's:** (a) overwriting policy — a joking email replaces the correct one, and the current audit only records the NAMES of the fields, not from/to, which rule L-06 requires; (b) legal basis — none of the repo code writes `consent.<finalidade>`, and `lgpd.consent_changed` is declared and never issued |
| 2 | No turns with real WAHA since 0122 | the phone was proved by the recorded payload and database, not by a new end-to-end message |
| 3 | `GET /api/v1/contacts/<id-invalido>` returns **500 with Postgres**'s raw message | gift find; is not a ride on this step |
| 4 | The same route has **two contracts**: POST returns `{data:{contact}}`, GET returns `{data}` | ditto — standardizing is changing public contracts |

### My mistake, repeated and registered

In the Slice C sabotage battery I wrote a shell helper with `git checkout <arquivo>` at the end and
I called him several times. The checkout was **hidden inside the function** and deleted a change that I
I had just written and not yet committed. I already remember this — I reoffended because the
memory spoke of the command, and what caught me was the FORMAT (the command within a repeated helper).

The sign was that the next sabotage failed to apply and the tests failed **with the code
restored**. If only the counts were read, the T1 failures would have been recorded as evidence — and
they came from unlit work, not from sabotage. The memory was rewritten with this detail.

---

## 🔎 Finding that changes product (outside the scope of step 1)

**Every organization is born with the e-commerce "Orders" pipeline, with 8 hardcoded steps** —
`fn_seed_default_pipeline_for_org` at baseline: *Cart abandoned · Awaiting payment · Paid ·
In separation · Shipped · Delivered · After-sales · Canceled*.

As the entry pipeline is `is_default`, **in a newly installed clinic or real estate agency the lead is born
in "Abandoned cart"**. Before step 1, this was invisible (no lead was born alone); now
it is the first thing the owner sees in the kanban.

It wasn't changed here: changing the seed changes the behavior of every clone and it's a product decision, no
consequence of this step. It is direct input from **step 4** (the surface needs to show where the
contacts enter and allow switching) and item candidate own: a neutral input pipeline, or the
onboarding asking the niche.

---

## Left behind (declared, not hidden)

| # | what | why | where it closes |
|---|---|---|---|
| 1 | Adapter does not play **RLS** | connects as `postgres`; isolation is measured by the restricted role invariants | declared in the file header |
| 2 | No **agent shift** observed with the lead already born | requires WAHA + live workers; Screen Proof Covers Ingestion, Not Shift | step 3 |
| 3 | Seeded pipeline is for e-commerce (above) | product decision | step 4 |
| 4 | `sem_funil_de_entrada` and `sem_etapa` only saw **log** | there is no warning in the Center for those who configure | step 4 (surface) |
| 5 | Lead is born **without owner** (`owner_kind` null) | attribution has its own rule (gov-loop) and mixing the two here would be deciding over it | to be decided in step 3 |
