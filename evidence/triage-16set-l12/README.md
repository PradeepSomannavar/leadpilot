# On-screen test of batch 12 of the sorting — 16/Sep/2026

Integration `integracao/triagem-15set-l12`, tested on SHA
**`778d1dcb27bff20fd465659b12de339ae419a0ca`** (`778d1dcb2`, "Merge
sorting/lot-12-g5: repairs to group G5 in lot 12"), in its own worktree
`qa/lote-12`. Sixteen PRs in lot; What follows says, item by item, what was
PROVEN by the screen, what FAILED and what remained UNMEASURED — and why.

## Environment, as close as possible to a newly installed VPS
## Environment, as close as possible to a newly installed VPS

- Worktree own `qa/lote-12` on `/Users/rafaelmelgaco/wt/qa-l12`, created by
  `origin/integracao/triagem-15set-l12`. Checking out work from another session
  was not touched.
- Supabase local **Postgres 17.6**, own project `qa-l12` (ports **6232x**),
  CLI 2.95.4. Bank assembled **only by `supabase/baseline.sql`** — the folder
  `supabase/migrations/` got out of the way before `supabase start`, as the CI
  does, and returned to its place in the end.
- **`psql -v ON_ERROR_STOP=1 -f supabase/baseline.sql` → exit 0, zero line
  ERROR/FATAL, in 7 min 48 s** (the machine was at load 80; on an idle VPS it is
  minute order). 129 tables in `public` after it.
- Cipher key seeded at `private.app_secrets` (`nuvemshop_oauth_key`, 64
  chars), like `ensure_encryption_key` of `hostgator-setup-kit/_common.sh`.
- Owner created by `scripts/bootstrap-owner.ts` (`dona.l12@qa.local`, org
  "Clinica Bem Viver"). Batch journeys run in the test organization that
  `scripts/seed-e2e-credentials.ts` sows, because four of them need the
  role matrix (`admin`, `manager`, `agent`, `viewer`) — it's the same path
  from CI job `e2e`.
- **Without WhatsApp, without AI key, without Resend, without Google, without Redis.**
  server announces this at boot: *"No AI key configured... the agent will
  skip every answer with reason='ai_gateway_key_missing'"*. It is the state of a
  first deploy, on purpose.
- `.env.e2e` handwritten for THIS stack. The `scripts/generate-e2e-env.sh` does not
  serviria: it records `SUPABASE_DB_URL=…@127.0.0.1:54322`, which is the database
  another session.
- `pnpm e2e:build` → **exit 0**, with positive control from the script itself:
  *"OK (control): localhost (127.0.0.1:62321) IS in the bundle — grep is
  alive."* `next start` on port **3052**.

### Three things about the environment that are worth repeating (none are from the lot)

1. **`drop schema public cascade` drops the extensions together.** The first
   baseline application died in half (the background `psql` was killed by the
   harness), and clearing to start over took `vector`, `citext` and `pg_trgm`, which
   live in `public`. The next baseline stopped at
   `ERROR: type public.vector does not exist` — the baseline **does not create** the
   extensions (it's a `pg_dump --schema-only`); whoever creates them is the prelude to the
   `scripts/test-db.sh` (lines 204-212). Recreating them before did the trick.
2. **The machine was saturated** (load 80-120, 33 containers from other sessions,
   3.3 GiB ceiling at Docker). The effect is not "slow": this stack's PostgREST
lost connection with Postgres and responded **503 `PGRST002`** for ~5 s
while reloading the schema cache, and GoTrue returned `login_failed` with
`could not translate host name`. This drops fixture preparation and makes the
session measure the NEIGHBOR instead of the batch. The solution was **reshipment in preparation and
login** (no batch assertions go through there) and stop the containers
that were not used (`studio`, `pg_meta`, `inbucket`, `realtime`).
**Stated consequence: nothing here exercises Realtime.**
3. **The `webServer` of Playwright has a 120 s ceiling and they weren't enough.** The
`next start` took more than that to answer the door and the entire run
died before the first test (`Timed out waiting 120000ms from
   config.webServer`). For this session the ceiling turned
`Number(process.env.E2E_WEBSERVER_TIMEOUT_MS ?? 120_000)` — **reverted from before
from commit**, and `git status` from `playwright.config.ts` is clean.

**All raw measurements for this session are `medicoes.txt`**, in the order in which
that were made: HTTP status, request and response body, reading in the
Postgres, `scrollWidth`/`clientWidth`, computed opacity. No statement
of this document comes from looking at the image — the image is the ballast, the number is the ruler.

---

## The pipeline chart — #935/#938, #948, #911, #919

### #938 — marking as lost via the card MENU offers the pipeline reasons

Own pipeline with `settings.lost_reasons = ["Sem orçamento","Fora do perfil"]` —
none of them canonical, which is what distinguishes them from the product standard.

- `938-01-menu-reasons-of-pipeline.png` — the "Mark as lost" window opens
through the card menu. The `value` of the radios, read by tool:
`["Sem orçamento","Fora do perfil","other"]`. The product pattern does not remain:
"Payment Failed" has count **0** on the screen.
- `938-02-menu-card-lost.png` — after choosing "No quote" and
  confirmar: `POST /leads/{id}/lose` = **200**, and the bank immediately says
`{"status":"lost","lost_reason":"Sem orçamento"}`.

### #938 — "Other" with and without detail

- `938-03-other-text-rejected.png` — "Another reason" with free text
*"Change your mind"*: the screen refuses **before the click**, with
*"This loss reason is not in the list for this pipeline — choose one of the reasons
  configurados."* e `Confirmar` **desabilitado** (`isEnabled() === false`). A
window still says where to register: *"To use a reason that is not here,
register in Settings › Funnels."* — without this phrase "Other" would be a dead end
exit.
- `938-04-empty-other-recorded.png` — "Other" **no** detail: `Confirmar`
  enabled (`isEnabled() === true`), `POST` = **200**, database
`{"status":"lost","lost_reason":"other"}`. It is the escape that the trigger accepts in
any pipeline, and it is deliberate: registering a new reason is admin-only.

### #935 — the other two paths REFUSE, and do not move anything

- `935-05-drag-rejected-with-notice.png` — drag (via the keyboard
  `@hello-pangea/dnd`, the **same `onDragEnd` as the mouse**) from the "Input" column
  for "Lost": `POST /leads/{id}/move` = **422**
  `{"error":{"code":"lost_reason_required","message":"Informe o motivo da perda."}}`.
  The card **returns** to "Input" on the screen and the bank remains intact
  (`status=open`, `stage_id` = the origin, `lost_reason=null`).
- `935-06-batch-two-selected.png` and `935-07-batch-rejected.png` — two cards
  selected (`data-lote-selecionados="2"`), "Move to… › Lost":
  `POST /leads/bulk` = **422** and refusal **names the two offending cards** in
  `details.lead_ids`. Both follow `open` in the originating step — the transaction does not
  was attempted.

> **Measurement reservation, and it belongs to the product, not the test.** The warning that the operator
> read both ways, just *"Inform the reason for the loss."* (more `ID: <requestId>`
> as description). The fragment `.changes/etapa-de-perda-exige-motivo.md` promises
> *"the business refusal, **with what to do**"* and, in his prose, he says that the
> path is *"use 'Mark as lost' in the card menu"*. **This second
> piece is not on the screen.** Whoever dragged the card sees the refusal and does not receive the
> path. Reported, not fixed: the text is from the server and serves all three
> paths (drag, batch and agent), the toast description slot is already occupied
> by the request id, and deciding which of the two pieces of information remains is a decision of
> product.

### #948 — batch tag offers the tags that already exist

- `948-08-tags-existing-in-menu.png` — with two cards selected, the menu
  "Tag…" lists the tags for the leads on the board. **This is the case that J4.39 requested and
  missing**: the board has **13 distinct tags** and the menu offers **10** — the ceiling
  of `.slice(0, 10)`, measured against the actual bank account, not against a number
  handwritten.
- `948-09-typeahead-not-rouba-the-focus.png` — **proof of repair**: with `vip` in
  list, typing `verão` leaves the field with the entire **`"verão"`**
  (`inputValue() === "verão"`), and the list filters to `["verão"]`. Without repair
  the typeahead of the Radix menu took the focus to `vip` on the first key.
- `948-10-tag-applied.png` — `Enter` sends
  `{"action":"tag","lead_ids":[…2…],"params":{"add":["verão"]}}` → **200**, and the
  bank becomes `["vip","google ads","verão"]` and `["orçamento","verão"]`. **The tag
  MENU was not applied to anyone** — which was the other side of the defect.

### #911 — delete via the card menu itself, including on tap

- `911-11-delete-notice-destructive.png` — the card menu (manager) brings
  `["Editar","Responsável","Marcar como ganho","Marcar como perdido","Excluir"]`,
  and "Delete" opens the `AlertDialog` of the destructive doctrine, which names the card and the
  that goes along with it: *"The card leaves the pipeline with the activity history. The contact and
  the conversations continue. This action cannot be undone."*
- `911-12-card-deleted.png` — confirm send
  `{"action":"delete","lead_ids":[…],"params":{}}` → **200**; the card disappears from the screen
and the bank returns `[]` for that id.
- `911-13-touch-visible-button.png` and `911-14-touch-menu-with-delete.png` — in
390×844 with `hasTouch`, **without any hover**, the **COMPUTED opacity** of the
"Lead Actions" button is **`1`** (not the `className` string), and the menu brings
  "Excluir".
- `911-15-board-400px-dark.png` — o quadro em 400 px no tema escuro:
`scrollWidth=400`, `clientWidth=400` — **does not scroll horizontally**. At 390 px, the
  mesmo: `390` against `390`.

### #919 — arrastar o MESMO card duas vezes seguidas

Proven by the spec that the batch itself brought,
`tests/e2e/kanban-owner-filter.spec.ts` (block *"drag the same card twice
times in a row (#916)"*), run in this environment. It is the honest measurement because
**holds frame refetch in 15 s** (`page.route` about
`/api/v1/pipelines/<id>/board`) before the first haul: in a fast net the
refetch closes the defect window and the test remains green even with the repair
reversed. Evidence versioned by the spec itself in
`evidence/drag-two-times/`.

---

## The contact panel in Inbox — #909, #944, #946

### #909 — the button has the SAME name as the dialog it opens

`909-01-dashboard-with-button-new-lead.png` and `909-02-dialog-same-name.png` — the
row button reads **"New Lead"**; the title of the dialogue it opens reads
**"New Lead"**. Measured by the text of the two elements, not by eye.

### #944 — "Recent leads" says Funil · Stage, and the outcome is Win/Lost

`944-03-leads-recentes-pipeline-and-stage.png`. The contact has **two of the same leads
title** in different stages of the same pipeline (this was the case where it was `"open · —"`
twice) and **a third in an ARCHIVED pipeline**. The section, read by tool:

```
Leads recentes
Proposta <n>
Funil de Vendas Consultivas B2B Enterprise <n> · Fechado
Ganho · —
Proposta <n>
Funil de Vendas Consultivas B2B Enterprise <n> · Proposta enviada ao comitê
Aberto · —
```

- The archived pipeline lead **does not appear** (count 0 of its title).
- The outcome is **"Won"**, and the word "Paid" counts **0** — even though the
`crm_pipelines.vocabulary` of that pipeline, read at the bank at the same moment, will be
`{"won":"Pago","lost":"Cancelado","lead":"Cliente",…}`. **The screen ignores the
column on purpose**, and this is what prevents a newly established clinic from reading
"Paid" next to "Appointment booked".

### L12.G2.1 — `GET /api/v1/contact-tags` responds 200, not a 400 from PostgREST

This was the case that the "Lot 12 · G2" section of the journey map marked
**NOT MEASURE**, and the reason was written: `.neq("tags", "{}")` on column
`text[]` is syntax that only PostgREST decides, and the double of
`tests/unit/contact-route-tags.test.ts` defines it himself.

Measured in an organization with contacts **WITHOUT** tag and contacts **WITH** tag, by
screen (the route is only requested when the tag editor mounts it, when clicking on "Tag"):

```
L12.G2.1 · GET /api/v1/contact-tags = 200 · corpo = {"data":["obra","obra…-renomeada","reforma…","vip"]}
```

**200, with body.** The syntax is accepted.

### #946 — suggestion collapses mixed case and duplicates

`946-04-tags-suggestion.png` and `946-05-tag-recorded-normalizada.png`. Three
neighboring contacts carry `"VIP"`, `"vip "` and `"vip"`; the conversation contact now
has `"VIP"` in upper case.

- The chips offered are **all in lowercase** and **without repetition** — all three
spellings of `vip` collapse into one.
- **`+ vip` is NOT offered**, because the contact already has it — and the route knows
`vip` (she is in the body above), which separates *"does not offer"* from *"does not exist"*.
- Clicking `+ obra` writes the **standard form**: `PATCH /contacts/{id}` and the
bank now has `obra` in lower case.

### L12.G2.2 and L12.G2.3 — the fit, measured by tool

| measure | ruler | result |
|---|---|---|
| L12.G2.2 · Inbox panel at **400 px, dark theme** | `documentElement.scrollWidth` × `clientWidth` | **400 × 400** — does not scroll horizontally |
| L12.G2.3 · the "pipeline · Step" line with long pipeline name, 1440 px | `scrollWidth` × `clientWidth` do `div.line-clamp-2` | **245 × 245** — does not overflow |

`g2-06-inbox-400px-dark.png` is the photo of the first one.

---

## Tags — #955, the screen that went to the batch without anyone clicking on it

The **J24** section of the journey map notes that the Settings ›
Tags came in "without anyone clicking the buttons once." The three buttons were
clicked here, in an organization with three labeled contacts and **a
automation that writes the label**.

- `955-01-entry-point-in-settings.png` — **the door exists and is reachable by
  navigation**, not by URL: the card at `/app/settings` points to
  `/app/settings/tags` with the text "Tags · The company's tag vocabulary:
  where each is used and how to rename, merge or delete."
- `955-02-list-with-counts.png` — the list with counts. The line of
  tag `obra…` brings **2** contacts and **1** agent rule, and the line offers
  the three buttons: "Rename", "Join", "Delete".
- `955-03-rename-form.png` and `955-04-renomeada-in-screen.png` —
  **J24.1 on screen**: renaming returns **200** and, at the same time, the bank
  shows the contacts with the new name **and the automation rule too**
  (`actions:[{"type":"add_tag","config":{"tags":["obra…-renomeada"]}}]`), with
  **all** your actions preserved.
- `955-05-merge-form.png` and `955-06-juntadas.png` — **J24.2 on screen**:
  o `<select>` "Destination tag" lists existing tags; join
  returns `{"acao":"juntar","contatos":1,"alterou":true,…}` and the contact you had
  BOTH gets the destination **once** — no `{VIP, VIP}`.
- `955-07-delete-notice-of-rules.png` — **J24.4, which no one had seen**: the
  warning read by tool is

  > Delete work…-renamed from 2 contact(s), 0 lead(s) and 0 conversation(s).
  > **Attention:** 1 agent rule(s) continue to write this label. Delete
  > here does not delete the rule — the agent will recreate the label in the next
  > service.

- `955-08-deleted.png` — confirm returns **200** and the rule **continues in
  bench**, intact. The warning tells the truth.
- `955-09-viewer-rejected.png` and `955-09-agent-rejected.png` — **J24.5**:
  `viewer` and `agent` that open `/app/settings/tags` stop at
  `http://localhost:3052/403`, and the port at `/app/settings` has count **0**
  for both. There is no button that returns 403 after clicking.

> **NOT MEASURED at #955:** the panel in **Spanish** (J24.6) and the ceiling sign with
> **≥500 tags**. The first has guard in
> `tests/unit/tags-vocabulario-painel-em-espanhol.test.tsx`; the second would require
> seed 500 distinct labels, which measures the `limit 500` of the function and not the
> lot repair.

---

## Radar — #941, and the chosen name (#907) on it

`941-10-radar-without-pipeline-archived.png`. Two funnels, one **active** and one
**archived**, each with a cold open lead (`last_activity_at` of 30 days
ago), both connected to the SAME contact — which has `display_name` of WhatsApp
*"Ze do Pix …"* and `name` chosen *"Maria Escolhida …"*.

| question | measure on screen |
|---|---|
| Does the **active** pipeline lead appear? | **yes** |
| Does the **archived** pipeline lead appear? | **no** |
| Does the radar call the contact by the **chosen** name? | **yes** |
| Is WhatsApp's profile name left somewhere? | **no** (count 0) |

---

## Take the business to another pipeline — #936

**There is no button, and this is declared by the batch itself.** The fragment
`.changes/negocio-para-outro-funil.md` says: *"for now via the API (`POST
/api/v1/leads/[id]/clone`); the button on the board comes in the next slice"*. What does
screen responds, then, it's the EFFECTS — and the call leaves the **logged in browser**,
with the session cookie, which is the same path that the button will use.

- `936-01-source-before.png` — the card in the source pipeline, with
  `custom_fields = {orcamento: "R$ 42.000", bairro: "Savassi"}`.
- `POST /api/v1/leads/{id}/clone` → **201**, e o clone nasce com
  **entire** `custom_fields`: `{"bairro":"Savassi","orcamento":"R$ 42.000"}`.
- `936-02-destination-with-the-card.png` — the card in the **destination** pipeline, in the first
open stage.
- `936-03-row-of-time-of-clone.png` — the clone dossier, read by tool:

  > TIMELINE · **Came from another pipeline** · *Came from the Swap Origin pipeline …*

and the **custom fields** with the copied values, read by the `value` of the
`<input>` (`innerText` doesn't see them — label is not value).
- `936-04-row-of-time-of-source.png` — the origin is `status = "lost"`, with
the activity that names the target pipeline, and `source_metadata` holding the
pointer to where the business went. **Not a common loss.**

### The border, and a phrase that is not for laymen

Dragging a card to the OTHER pipeline step returns **422**:

```json
{"error":{"code":"pipeline_immutable_use_clone",
 "message":"Move cross-pipeline não é permitido. Use POST /api/v1/leads/[id]/clone para levar o negócio a outro funil.",
 "details":{"use":"/api/v1/leads/{id}/clone"}}}
```

**Reported, not fixed, and with the caveat that changes the reading.** The sentence is
developer jargon in a field `message` that `ApiErrorToast` shows raw
(there is no entry for this code in `COPY`, so toast falls into
`toast.error(t(err.message))`). `main` already said *"Move cross-pipeline is not
allowed. Clone the lead to the target pipeline."* — batch **kept the jargon and
added the HTTP verb and route**. But **I couldn't reach her through
canvas**: the frame draws the steps of ONE pipeline, so no dragging produces a
`stage_id` from another. In other words, today it is an API consumer message, and that is why
This remains as an observation and not a screen defect. When the button
next slice arrives, this sentence starts to be read by people.

---

## Agenda — #931/#933 and #915

### #931/#933 — the trip to Google

`931-01-calendar-without-google.png` — **in an installation without Google**, which is the state
of this environment and that of a first deployment, the screen **does not offer** the button
"Connect Google" (count **0** of `[data-testid="conectar-google"]`) and shows
the return address to log to the Google console:
`http://localhost:3052/api/v1/agenda/google/callback`. There is no button that does not take
a lugar nenhum.

**NOT MEASURED — and it's the half that interests #933:** the authorization URL with
`prompt=consent select_account` and `login_hint`. It requires `GOOGLE_CALENDAR_CLIENT_ID`
and `GOOGLE_CALENDAR_CLIENT_SECRET` configured, and seed app credentials from
Google in an installation that doesn't have any measures the configuration, not the repair.
What CRM SENDS is stuck by `tests/unit/calendar-google-connect-route.test.ts`
(over the real `Location` header) and `tests/unit/calendar-google-oauth.test.ts`;
the screen→route link, by `tests/unit/calendar-card-connection-google.test.tsx`.
**And that the Google DRAW the selector with two accounts remains a deduction** — it is the
Debt No. 1 already declared on the journey map for this group, and it still stands.

### #915 — the appointment that crosses the edge of the window

`915-04-calendar-with-block-busy.png`. Google event seeded from **yesterday
23:30 until today 00:30** (`02:30Z → 03:30Z`), with the sensitive title
`"SEGREDO <n>"`, on a connection `healthy` with synchronization coverage.

| question | measurement |
|---|---|
| Does the route return the block? | **yes** — `{"titulo":"Ocupado","origem":"google_sync","situacao":"confirmed",…}` |
| the screen says "Busy"? | **yes** |
| Does the event title reach the SCREEN? | **no** (count 0) |
| Does the event title reach ROTA? | **no** |

The body only brings `id`, `titulo: "Ocupado"`, `donoId` and both instants — never the
event content, which is #897's promise and continues to be valid after #915.

> **Note that the reading changes, and I only saw it because I measured the window together.**
> screen opens in **Week** view and asks `de=2026-09-13T03:00Z` until
> `2026-09-20T03:00Z`. The event (09/16 `02:30Z→03:30Z`) falls **entirely inside**
> this window — therefore **CROPPING was not exercised here**. What does this prove
> shows is that an event that crosses midnight **appears** and that the title
> never leaks; the fragment's promise that "the moment of beginning is never
> prior to the period" continues to be imprisoned for
> `tests/unit/calendar-slice-of-google-atravessa-the-limit.test.ts`, not for this
> screen. Exercising it would require opening the **Day** view of the next day, where the window
> has 24 hours and the edge falls in the middle of the event. **NOT MEASURED.**

---

## Contacts — #907, the edited name wins over WhatsApp's profile name

`907-05-record-with-name-of-whatsapp.png` and `907-06-record-with-name-selected.png`
and `907-07-inbox-with-name-selected.png`.

Contact born **only** with `display_name = "Ze do Pix <n>"` (the profile name of the
WhatsApp), with an open conversation. After editing **from the screen** (Edit
contact › Name › Save, `PATCH` = 200), the bank maintains BOTH columns
filled in — `{"name":"Maria Silva <n>","display_name":"Ze do Pix <n>"}` — and it is
the precedence that decides what is read:

| surface | "Maria Silva" (chosen) | "Ze do Pix" (WhatsApp) |
|---|---|---|
| contact form, after recharging | gift | absent |
| Inbox (list, header and panel) | gift | **absent nowhere** |
| `GET /api/v1/conversations` — the SAME line that the notification title reads | gift | absent |
| Radar de risco | presente | ausente |

> **About browser notification.** `useInboundMessageAlerts` mount title
> with `nomeDoContato(row)` on the line that `GET /api/v1/conversations` returns
> — the same measurement in the table. To measure the line is to measure the title; stage permission
> Chrome notification would not add any ruler, and the statement would be
> weaker, not stronger.

---

## AI Agent — #942, the tool that checks and schedules in the same call

`942-00-packages-agent.png` and `942-01-capability-in-screen-agent.png`.

**BEHAVIOR is UNMEASURED, and what was missing has a name:** the AI key. This
installation does not have `AI_GATEWAY_API_KEY`, `ANTHROPIC_API_KEY` or
`OPENROUTER_API_KEY` — on purpose, it is the status of a first deploy — and the
server announces at boot that *"the agent will skip every response with
reason='ai_gateway_key_missing'"*. Without it there is no agent shift, therefore there is no
like seeing the agent check a time slot and book it in a conversation.

What the screen responds to, and it was measured:

- The default screen path is the **package**: "Sell and move pipeline" is there, with
the explanation and the count `0 de 22 capacidades ligadas`.
- Individual ability lives behind **"Choose one by one (advanced mode)"**
— a layman needs this click to get to it.
- After it, the box **"See if the time is free and book now"** exists
(count 1), with the explanation *"Check the time the customer requested and, if
is free, already booked in the same conversation..."*, marked as
  `data-risco="atencao"`.
- In this installation it **is born disconnected** (`isChecked() === false`), and the agent
sown consumes `0 de 25` from the ceiling — therefore it is not the ceiling that holds it.
- **Power on works**, measured as `admin`: `data-marcada=nao`,
`caixa desabilitada = false`, and after clicking
`a capacidade está ligada = true`. Photo at `942-02-capability-enabled.png`.

> **The paper matters, and that's why the first measurement was wrong.** How `manager`
> same box appears and comes `disabled` — the "Agents" port is
> `minRole: "manager"`, mas `app/app/ai/agents/[id]/page.tsx:68` faz
> `readOnly = ROLE_RANK[role] < ROLE_RANK.admin`. It is written here because this
> first reading it looked like a batch defect and it was the wrong paper when measured.

---

## Scoreboard — round by round

| PR | o que o lote promete | estado | prova |
|---|---|---|---|
| **#938** | marking as lost offers the reasons FOR THE FUNIL | **PROVEN** | `938-01-menu-reasons-of-pipeline.png`, `938-02-menu-card-lost.png` |
| **#938** | "Other" with details outside the list is rejected BEFORE clicking; no detail passes | **PROVEN** | `938-03-other-text-rejected.png`, `938-04-empty-other-recorded.png` |
| **#935** | drag to loss step refuses 422 and doesn't move anything | **PROVEN** | `935-05-drag-rejected-with-notice.png` |
| **#935** | lot for loss stage refuses 422 naming the cards | **PROVEN** | `935-06-batch-two-selected.png`, `935-07-batch-rejected.png` |
| **#935** | refusal tells you **what to do** | **FAILED** (note, not fix) | the screen just says "Enter the reason for the loss."; see caveat above |
| **#919** | drag the same card twice in a row | **PROVEN** | `evidence/drag-two-times/` (spec of the batch itself, with the refetch insured) |
| **#911** | delete via card menu, with destructive warning | **PROVEN** | `911-11-delete-notice-destructive.png`, `911-12-card-deleted.png` |
| **#911** | the card menu accessible on TOUCH | **PROVEN** | `911-13-touch-visible-button.png`, `911-14-touch-menu-with-delete.png` |
| **#948** | batch tag offers existing tags (13 in frame, 10 in menu) and typeahead doesn't steal focus | **PROVEN** | `948-08-tags-existing-in-menu.png`, `948-09-typeahead-not-rouba-the-focus.png`, `948-10-tag-applied.png` |
| **#936** | the deal reaches the other pipeline with the fields, and the two timelines count | **PROVEN** (via API, on-screen effects — there is no button) | `936-01-source-before.png`, `936-02-destination-with-the-card.png`, `936-03-row-of-time-of-clone.png`, `936-04-row-of-time-of-source.png` |
| **#941** | pipeline lead-free radar archived | **PROVEN** | `941-10-radar-without-pipeline-archived.png` |
| **#909** | the button that creates the lead has the name of the dialog | **PROVEN** | `909-01-dashboard-with-button-new-lead.png`, `909-02-dialog-same-name.png` |
| **#944** | "Recent leads" says pipeline · Stage, and Gain/Lost | **PROVEN** | `944-03-leads-recentes-pipeline-and-stage.png` |
| **L12.G2.1** | `GET /api/v1/contact-tags` responds 200 | **PROVEN** (was NOT MEASURED) | body in `medicoes.txt` |
| **L12.G2.2/G2.3** | the panel fits at 400 px and the line pipeline · Step does not overflow | **PROVEN** | `g2-06-inbox-400px-dark.png` + the two rulers |
| **#946** | tag suggestion with mixed case and duplicates | **PROVEN** | `946-04-tags-suggestion.png`, `946-05-tag-recorded-normalizada.png` |
| **#955** | the tags screen: rename, join, delete | **PROVEN** (J24.1 to J24.5, on screen) | `955-01`…`955-09` |
| **#955** | the panel in Spanish (J24.6) and the ceiling warning with ≥500 tags | **NOT MEASURED** | guard at `tests/unit/tags-vocabulario-painel-em-espanhol.test.tsx` |
| **#931/#933** | installation without Google does not offer a button without destination | **PROVEN** | `931-01-calendar-without-google.png` |
| **#931/#933** | the authorization URL with `prompt=consent select_account` | **NOT MEASURED** — requires Google app credential | `tests/unit/calendar-google-connect-route.test.ts` |
| **#915** | the appointment that crosses midnight appears, and the title never comes out | **PROVEN** | `915-04-calendar-with-block-busy.png` |
| **#915** | o CUTOUT on the edge, through the screen | **NOT MEASURED** — Week view does not cross the border; see caveat | `tests/unit/calendar-slice-of-google-atravessa-the-limit.test.ts` |
| **#907** | the edited name beats that of WhatsApp on the screen, in the notification and on the radar | **PROVEN** | `907-05`…`907-07`, `941-10-radar-without-pipeline-archived.png` |
| **#942** | the ability to check and dial in the same call | **PARTIAL** — the configuration is shown on the screen; BEHAVIOR is **NOT MEASURED** due to lack of AI key | `942-00-packages-agent.png`, `942-01-capability-in-screen-agent.png` |

---

## What this session found — and what you did with each thing

### 1. Refusal of loss does not say WHERE to report the reason (in the batch · REPORTED)

**Step by step.** pipeline table › drag a card to the loss column.
**What happens.** The card returns to the original column and the warning appears
*"Enter the reason for the loss."*, with `ID: <requestId>` as description. Nothing more.
**Why is it found.** `.changes/etapa-de-perda-exige-motivo.md` says that now the
answer is *"the refusal to do business, **with what to do**"*, and the text of the fragment
completa: *"use 'Mark as lost' in the menu on the card itself, which already asks for the
reason"*. **This add-on does not exist on the screen.** Those who dragged it know that it is missing
a reason and don't know where to give it.
**Proof.** `935-05-drag-rejected-with-notice.png` and the line `#935 arrasto` of
`medicoes.txt`.
**Why didn't I fix it.** The text is from the SERVER
(`MOTIVO_DA_PERDA_OBRIGATORIO`, in `lib/leads/loss-reason.ts`) and serves the
THREE paths — drag, batch and agent — and the output path is different in
each one. The toast description slot is already occupied by the request id.
What information stays and where is **product decision**, not mechanical repair.

### 2. `Move cross-pipeline … Use POST /api/v1/leads/[id]/clone` (in batch · REPORTED with reservations)

Developer phrase in a field `message` that `ApiErrorToast` shows raw. THE
`main` already said *"Move cross-pipeline is not allowed. Clone the lead to the
target pipeline."*; the batch kept the jargon and **added the HTTP verb and the
route**. **The caveat that changes the reading:** I couldn't reach it through the screen — the
frame draws the steps of ONE pipeline, so no dragging produces `stage_id` of
other. Today it is API messaging. When the button for the next slice arrives, it passes
to be read by people.

### 3. `Display name` in English in the contact form (PRIOR to the batch · REPORTED)

**Step by step.** Contacts › open a contact › the data block.
**What you see.** Two labels side by side: **"NAME"** and **"DISPLAY NAME"** — a
second in English, raw, without going by `t()`, in a product that serves pt-BR and es.
**Proof.** `907-06-record-with-name-selected.png`; the line is in
`app/app/contacts/[id]/_client.tsx:148`.
**Because I didn't fix it.** It's the same as `main`
(`git show origin/main:app/app/contacts/[id]/_client.tsx | grep "Display name"`),
logo is prior to the batch — and it is a screen label, not a manufacturing defect.
batch behavior.

### 4. The paper that the agent screen requires to WRITE on (measured, not a defect)

The "Agents" port is `minRole: "manager"`, but
`app/app/ai/agents/[id]/page.tsx:68` faz
`readOnly = ROLE_RANK[role] < ROLE_RANK.admin`. **Measured on both papers:** as
`manager`, the new capability box appears and comes `disabled`
(`caixa desabilitada = true`), with `0 de 25` of the ceiling used — that is, it is not the
roof; as `admin` (entering through the second factor with the TOTP of the seed), the same
box is enabled and click turns it on (`está ligada = true`).

It is recorded because it was what made the first measurement of #942 appear to be defective
of the batch and it wasn't: the measurement was on the wrong paper. It is also the antidote for
whoever repeats — measuring writing ability with reading paper measures the paper.

---

## Nothing was fixed in this worktree

The three findings above either depend on product decisions, or are prior to the
batch, or they are not defect. **No product fixes came out of this session** — the
What comes out is proof, measurement and what was left out.

What changed on the disk, besides this folder: the specs `tests/e2e/qa-l12-*.spec.ts`
(the instrument of this session) and `supabase/config.toml` (project and stack ports
own, **not committed**). The `playwright.config.ts` was played during the session
to loosen `webServer`'s ceiling and **reverted before commit**.

---

## The specs of this session

`tests/e2e/qa-l12-common.ts` (helpers) and five files:

| file | copper |
|---|---|
| `tests/e2e/qa-l12-pipeline.spec.ts` | #935, #938, #948, #911 (desktop and touch) |
| `tests/e2e/qa-l12-inbox.spec.ts` | #909, #944, #946, L12.G2.1/2/3 |
| `tests/e2e/qa-l12-tags-radar.spec.ts` | #955 (J24.1-J24.5), #941, #907 on radar |
| `tests/e2e/qa-l12-pipeline-switch.spec.ts` | #936 and the border refusal |
| `tests/e2e/qa-l12-calendar-contacts.spec.ts` | #931/#933, #915, #907 |
| `tests/e2e/qa-l12-agent-ai.spec.ts` | #942 (configuration) |

**They are NOT gated.** None are in `SPECS_PARTE_*` of `e2e.yml`, and none
must enter: they are the instrument of a QA session, with fixtures that seed and
erase in the test organization. The one who watches over each repair and each PR continues
being the unit/invariant test that the group itself brought — which is why
`tests/unit/e2e-coverage-complete.test.ts` requires them declared in `FORA_DO_CI`
**with written reason** if one day they go to `tests/e2e/` permanently.

There are two things in them **against INFRA and never against the product**, and neither
batch assertion goes through there: the forwarding of `insere()` (the PostgREST of this stack
responded 503 `PGRST002` under load) and resending `login()` (the GoTrue returned
`login_failed` name resolution failed). Both record each attempt
at `medicoes.txt` with the prefix `[ambiente]`, so that no one confuses slowness
of machine with product behavior.

Last green round, with everything already corrected on the instrument side: **12 cases,
12 green** (`qa-l12-agente-ia` + `qa-l12-funil` + `qa-l12-inbox`), more
`qa-l12-tags-radar` 6/6, `qa-l12-troca-de-funil` 2/2,
`qa-l12-agenda-contatos` 3/3 e `kanban-owner-filter` 2/2.
