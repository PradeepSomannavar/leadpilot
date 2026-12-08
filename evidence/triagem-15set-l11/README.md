# On-screen test of batch 11 of the sorting — 15/Sep/2026

PRs **#897** (@webtecnica, Google title privacy — issue #892) and **#867**
(@423313, "clients by agenda"), in the `integracao/triagem-15set-l11` integration,
tested on SHA **`d823662503b993519010b9967748be3febf4e565`**
(`d82366250`, "Merge origin/main (v1.27.3) in batch 11"). Own Worktree
`qa/lote-11`, I cleaned out this folder, which was not yet versioned.

**Environment, as close as possible to a newly installed VPS:**

- Supabase local on **Postgres 17.6**, own project `qa-l11` (ports 6132x), CLI
  2.95.4 (CI pages 2.117.0). Bench assembled **only by `supabase/baseline.sql`**
  (`ON_ERROR_STOP=1`, **exit 0**, zero error lines in the log), without the string
  `migrations/` — the folder moved out of the way before `supabase start`, as CI does,
  and returned to its place at the end. PostgREST restarted after baseline.
- Cipher key seeded in `private.app_secrets` (`nuvemshop_oauth_key`, 64 chars),
  like the `ensure_encryption_key` of the kit.
- Owner created by `scripts/bootstrap-owner.ts` (`dona.l11@qa.local`, org
  "Aurora Clinic"); **onboarding completed via screen**, skipping the optional.
  **No Google, no AI key, no Resend, no Redis** — optional envs
  missing, which is the state of a first deployment.
- `.env.e2e` handwritten for THIS stack (the `scripts/gerar-env-e2e.sh` reads the stack
  from another session). `pnpm e2e:build` → **exit 0 in 399 s**, with positive control
  from the script itself: *"OK (control): localhost (127.0.0.1:61321) IS in the bundle"*.
  `next start` on port **3051**.
- Chromium from Playwright with `timezoneId: America/Sao_Paulo`, `locale: pt-BR`,
  `--lang=pt-BR`, 1440×900, light theme (and one pass at 400×860, dark theme).
  The driver **refused to run** if `.env.e2e` did not point to `127.0.0.1:61321`.
  Measurements per tool (`aria-checked`, `isEnabled()`, `inputValue()`,
  `getBoundingClientRect`, POST body, reading at Postgres), I never look at it.
- Today is Tuesday, 15/Sep (the server clock turned to 16/Sep in UTC during the
  round). Days used: **Thursday 17**, **Friday 18**, **Monday 21** and **Tuesday 22**.

**Two things about the environment that are worth repeating (none are from the lot):**

1. `supabase start` **drops the entire stack** when a container fails
   healthcheck — and take the `psql` that is applying the baseline along with it. It happened
   twice (`storage-api`, then `realtime`), with the containers exiting in
   **exit 137**, which reads as OOM and was not: CLI log says
   `Stopping containers... / supabase_realtime_qa-l11 container is not ready: unhealthy`.
   The output was `--ignore-health-check`.
2. With four stacks Supabase on the same machine (3.3 GiB on Docker), Realtime
   **unhealthy** was sweeping the WAL and Postgres started responding
   `57014 canceling statement due to statement timeout`, with the GoTrue in `504`.
   Stopping the Realtime container from **this** stack returned 3.2s login to
   0.03 s. Declared consequence: **nothing here exercises Realtime**.

## Screen preparation

- `00-02-onboarding-boas-vindas.png` and `00-03-onboarding-concluido.png` — the wizard
from the first access, from the name of the business to Inbox, skipping WhatsApp, AI, testing and
  invitations. The invite step shows *"This installation does not send email yet"* —
  it's `RESEND_API_KEY` absent, on purpose.
- `01-jornada-seg-a-sex.png` — Team › Service › Edit Owner schedule:
  Monday to Friday, 08:00–18:00, `America/Sao_Paulo`. At the database:
  `{"windows":[{"dow":1..5,"start":"08:00","end":"18:00"}],"timezone":"America/Sao_Paulo"}`.
