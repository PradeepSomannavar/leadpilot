# Service flows (#1130 port) — Implementation plan

> **For those who run:** SUB-SKILL: superpowers:executing-plans (native) or
> superpowers:subagent-driven-development. Steps in checkbox (`- [ ]`).

**Objective:** bring @vgamkt (PR #1130) "service flows" — AI conducts a
script questions during the conversation, one at a time, and save the answers — like
**optional installation module, turned off by default**, with repairs that prove it
practice required, in 4 sequential PRs.

**Architecture:** the script is a graph of the follow-up machine that already exists
(`followup_flow_pointers`/`followup_flow_versions`), on a third surface
`atendimento`. The execution is a line of `followup_enrollments` in an OWN status
(`coletando`), driven by the agent's SHIFT, not the clock. Answers go to
`contacts.custom_fields`; the track goes to `followup_enrollment_events`, with no values.
The engine enters the shift at a single point, behind the key, after order checks
of human and opt-out.

**Stack:** Next.js 16 / TypeScript strict / Postgres (Supabase) / Vitest / Zod.

**Sources (mandatory reading before running):**
- Dispatch: `triagem/operacao/despachos/2026-09-23/port-fluxos-de-atendimento-1130.md` (main repo).
- Practical test (17 findings, with evidence): `triagem/operacao/prova-fluxos-1130.md`.
- Owner's decision: docs 61 and 64 of the decision folder (option (a), 09/23 5:30 pm).
- Author code: `git fetch origin +pull/1130/head:refs/remotes/pr/1130`; the files
  of the engine are `lib/followup/customer-service.ts`, `lib/followup/flow-capture.ts`,
  `lib/agent-engine/agent/flow-validate.ts` and the flow portion of `inbound-turn.ts`.

## Global restrictions

- Key: `platform_config.chave = 'MODULO_FLUXOS_DE_ATENDIMENTO'`, value `ligado`/`desligado`;
  missing or reading error = OFF (`lib/installation/modules.ts` rule).
- Off, no new path runs: the shift does not read script, does not call the validator, does not
  starts nothing; the API refuses to create flow `surface='atendimento'` (404, like the external database).
- Migrations `0394` (and `0395` only if necessary), stamps > `20260923203100`. Every change of
  schema = file at `supabase/migrations/` + idempotent block at `baseline.sql` + line at
  `MANIFEST.md`. Set CHECK is edited IN the single block that already defines it
  (`tests/unit/baseline-constraint-reconstruida.test.ts`).
- No new tables (DIRC below). No new functions exposed: every function created in
  `public` ends with `revoke ... from public, anon, authenticated`.
- Credit: author's code enters commits with `--author="VANDER GUSTAVO ALVES
  <62725454+vgamkt@users.noreply.github.com>"`; our rewrite in separate commits with
  `Co-Authored-By`/`Claude-Session`. PR title ends with "— from @vgamkt". Fragment
  `.changes/` `capacidade_nova` with "Work by @vgamkt, clipped from PR #1130." only in PR
  that connects capacity to those who operate (PR 3). PRs no auto-merge.
- No value responded by the client in the log, in the event, in the job payload or in
  `cancel_reason`. The only place of value is `contacts.custom_fields`.
- Machine without Docker: `test:db` and e2e run on the CI.

## Design decisions (and why)

### D1 — The collected data goes to `contacts.custom_fields` (condition 2 of doc 61)

DIRC of what the PR created in `contact_flow_data`:
- **Duplicate?** No. The contact already has `custom_fields` (jsonb object, CHECK
`contacts_custom_fields_object`), exported at the holder's request
(`lib/lgpd/export-collector.ts` selects the column) and **zeroed by anonymization in both
paths** by trigger `trg_contacts_anonimizado_limpa_custom_fields` (turn
false→true of `is_anonymized`, which both the button and the formal request do). Proof
measured the damage to the table itself: CPF lived in two places (J2) and the button didn't turn it off (J6).
- **Integer?** Yes — field key = key in `custom_fields`. Two itineraries that ask
"city" records the SAME city as the contact: this is what is desired (one truth per contact), and
the script does not ask what the contact already has.
- **Reference/Calculate:** "which script it came from" and "when" are in the track (D3), not in the data.
- The author's argument ("no history per flow") is covered by the trail, which says which
execution recorded which key, and when.

### D2 — Execution is `followup_enrollments` with status NEW `coletando`

The defect that BLOCKS number 3 (those who disappear in the middle never receive the retake) comes from the script
occupy the vacancy in the index `idx_followup_enrollments_one_live` (one live per contact at
organization, status `active|waiting_reply|paused_handoff|paused_manual`). And the author paid
the same class five times (claim 0242, apply-inbound, silence-sweep, kick-local, three
cancellation points): every code that reads `status in ('active','waiting_reply')` found the
road map. With its own status, the itinerary is **by construction** outside of all these paths,
and gets its own unique index (`um roteiro coletando por contato`). THE CHECK
`followup_enrollments_relogio_coerente` puts `coletando` in the NO clock group — add the
`next_eval_at = '2999-12-31'` by the author. `completed`/`cancelled` continue to be the
terminals. Why not a `surface` column in the enrollment: it would duplicate the pointer and still
would require filtering on each query — status resolves both.

**D2b (added at runtime).** The clock producers (step triggers, lead,
case, return, silence, manual enroll) choose pointer by `trigger_config`, not by
surface. A script with a silence trigger would become enrollment `active` and the
follow-up rodaria as perguntas. Gatilho `trg_enrollment_superficie_coerente` (BEFORE
INSERT/UPDATE from `status`/`pointer_id`) refuses with `23514` script out of
`coletando`/terminal and `coletando` off-script. Publish requires `manual` trigger on
script, and the enroll manual refuses script with 422 readable. On the clock, `collect`/`skill`
follow as a passage (author code): the publish and the trigger already prevent them from getting there.

### D3 — Track goes to `followup_enrollment_events`, no values

`contact_flow_events` duplicated the event table that the enrollment already has.
`event_type` ∈ `roteiro_iniciado | roteiro_mensagem | roteiro_resposta |
roteiro_fora_do_fluxo | roteiro_tentativa | roteiro_pergunta_feita | roteiro_concluido |
roteiro_encadeou` (`EVENTOS_DO_ROTEIRO`), `node_id` = question node, typed `payload`
by `PayloadDoEvento` (`campo`, `origem`, `correcao`, `esgotadas`, `proximo_fluxo`) — without
value field. Running out becomes `roteiro_concluido` with `esgotadas` and outcome `exhausted`.
**Attempts per question = count of `roteiro_tentativa` by `campo`** (DIRC Calculate —
add the column `attempts`). Message idempotence: the first thing in processing is
claim the message with an event `roteiro_mensagem` of `idempotency_key =
'roteiro_msg:<message_id>'` in the existing unique index `(enrollment_id, idempotency_key)`;
a re-executed job does not get the key and does not reprocess (author's finding, 60bbe49b5).
With no value in the payload, the trail is not personal data: LGPD does not need to redact it.

### D4 — No AI synthesis and no `completion_note` (holder’s decision, 23/09 ~8pm)

The "baton pass" for the next itinerary and the summary on the screen are ASSEMBLED from the fields
(`montarResumoDoRoteiro`: label → value in `custom_fields`). Add the column with PII
(`completion_note`), the job `flow_summary` and +1 model call per script. Go to the owner
as a question; may return in a later PR.

### D5 — Without `flow_start` and without `flow_collect` (decision of the owner + the author himself)

`flow_collect` (the main model writes) became a no-op in the PR itself (9be39f83f: "validator
is the single source"). `flow_start` (the AI decides to start a script) stays out: the inputs are
trigger word and intent router. Go to the owner with any questions.

### D6 — Where the engine enters the shift

`executarTurnoDoAgente` (`lib/agent-engine/agent/inbound-turn.ts`) returns early in:
lead in human handoff (`isLeadInHandoff`), ineligible conversation, agent paused or
assisted, explicit human request (`detectHumanHandoffRequest`) and ambiguous opt-out
(`detectAmbiguousOptOut`). The engine starts **after** these returns, and only when:
`!preview && job.kind === 'inbound_turn' && !optedOutThisTurn && moduloLigado(...)`.
The start by the ROUTER (which in PR ran before the pause check, l.~1901) passes to the
same point. This closes finding 5 (open itinerary for those who asked to stop) in order,
not by patch. All the logic lives in a new module, `lib/agent-engine/agent/script-in-turn.ts`;
the turn gains ~40 lines: a call before the model, a block in the suffix, skills in the union,
and the "did the question come out?" after shipping.

### D7 — The module key

`fluxos_atendimento` in `MODULOS_OPCIONAIS` (`lib/installation/modules.ts`), line
`MODULO_FLUXOS_DE_ATENDIMENTO` in `platform_config` (0341). Without migration: CHECK
`platform_config.chave` is just format. The switch at `/admin/sistema` enters PR 3,
along with the screen that uses it — turning it on before then would have nothing to configure.

### D8 — Router points script with composite FK

`ai_router_members.flow_pointer_id` (0237 from the author) enters
`foreign key (organization_id, flow_pointer_id) references followup_flow_pointers
(organization_id, id) on delete set null (flow_pointer_id)` — a member cannot point
script from another organization (simple FK would allow). Requires unique index
`(organization_id, id)` into `followup_flow_pointers`.

### D9 — What is NOT ported (and why)

| Piece from #1130 | Destination |
|---|---|
| `contact_flow_data`, `contact_flow_events`, `completion_note`, job `flow_summary` (0236/0238/0239/0241/0243) | Replaced by D1–D4 |
| 0240/0243 (cascade LGPD reset) | Unnecessary: nothing with PII was outside `custom_fields`. Avoid resurrecting old waterfall |
| 0242 (claim never receives service) + filters in apply-inbound/sweep/kick-local | Unnecessary by D2 |
| `anti-mecanico.ts` and the gate in the chain `before_send` | Out: it's style, it changes the global chain (version 7→8). Returns with measurement, if the owner asks |
| "Essential/PENDING data" block and `estado-do-atendimento.ts` | Fork specifics (motorcycles: name/city/CNH); do not exist in main |
| Catalog, photos, external database, skill editor | Other clippings from #1130, already with their own destination |
| `flow_start`, `flow_collect`, AI synthesis | D4, D5 |

### D10 — The 9 fixes: which PR 1 already absorbs by design

| # | Evidence finding | Where it closes |
|---|---|---|
| 1 | Collected data does not appear on screen | PR 3 |
| 2 | "Anonymize contact" does not delete the script | **PR 1** (D1 + trigger that ends the live script, D11) |
| 3 | Whoever disappears in the middle loses the resumption | **PR 1** (D2) |
| 4 | Validator records what the customer did not provide ("Other", year 125) | PR 2 |
| 5 | "Stop" with trigger word opens script | **PR 1** (D6) |
| 6 | CPF in plain text in log | **PR 1** (the line "validator decision" is not carried with the text; snake test) |
| 7 | CPF no validation and duplicate | duplication: **PR 1** (D1); type `cpf` with digit and cipher in `cpf_encrypted`: PR 2 |
| 8 | Audio/sticker = "did not respond" | PR 2 |
| 9 | Script remains active with human taking over / does not expire | PR 2 |
| — | "Sold out" on every completed script (minor) | **PR 1** (outcome `converted`/`exhausted` for what actually happened) |
| minors | editor offers declined nodes; "Sold out" throughout completed; Follow-ups listing itineraries; PDF LGPD without data; Outdated guide | PR 2 (engine/validation) and PR 3 (screen) |

### D11 — LGPD in both paths

With D1 and D3, what remains of the roadmap after anonymization is: the enrollment line
(no PII) and events (no PII). The only live risk is that a script `coletando` continues
asking. New trigger `trg_contato_anonimizado_encerra_roteiro` (AFTER UPDATE OF
`is_anonymized`, flip false→true) cancels the enrollment `coletando` of the contact — even
design of the seven schema writing triggers, a place for both paths. Proven
by new invariant that runs both paths (`fn_lgpd_anonymize_contact` and
`fn_lgpd_cascade_redact_contact`).

### D12 — Findings from the execution of PR 1 (were not in the test)

- **Sticky restarted the script.** The router's sticky member also returned the script:
  every turn of the same subject would try to start it, and after it was completed it would start again to
  always. Only the married intention now (`classified`/`reclassified`) begins script.
- **Validator without model.** `validarRespostaDoFluxo` called the model without `model`: in a
  installation configured only through the screen (without `default_model`), every shift would fall silent in
  `indefinido`. Start using `auxModelArgs` of the shift, the rule for other assistants.
- **The shift block sent for `flow_collect`**, a tool that doesn't exist here (D5).

### D13 — Adversarial review of PR 1 (head c0659740b)

Fixed in PR 1 itself:
- **Blocker:** `followup_flow_pointers`'s policy is tenant-only; a viewer changed
  by PostgREST the surface of an active silence stream for `atendimento`, the
  `trg_enrollment_superficie_coerente` refused every application and silence scan
  aborted every tick — for all companies after that pointer. Three cuts:
  (a) the clock's five pointer loaders skip `atendimento`; (b) try by
  pointer in scan (`pointers_failed`); (c) on the bench, unchanging surface
  (`trg_superficie_do_fluxo_imutavel`) and script only with manual trigger (CHECK
  `followup_flow_pointers_roteiro_so_manual`); PATCH returns 422 readable.
- **update.sh:** the ninth digit merger (0198 block) repointed `followup_enrollments`
  without deduplicating the live script; the youngest remains, the surplus is closed with an event
  `roteiro_cancelado`.

Registered for PR 2:
- `moduloLigado` without memo: +1 `platform_config` reading per inbound shift.
- `updateModuloDaInstalacao` already accepts `fluxos_atendimento` (the `z.enum` comes from
`MODULOS_OPCIONAIS`). There is no button on the screen until PR 3, and turning it on before only activates the engine
for scripts created by the API. Documented here; if the holder prefers, PR 2 refuses
connect to PR 3.
- `coletando` off the `ENROLLMENT_STATUSES` lists, the 409 unsubscribe list, the
`outcome-stats` and `EnrollmentStatus` of the engine.
- The validator runs before the message is claimed: a retry pays for the template call
again (the recording remains idempotent).

## Review focus (what no assignment test covers by chance)

1. "Stop" message/human request containing trigger word → no script is born
(test in Task 6, with the entire shift dubbed).
2. Contact already with the field in `custom_fields` before the script → the question is not asked
(test in Task 4).
3. Job re-executed (retry) with the same message → does not count attempts twice or rewrites
(test in Task 4, idempotence by `roteiro_msg:<id>`).
4. Key off with script `coletando` already existing → the shift ignores the entire script
(test in Task 6).
5. Organization B pointing the router to A's route → rejected by the database (invariant, Task 8).

---

# PR 1 — BASE

Branch `feat/fluxos-atendimento-base`. Delivery: key, schema, engine behind the key, LGPD
of both paths, new invariant of RLS/LGPD. No new screens. Fragment `.changes/`
`nada_mudou` (off, nothing changes for the operator).

### Task 1: the module key

**Files:** Modify `lib/installation/modules.ts`, `lib/installation/modules.test.ts`, and what the
`tsc` apontar como `Record<ModuloOpcional, …>` exaustivo (ex.: `lib/navigation/*`,
`lib/mcp/tools/catalog/*`).

**Produces:** `moduloLigado(db, "fluxos_atendimento"): Promise<boolean>`.

- [ ] Test: with line `MODULO_FLUXOS_DE_ATENDIMENTO = ligado`, `modulosLigados` returns
`["fluxos_atendimento"]`; no line, `[]`; `in()` consults both keys.
- [ ] `MODULOS_OPCIONAIS = ["banco_externo", "fluxos_atendimento"]`,
`CHAVE_DO_MODULO.fluxos_atendimento = "MODULO_FLUXOS_DE_ATENDIMENTO"`.
- [ ] `pnpm exec vitest run lib/installation` verde; `pnpm typecheck` 0. Commit nosso.

### Task 2: schema — migration 0394 + baseline + MANIFEST

**Files:** Create `supabase/migrations/2026092321xxxx_0394_fluxos_de_atendimento_base.sql`;
Modify `supabase/baseline.sql` (single CHECK block of `surface` of 0196; single block of
`followup_enrollments_status_valido`/`_relogio_coerente` da 0145; new appendix before
VARREDURA anon), `supabase/migrations/MANIFEST.md`, `lib/database.types.ts`
(`flow_pointer_id` em `ai_router_members`).

Migration content (idempotent, without BEGIN/COMMIT):

```sql
-- 1. superfície nova
alter table public.followup_flow_pointers drop constraint if exists followup_flow_pointers_surface_check;
alter table public.followup_flow_pointers add constraint followup_flow_pointers_surface_check
  check (surface in ('followup','crm_automation','atendimento'));
-- 2. status coletando (sem relógio)
alter table public.followup_enrollments drop constraint if exists followup_enrollments_status_valido;
alter table public.followup_enrollments add constraint followup_enrollments_status_valido
  check (status in ('active','waiting_reply','dormente','paused_handoff','paused_manual','coletando','completed','cancelled','dead'));
alter table public.followup_enrollments drop constraint if exists followup_enrollments_relogio_coerente;
alter table public.followup_enrollments add constraint followup_enrollments_relogio_coerente
  check ((status in ('active','waiting_reply','dormente') and next_eval_at is not null)
      or (status in ('paused_handoff','paused_manual','coletando','completed','cancelled','dead')));
-- 3. um roteiro vivo por contato
create unique index if not exists idx_followup_enrollments_um_roteiro_coletando
  on public.followup_enrollments (organization_id, contact_id) where status = 'coletando';
-- 4. roteador aponta roteiro da MESMA organização
create unique index if not exists idx_followup_flow_pointers_org_id
  on public.followup_flow_pointers (organization_id, id);
alter table public.ai_router_members add column if not exists flow_pointer_id uuid;
-- FK composta (do $$ … exception when duplicate_object)
-- 5. gatilho: anonimizar encerra o roteiro vivo (dois caminhos)
create or replace function public.fn_contato_anonimizado_encerra_roteiro() returns trigger …
revoke all on function … from public; revoke execute … from anon; … from authenticated;
create trigger trg_contato_anonimizado_encerra_roteiro after update of is_anonymized on public.contacts
  for each row when (new.is_anonymized = true and coalesce(old.is_anonymized,false) = false)
  execute function public.fn_contato_anonimizado_encerra_roteiro();
```

- [ ] Check the blocks in force in the baseline before editing (the CURRENT definition of the
`status_valido` is the `do $$` with the loop that overturns the version without `dormente`: the loop becomes
drop the version without `coletando`, for `update.sh` to change the constraint on an old clone).
- [ ] `pnpm exec vitest run tests/unit/baseline-constraint-reconstruida.test.ts
  tests/unit/varredura-anon-e-o-ultimo-bloco.test.ts tests/unit/*migration*` verde.
- [ ] Our commit.

### Task 3: graph — nodes `collect`/`skill`, `settings`, `ao_finalizar`, publish per surface

**Files (autor, port):** `lib/followup/graph-schema.ts`, `lib/followup/graph-mappers.ts`,
`lib/followup/events-readable.ts`, `lib/followup/node-handlers.ts` (collect/skill = falha
on the clock: they never get there, D2), `lib/followup/vocabulary.ts`, `lib/followup/api-schemas.ts`
(`FOLLOWUP_FLOW_SURFACES` + `surface` opcional no create), `lib/followup/validate-publish.ts`.
**Files (ours):** route `app/api/v1/ai/followup-flows/route.ts` (create with
`surface='atendimento'` only with the key on, otherwise 404) and `…/[id]/publish/route.ts`
(passes the surface to the validator); `lib/followup/enroll.ts` refuses pointer `atendimento`;
exhaustive UI entries per node type `tsc` points to (minimum label/color; editor
complete is PR 3).

**Produces:** `collectConfigSchema` (`key` `^[a-z][a-z0-9_]{0,59}$`, `label`, `type` ∈
`text|number|date|boolean|select`, `required`, `permite_correcao`, `options`, `question`),
`skillConfigSchema`, `endFinishSchema`, `flowSettingsSchema { max_tentativas_pergunta
(1..10, default 3), gatilhos? }`, `validateFlowForPublish(graph, opts & { surface? })`.

- [ ] Tests (author's port of `graph-schema.test.ts`/`validate-publish.test.ts`): `collect`
valid; `select` no opt-out option; service with `wait` refuses with
`no_fora_da_superficie`; follow-up with `collect` decline with the same code; edge with
condition in service refusal.
- [ ] Author's commit (port) + our commit (two-way surface, route, enroll).

### Task 4: o motor do roteiro (`lib/followup/customer-service.ts`)

**Files:** Create `lib/followup/customer-service.ts` (port reescrito), `lib/followup/flow-capture.ts`
(almost literal port) and its tests.

**Interfaces (Produces):**

```ts
export function mapearChecklist(graph: FlowGraph): ResultadoDoChecklist;            // autor, literal
export function situacaoDoChecklist(c, valores: ReadonlySet<string>, o?): SituacaoDoChecklist; // autor
export function melhorFluxoPorGatilho(fluxos, texto): FluxoComGatilhos | null;       // autor
export function renderBlocoDeAtendimento(estado, finalizacao?): string;             // autor, sem nota por IA
export function montarResumoDoRoteiro(estado): string;                               // D4
export async function carregarEstadoDeAtendimento(db: pg.Pool, a: { organizationId; contactId }): Promise<EstadoDeAtendimento | null>;
export async function iniciarFluxoDeAtendimento(db, a: { organizationId; contactId; flowPointerId }): Promise<string | null>;
export async function escolherFluxoPeloGatilho(db, a: { organizationId; texto }): Promise<{ id; nome } | null>;
export async function processarInboundDoFluxo(db, a: { organizationId; estado; texto; messageId?; validacoes? }): Promise<ResultadoDoInbound>;
```

Differences to the author's code: `valores` come from `contacts.custom_fields` (only the keys
do checklist); gravar = `update contacts set custom_fields = custom_fields || jsonb_build_object($k, $v)`
filtered by `organization_id`; attempts = `count(*) … event_type = 'roteiro_tentativa'
and payload->>'campo' = $k`; status `coletando`; no `next_eval_at`; record completion
`status='completed'` and `outcome` of the End node; worthless events.

- [ ] Pure tests (port from `atendimento.test.ts`/`captura-do-fluxo.test.ts`).
- [ ] Tests with a fake (`pg.Pool` fake database that records the queries): recording the response does
ONE `update contacts … custom_fields ||` with `organization_id`; event payload does NOT contain
the value; message already processed (event with key `roteiro_msg:<id>`) does not generate anything;
contact with the key already at `custom_fields` there is no pending question.
- [ ] Sabotage: remove idempotence filter → red test; restore; `grep` confirms.
- [ ] Author's commit (pure parts literal port) + our commit (D1–D4 storage).

### Task 5: o validador (`flow_validate`)

**Files:** Create `lib/agent-engine/agent/flow-validate.ts` (+ teste, port); Modify
`lib/ai/points/record.ts` (ponto `flow_validate`, papel `entender`).

- [ ] Port literal + author test. Call with the shift auxiliary model (`argsAux`).
- [ ] Our test: none of the module's `log.*` receives the client's text.
- [ ] Author's commit + our commit.

### Task 6: the script on shift (`roteiro-no-turno.ts`) + call at `inbound-turn.ts`

**Files:** Create `lib/agent-engine/agent/script-in-turn.ts` (+ teste); Modify
`lib/agent-engine/agent/inbound-turn.ts`, `lib/agent-engine/agent/router-config.ts`,
`lib/agent-engine/agent/resolve-turn-agent.ts` (`flowPointerId` do membro casado).

**Interfaces:**

```ts
export interface RoteiroDoTurno {
  estado: EstadoDeAtendimento;
  finalizacao?: EndFinish;
  bloco: string;           // vai para openingSuffixes
  skills: string[];        // união com skillMatch.matched
}
export async function prepararRoteiroDoTurno(deps: {
  pool: pg.Pool; moduloLigado: () => Promise<boolean>; validar: ValidarResposta; log: Logger;
}, t: { tenantId; leadId; texto: string | null; messageId: string | null;
        flowPointerDoRoteador: string | null; mensagens: MensagemDoContexto[] }): Promise<RoteiroDoTurno | null>;
export async function garantirPerguntaDoRoteiro(deps, t: { roteiro: RoteiroDoTurno;
  corposEnviados: readonly string[]; enviar: (texto: string) => Promise<'sent' | 'vetoed'> }): Promise<void>;
```

- [ ] Test: switch off → `null` without any script query; existing script +
key off → `null`; no script and no trigger → `null`; home trigger → starts and the
start shift only records what the validator read.
- [ ] Connection in turn, after the ambiguous opt-out block and only with
`!preview && liveJob().kind === 'inbound_turn' && !optedOutThisTurn`. Starting with the router
use `routed.flowPointerId` at that same point.
- [ ] Order test (`inbound-turn.ts` source, AST or text index): calling
`prepararRoteiroDoTurno` comes AFTER `detectAmbiguousOptOut` and
`detectHumanHandoffRequest`, and after `pausedAt`. Sabotage by moving the call → red.
- [ ] Commit ours (the docking is rewritten; the ported logic is already authored in Tasks 4–5).

### Task 7: LGPD — the trigger and the proof

Covered by the migration (Task 2) and proven in the Task 8 invariant. The payload without value is
surrounded by TYPE (`PayloadDoEvento` has no value field) and by the trail test in
`lib/followup/customer-service.test.ts`; the display of new functions is monitored by the
`tests/invariants/hardening-definer-varredura.test.ts` that already exists.

### Task 8: new invariant (runs on `test:db` of the CI)

**Files:** Create `tests/invariants/roteiro-de-atendimento-rls-lgpd.test.ts`.

- [ ] Two organizations. A user `authenticated` from B does not read enrollment `coletando`,
events `roteiro_*` nor `custom_fields` of A's contact (positive control: A's owner reads).
- [ ] Member of B's router with `flow_pointer_id` of A's script → `23503`.
- [ ] Index: second `coletando` in the same contact → `23505`; a follow-up `active` ON THE SAME
contact lives with `coletando` (it is block 3 of the test).
- [ ] LGPD, button path (`fn_lgpd_anonymize_contact`) and formal path
(`fn_lgpd_cascade_redact_contact`), each one in a contact: then, `custom_fields = '{}'`,
no enrollment `coletando`, and the answered text does not appear in any `payload` of
`followup_enrollment_events` of the contact.
- [ ] Does not run locally (without Docker): test in CI job `invariants`.

### Task 9: plano, MANIFEST, fragmento, PR

- [ ] Fragmento `.changes/` `nada_mudou`. `pnpm release:conferir`.
- [ ] `pnpm typecheck`, `pnpm lint`, `pnpm test:unit` integer (footer is the authority).
- [ ] PR "feat(flows): service flow base, off by default — from @vgamkt",
no auto-merge. Comment on #1130.

---

# PR 2 — REPAIRS (after PR 1 approved)

Each item: test that reproduces the test finding (red at the base of PR 1), repair, sabotage.

1. **Invented data (#4).** The validator only accepts a field when the message contains DATA
   dele: (a) `select` requires the option to be in the client text (or explicit synonym
of the option) — "motorcycle worth around 15 thousand" does not become "Other"; (b) `number` with "year" clue requires
1950–2100 and does not accept numbers that are part of another token ("CG 125" does not become a year);
   (c) field that is not the FIRST pending is only accepted if the text contains the literal value.
   File: `flow-validate.ts` + `captura-do-fluxo.ts`. Proof cases as tests.
2. **Type `cpf` (#7).** `contactFlowFieldTypeSchema` wins `cpf`; validation by digit
   checker (`lib/contacts/cpf.ts`); recording at `contacts.cpf_encrypted`/`cpf_hash`
   (never `custom_fields`); the event just says `campo`. CPF invalid does not count as an answer
   and the AI asks again.
3. **Audio and sticker (#8).** The shift text comes from `media_derived_text` when there is
   (transcribed audio); media without derived text does NOT count as an attempt (becomes "unread").
4. **Human takes over / script without deadline (#9).** Handoff (`performHumanHandoff`), force
   human and opt-out cancel `coletando` with event `roteiro_cancelado`; `settings.expira_em_horas`
   (default 72) and the daily cron that already exists (`data-retention` or `recover-stuck`) closes
   `coletando` won as `esgotado`.
5. **Engine minors.** End completed records `outcome='converted'` and not "Exhausted"
   (only sold out when a question is sold out); chain ignores the script itself and says
   why no publish; the selector does not offer the route itself.
6. **Log without PII as a fence.** Test that scans `lib/followup/customer-service.ts`,
   `roteiro-no-turno.ts` and `flow-validate.ts` and fail `log.*` with `texto`/`valor`.

## PR 2 — how it was executed (branch `feat/fluxos-atendimento-consertos`)

| Finding / pending | Repair | Proof |
|---|---|---|
| 4 — validator invents data | `respostaTemLastro`: the answer must be IN the message, by type (written option; written number, year 1950–2100; free text and yes/no only in the question being asked) | `flow-validate.test.ts` with the test phrases ("about 15 thousand" ≠ "Other"; "CG 125" ≠ year 125); `captura-do-fluxo.test.ts` |
| 7 — CPF no validation | type `cpf`: mod-11 in capture and validator; fix carries the type. The value is ONLY in `custom_fields` (a place, erased by anonymization) | ditto |
| 8 — audio/sticker = "did not respond" | script reads caption + media derivative of message line; unread media does not count attempt nor does it call the validator | `roteiro-no-turno.test.ts` |
| 9 — living script with human | migration 0397: trigger at the turn of `force_human`/`is_blocked` closes (does not pause) with event; the short break on the cell phone DOES NOT end | new invariant `roteiro-de-atendimento-humano-opt-out-prazo` (CI) |
| opt-out | the same trigger + `STATUS_ALCANCADOS_PELO_OPT_OUT` with `coletando` | `reactivity-dormente.test.ts` + invariant |
| expiration | `fn_encerrar_roteiros_vencidos` (default 72 h, `settings.expira_em_horas`), in the clock and in the cron, with event `roteiro_expirado` | invariant + `atendimento.test.ts` |
| key memo | `moduloLigadoComMemo`, 30 s | `modulos.test.ts` |
| `coletando` in lists | queue, enrollments, cancellation (before 409), outcome-stats, `EnrollmentStatus` | cancel route test |
| validator before claim | claim first; retry does not pay model | `roteiro-no-turno.test.ts` |
| turn on the module before the screen | **decision: REFUSE** call up to PR 3 (`MODULOS_AINDA_NAO_LIGAVEIS`); turn off remains free | `updateModuloDaInstalacao.test.ts` |
| Follow-ups listing itineraries | Standard GET without scripts (`?surface=atendimento` scripts only); screen and follow-up editor the same | `route.test.ts` |
| publisher offering us declined | the FOLLOW-UP palette is already filtered (PR 1); the SCREENPLAY palette is born filtered in PR 3, with its editor | — |

They are for PR 3: screen and guide, PDF of LGPD with personalized fields, contact form,
the router choosing route, and taking `fluxos_atendimento` from `MODULOS_AINDA_NAO_LIGAVEIS`.

# PR 3 — SCREENS (fragment `capacidade_nova` with credit)

1. Switch at `/admin/sistema` (`app/admin/(protected)/sistema/_form.tsx`), like the one on
   external database.
2. "Service flows" screen (list + editor reusing the follow-up editor), with
   palette filtered by surface (only Start/Question/Skill/End), without the trigger bar
   follow-up, "How to use" guide with trigger words and chaining. door in
   `lib/navigation/registry.ts` with `modulo: "fluxos_atendimento"` (without key, without door
   and 404). The menu follows decision (d) of doc 48.
3. Contact and conversation form: "Itinerary" section with the summary assembled (`montarResumoDoRoteiro`)
   and the trail legible; `coletando` label in queue; Follow-ups do not list `atendimento`.
4. Router: choose the route of an intention.
5. PDF of the holder (LGPD) with the contact's custom fields.
6. `.changes/` `capacidade_nova`: "Work by @vgamkt, clipped from PR #1130."

# PR 4 — PROOF

1. `test:db` on the green IC with the PR 1 invariant and a new one covering PR 2 (cancellation
   by handoff, expiration).
2. Spec Playwright `tests/e2e/customer-service-flow.spec.ts` (fresh install, key on
   via the screen, script created via the screen, client responds via webhook, data appears on the form,
   anonymize by screen blanks) — enter `SPECS_PARTE_*` of `e2e.yml`.
3. Update `docs/testing/user-journey-map.md` and the map `docs/architecture/`.

## PR 3 — execution (2026-09-24, branch `feat/fluxos-atendimento-telas`)

| Item | Done | Where to try it |
|---|---|---|
| 1. switch | `/admin/sistema` with the key; `MODULOS_AINDA_NAO_LIGAVEIS` empty | `updateModuloDaInstalacao.test.ts`, e2e |
| 2. screen + editor | list and editor at `/app/ai/atendimento` (404 with the module turned off); palette by `NOS_DA_SUPERFICIE`; no follow-up trigger/handoff; Home panel with triggers, attempts and deadline; End with "at the end" and chain (without itself); rewritten guide. Port: catalog entry with `modulo` and WITHOUT `sidebar` (decision d of doc 48) | `NodePalette.test.tsx`, `EndForm.test.tsx`, `PublishBar.test.tsx`, e2e |
| 3. record and conversation | `GET /contacts/[id]/roteiros` + `RoteirosDoContato` (inbox form and panel), assembled summary of the fields; "Collecting script responses" in queue | `roteiros-do-contato.test.ts`, `route.test.ts`, `RoteirosDoContato.test.tsx`, e2e |
| 4. router | intention points to a script (commit ported from author) | — (author's screen) |
| 5. PDF LGPD | snapshot and PDF with `custom_fields` | `lgpd-pdf-campos-personalizados.test.ts` |
| 6. fragment | `capacidade_nova`, credit to @vgamkt | `pnpm release:conferir` |

Not done in PR 3: the readable trail of `roteiro_*` events in the queue (no label in
`eventos-legiveis.ts`); the PDF shows the field's technical key (the question label lives in the
graph). The e2e spec reproduces the shift with engine functions, without worker or model.

### Adversarial review of #1573 (2026-09-24) — fixed in PR 3

| Found | Repair | Proof |
|---|---|---|
| B1 port visible with module turned off | `NavHub.modulosLigados` became mandatory (the compiler charges from every hub; AI, CRM and Analysis started to send); route selector on the router disappears with the module turned off | `app/app/ai/page-module.test.tsx` (NavHub real), `routers/[id]/_client.test.tsx` |
| B2 link router → discarded script | schema accepts `flow_pointer_id`; the two recorders insert the column and refuse script from another company or outside `atendimento` (422, nothing deleted) | `tests/unit/roteador-grava-o-roteiro.test.ts` |
| Spanish for "at the end" | 4 labels in the dictionary + test that charges each one | `EndForm.test.tsx` |
| anonymity form | the route returns an empty list (valid for form and conversation) | `contacts/[id]/roteiros/route.test.ts` |
| PDF LGPD | own section with the question label (or the readable key); CPF only on the document line | `lgpd-pdf-campos-personalizados.test.ts` |
| cycle A → B → A | publish rejects a chain that returns to the script | `validate-publish.test.ts`, `tests/api/followup-flows.test.ts` |

They remain for PR 4: the list cache when duplicating; the router edge → turn on the map
`roteiros-de-atendimento`; reading repeated at `lib/followup/edit.ts`; the cycle that a
ROLLBACK version would close (the fix only checks in the publication); the INSERT of
`ai_router_members.flow_pointer_id` against real Postgres (the PR 3 test is via the route with
fake database).