- `897-preparo-google-do-dono.sql` — the SQL that simulates the owner's Google (there is no
  Google real), adapted from `evidence/triagem-15set-l10/883-preparo-google-do-dono.sql`:
  connection `healthy`, a schedule that counts for conflict with coverage from 09/01 to
  12/31, and an event `confirmed`/`opaque` on **Monday 21, 10:00–11:00** with the
  sensitive title "Secret therapy on Thursdays". It is the residue that a synchronization
  before v1.17.0 would have left it — since 0225 the synchronizer writes `title` null.

## What the baseline delivers (newly installed database, before any journey)

Measured at Postgres of the stack, without applying any migration:

| question | reply |
|---|---|
| `contacts` has the three columns of 0262 | `client_recognized_at, client_tag_by_system, first_service_at` |
| `crm_pipelines.is_client_pipeline` | exists |
| `fn_definir_cliente_pela_agenda` / `fn_agenda_ocupacao_google_do_dono` / `fn_agenda_conexoes_google_do_dono` | exist, `security definer` |
| 0262 triggers | `trg_agendamento_marca_cliente`, `trg_agendamento_recalcula_cliente`, `trg_agendamento_apagado_recalcula_cliente`, `trg_contato_colunas_de_cliente` |
| does the view `calendar_selected_external_events` have `title`? | **no** |
| `has_column_privilege('authenticated','calendar_external_events','title','SELECT')` | **false** |
| `organizations.settings` newly created | `{"llm":{...}}` — **without** `crm.cliente_pela_agenda`: the rule is born absent |

## #867 — the switch is turned off, and the organization turns it on whenever it wants

### With the rule OFF, scheduling an appointment doesn't change anything

- `867-01-marcado-com-a-regra-desligada.png` — Calendar › New schedule ›
  "Marina Torres" (created right there, by the button `Criar "Marina Torres"`) › Thursday 17
  › 10:00 › Confirm: **`201`**. Database: `17/09 10:00 confirmed Marina Torres`.
- `867-02-ficha-sem-etiqueta-regra-desligada.png` — her file soon after:
  **there is no line "Customer since"** and TAGS shows "—". Database at the same time:
  `tags= | first_service_at=null | client_tag_by_system=null`.
- Two more times, on the same screen: **Bruno Salles** (Thursday 17, 11:00) and
  **Clara Vidal** (Thursday 17, 2:00 pm). The three contacts remain unlabeled and without
  `first_service_at` while the rule is turned off.
- `867-03-cancelando-o-unico-horario-do-bruno.png` — Calendar › Upcoming › Cancel on
  Bruno's time, reason "Client canceled". Database: `17/09 11:00 cancelled`. He
  becomes the contact whose **single** time doesn't count.

### The path to the switch, via navigation

- `867-04-hub-de-configuracoes-tipos-de-agendamento.png` — sidebar ›
  **Settings** (`/app/settings`) › section **YOUR COMPANY** › **"Types of
  scheduling"**, with the description "What can be scheduled, how long it lasts, where it takes place
  and who answers." A link, found by paper, not by URL.
- `867-05-interruptor-nasce-desligado.png` — the "Clients by calendar" section on the screen
  destination: `aria-checked="false"` and the phrase *"Off: no one gets the tag,
  the form does not show "Customer since" and all new contacts enter through the standard pipeline."*

### Call as organization admin

- `867-06-confirmacao-antes-de-ligar.png` — click the switch **asks
  confirmation before**, and the dialogue says the three consequences: whoever has already had an appointment
  win now; reconnecting removes the label that the system placed on those who were left without a schedule
  that counts; Turning off later doesn't take away anyone's etiquette.
- `867-07-ligado-com-o-resultado.png` — "On": `aria-checked="true"`, the status turns
  *"On: whoever makes an appointment gets the "customer" tag right away."* and the result,
  on the screen itself, it is **"2 contacts gained the tag "customer"."**
- Database at the same moment — `settings.crm.cliente_pela_agenda = true`, and:

  | contact | tags | `first_service_at` | `client_tag_by_system` |
  |---|---|---|---|
  | Marina Torres | `cliente` | 09/15/2026 | `added` |
  | Clara Vidal | `cliente` | 09/15/2026 | `added` |
  | **Bruno Salles** (only cancelled) | *(empty)* | `null` | `null` |

- `867-08-ficha-marina-cliente-desde.png` — Marina's file now has
**"CUSTOMER SINCE 09/15/2026"** and the tag `cliente`.
- `867-09-ficha-bruno-so-cancelado-sem-etiqueta.png` — Bruno's file, in the same
state as before: without "Customer since", TAGS "—". **Cancelled does not count.**
- `867-10-lista-de-contatos-com-a-etiqueta.png` — the list of Contacts: Marina and
Clara with the label `cliente` and the "Cliente" seal; Bruno with "—" and no stamp.

> **The date is as agreed.** "Customer since" left **15/09** for appointments
> for **17/09**: it is `min(least(created_at, starts_at))`, the day it was agreed,
> never a future date. This is what the 0262 header describes.

### Automation sees what the system did

- `867-14-automacao-quando-ganhar-a-etiqueta.png` — Webhooks › Automations › New
automation: *"Welcome to those who become customers"*, trigger **"When a contact
earn a tag"**, condition **Tag added contains `cliente`**, action **Add
tag `recepcao-de-cliente`**. At the database:
  `contact.tag_added | cond=[{"op":"contains","field":"event.added_tags","value":"cliente"}] | acoes=[{"type":"add_tag","config":{"tags":["recepcao-de-cliente"]}}]`.
- `867-16-automacao-ligada.png` — the automation **starts paused** and is turned on by the
line switch; the screen goes from "Paused" to "Active" (`is_active=true`).
- `867-17-primeiro-horario-do-diego.png` — **Diego Matos**, new contact, first
time (Friday 18, 15:00): `201`. At the time, without any cron, the database already has
`tags=cliente | client_tag_by_system=added | client_recognized_at` filled in, and
**a line `contact.tag_added` `pending` in `event_log`** — issued by the trigger,
not by HTTP within the transaction. The payload is
`{tags, added_tags, service_origin}`, the same way as
  `app/api/v1/contacts/_handler.ts` emits via `emit_event`.
- **Drained like the VPS drains**, by the cron endpoint with `.env.e2e`'s secret:

  ```console
  $ curl -s -X POST -H "Authorization: Bearer <INTERNAL_CRON_SECRET>" \
      http://localhost:3051/api/v1/cron/event-log-drain
  {"data":{"scanned":7,"done":7,"retried":0,"failed":0,"dead":0,"pulados":[]}}
  ```

- `867-19-historico-da-automacao.png` — Webhooks › Atividade:
**"Welcome to those who became customers · Success · 1 minute ago · Add tag"**.
- `867-18-diego-com-a-etiqueta-da-automacao.png` — Diego's file with
**`cliente` and `recepcao-de-cliente`**, and "CUSTOMER SINCE 09/15/2026". The effect
arrived on the screen.

> **Turning the rule DOES NOT trigger contact automation** — and the screen warns you of this beforehand,
> on the panel itself. Measured: Marina and Clara became customers through the call and
> **none** `contact.tag_added` went through them; the existing events are from Diego
> (trigger), from the automation action itself on Diego, and Helena (trigger).

### The tag that the team removes by hand does not return

- `867-20-helena-virou-cliente.png` — **Helena Prado**, new contact with the rule now
on, first time (Friday 18, 16:00): record with `cliente` and "Customer since".
- `867-21-tirando-a-etiqueta-a-mao.png` — Editar contato, campo "Tags" esvaziado
(it contained exactly `cliente`).
- `867-22-helena-sem-a-etiqueta.png` — the record after saving: TAGS "—". At the database,
`client_tag_by_system` went from `added` to **`null`** — the owner of the label
Now it's the team.
- `867-23-a-etiqueta-nao-volta.png` — **new time for her** (Friday 18, 5:00 p.m.,
`201`, two times confirmed at the database): the form continues with TAGS "—".
`tags=` and `client_tag_by_system=null`. **The tag does not come back.**

### Shutting down doesn't take away anyone's etiquette; reconnecting does not replace what the team took

- `867-27-desligado-ninguem-perde-a-etiqueta.png` — hang up **does not ask for confirmation**
(measured: no `alertdialog` appears) and the key turns `false`. The table of
contacts before and after is **identical, line for line** — no one lost etiquette.
- `867-28-religado-a-etiqueta-tirada-a-mao-nao-volta.png` — religar devolve
**"No new contacts received the tag: 6 contacts were already customers."** and the
table **does not change**: Clara and Helena, whose tags the team removed, remain without
tag (`client_tag_by_system=null`) and with `first_service_at` preserved. You
six are those with `first_service_at`, because the column is in charge; the label is
of work.

### Whoever is not an admin doesn't care

- `867-24-hub-do-atendente.png` — the Attendant (role `agent`) **sees** "Types of
scheduling" in the hub: the screen is readable for her.
- `867-25-atendente-nao-liga-o-interruptor.png` — on the screen, the section appears, the
switch is **disabled** (`isEnabled() === false`) and below it the phrase
*"Only an administrator can change this rule."*. A **forced** click by
tool does not change `aria-checked` nor does the key on the bench.

### 400 px, tema escuro

- `867-26-interruptor-400px-tema-escuro.png` — `data-theme="dark"`,
`documentElement.scrollWidth` **400** = `clientWidth` **400**, **0** elements
offscreen, background `rgb(22, 21, 16)`, entire section between 48 px and 352 px.

## #897 — the title of the personal appointment is out of reach of the colleague

### A Attendant, created by the screen from beginning to end

- `897-01-convite-do-atendente.png` — Team › Invite members,
  `atendente.l11@qa.local`, role `agent`.
- `897-02-link-do-convite-na-tela.png` — `201` and, **without Resend**, the screen shows the
  copyable link (`email_dispatched: false`).
- `897-03-aceitando-o-convite.png` — the link opened in a browser **without session**:
  "You're invited… Sign in / I don't have an account yet."
- `897-04-criar-conta-do-atendente.png` — "I don't have an account yet" › `/signup?invite=…`
  with the email **already filled in and locked** for the invitation; name and password entered.
- `897-05-conta-criada-confirme-o-email.png` — "Confirm your email".
- `897-06-atendente-dentro-do-sistema.png` — the confirmation link read **in the box
  local** (Stack mailpit, subject "Confirm your email — DeskcommCRM") leads to
  Inbox. Database: `atendente.l11@qa.local | agent | confirmado=true`. **No steps
  by script or SQL.**

### No screen shows title

Scanning by `document.body.innerText` **and** tool
`document.documentElement.outerHTML` integer (which carries the server payload),
searching for `terapia`, `sigilos` and `quintas`:

| screen (logged in as Attendant) | leak | "Busy" in text |
|---|---|---|
| `897-07-atendente-agenda-semana.png` — Agenda, current week | **none** | 0 |
| Agenda, Day view | **none** | 0 |
| Agenda, Month view | **none** | 0 |
| `897-08-atendente-semana-do-evento.png` — week 20–26, where the event is | **none** | 0 |
| `897-09-atendente-segunda-21-sem-as-10h.png` — scoreboard, Monday 21 | **none** | 0 |

### By REST, with the Attendant's session token (diagnosis, not screen testing)

The token came from `GET /api/v1/auth/realtime-token` within her session — both of them
(anon key and token) live in the browser of the person who is logged in.

| consultation | reply |
|---|---|
| `select=title` in `calendar_external_events` | `42501 permission denied for table calendar_external_events` |
| `select=title` in view `calendar_selected_external_events` | `42703 column calendar_selected_external_events.title does not exist` |
| `select=*` in table | `42501 permission denied` |
| `select=*` in view | the line **without `title`** — range, `status`, `transparency`, `external_calendar_id`, `external_event_id` |
| **positive control**, with the service key | `[{"title":"Terapia sigilosa as quintas"}]` |
| `anon` alone, in view | `42501 permission denied for view` |

Positive control is what prevents the optimistic reading: the security **exists** in the database
and still no user login reaches it. Logged in as **owner**, the same
two queries give the same two refusals (`42501` and `42703`) — the reading is closed
for the owner too, as migration 0261 states; and the reading that her screen gives
(`starts_at, ends_at, status, transparency`) continues to respond.

### To the owner, nothing broke

- `897-11-dona-semana-do-evento.png` — week 20–26 as owner: **1** block
  "Busy" on Monday 21st, and no leaks of the title in the text or HTML. THE GET
  that her screen uses returns
  `{"titulo":"Ocupado","iniciaEm":"2026-09-21T13:00:00+00:00","situacao":"confirmed","origem":"google_sync"}`.
- `897-12-dona-segunda-21-sem-as-10h.png` — her panel on Monday 21st offers 18
  schedules, from 08:00 to 17:30, **without 10:00 and without 10:30**, with 11:00 present.

### Lot 10 regression still stands

- `897-09-atendente-segunda-21-sem-as-10h.png` — the **Attendant** sees the same 18
  times on Monday 21st: `10:00` and `10:30` are **not** offered, `11:00` is. A
  Occupancy of the owner's Google does not depend on who consults.
- `897-10-atendente-encaixe-1015-recusado.png` — "Other time" › 10:15 › Use ›
  Confirm, as Attendant: **`422 agenda_horario_indisponivel`**, with the phrase
  *"This time is already occupied in the attendant's schedule - due to another appointment or
  by Google Agenda."*. Does not say "Marcado.", **does not mention the title** (search for
  `terapia`/`sigilos`/`quintas` in the refusal and on the entire page: false), and the database
  continues with **0** appointments on 09/21.

## Quick regression

- `regr-01-encaixe-1515-marcado.png` — "Other time" in a **free** slot:
  Monday 21, 15:15, to Marina: **`201`**, "Marked.", database
  `21/09 15:15-15:45 confirmed ui user`. The panel measures 468–876 px in a window.
  900 — Confirm remains achievable.
- `regr-02-admin-meta-carrega.png` — `/admin/meta` as platform admin: **`200`** on
  4069 ms, "Official Meta API for this installation", without 5xx.

## Achados — none in batch code

1. **The contact created from within the dial panel takes time to appear in the selector, and
   what the screen shows in the meantime is a WRONG and plausible choice.** When using
   `Criar "<nome>"` in New Schedule, the contact is created (`201`) but the field
   "Who will be served" continues to display **"Personal appointment, no client"** until
   the link query returns — without any indication of loading. Measured
with the watch, under the loaded machine: click "Create contact" at `+18,5 s`,
request `contact_id=…` triggered only on `+21,1 s`, answered on `+21,9 s`,
selector filled in `+22,8 s` — **~4 s window**. With a healthy environment
(Realtime stopped) the window dropped to less than 1.5 s and **I couldn't produce a
scheduling without a client**: the two attempts in which I confirmed shortly after
recorded the right contact (`contato=Rita Bastos`, `contato=Vera Lins`). So the
What is measured is the **displayed state**, not a wrong outcome — but the
combination "no charging state" + "reservation option is a choice
legitimate business" is the decorative control family, and with #867 on the
the price of making mistakes has gone up: contactless hours don't make anyone become a customer, in
silence. `components/calendar/VinculoDaMarcacao.tsx`, **not touched by lot**
(`git log` from range `merge-base..HEAD` in this file: empty).
2. **Every schedule generates a `crm.activity_write_failed` in `event_log`.** Payload:
`{"erro":null,"origem":"agenda (sem negócio aberto para ancorar)","activity_type":"appointment_scheduled"}`.
Contacts created directly in the Address Book do not have an open deal, and the contact activity
timeline finds no anchor. Prior to the batch and independent of the new rule (the
   rows appear with the rule turned off).

## What these images DO NOT prove

- Google Actual calendar (OAuth, synchronization, event coming from Google): occupancy and
title were seeded by SQL, declared at `897-preparo-google-do-dono.sql`.
- **Realtime**: the container was stopped in the middle of the round (see the environment, above).
No screens here rely on live delivery.
- **The "customer" pipeline** of #867 (`crm_pipelines.is_client_pipeline`): the column
exists in the baseline, no pipeline was marked and no deals were created by this
via. Not exercised.
- `manager`, `viewer` and support follow-up: `admin` and `agent` only.
- The path of the AI agent (tool MCP) over the new rule.
- The SERVER's refusal to `agent` trying to connect the rule: only the gate of the
screen (switch disabled) and no effect on the bench; `fn_definir_cliente_pela_agenda`
it was not called directly with her token.
- WhatsApp, AI and transactional email (Resend): absent on purpose.
