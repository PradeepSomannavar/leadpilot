# Intent router takes the card to the right pipeline — design v1

> **Stated on 10/07/2026.** The data (§3.1) is already in `main`: migration 0542 (PR #2290) created
> `pipeline_id` and `stage_id` in `ai_router_members`, with an appendix in `baseline.sql`, and
> `router-config.ts` already read them. The transfer of the entry card also already exists
> (`aplicaDestinoDaIntencao`). It's missing, and it's in its own branch
> (`feat/roteador-card-adicional-entre-produtos`), the "two cards" case of §3.4 item 3:
> `abreCardAdicionalNoFunil` (`lib/leads/opens-card-additional.ts`) and the status `card_adicional`.
> **Input pipeline was solved by the derived alternative**: the pipeline that is not input is input
> no router intent destination (`funisDeProdutoDoRoteador`), no new column
> (question 1 of §8). Customer with deal **won** on another product also wins the new card;
> those who already have a card of any status in their destination do not gain another one. Not verified: proof by
> screen and `pnpm test:db`.

Draft design for the main part of #2155. It's not code. Written from a
actual installation (v1.69.0) and code from `origin/main` (31e9278e3). #2162 already covers the part
small (the "create or move business" rule accepts `lead.tag_added`); this document is the rest.

## 1. The problem, measured

Installation with three funnels (Reception, Investments, Consortium), one agent per pipeline (each with
scope only in the pipeline itself) and an active router at the number of WhatsApp, with two intentions and the
Reception as fallback.

1. New customer writes "Hi": the card appears in **Reception › Sorting**; the router does not work
   intention (`router_outcome: fallback`) and Reception responds.
2. The same client writes "I want to invest": the router classifies **Investments**
   (`classified`) and the right agent responds.
3. **The card continues in Reception › Triage.** The product agent only writes in the pipeline itself,
   so stage, label, fields and follow-up by stage do not work for this client.

Causa: `ai_router_members` holds agent, intent, description, examples, position and
`flow_pointer_id`. **No pipeline or stage saved.** The resolver chooses the agent and does not touch the card.

## 2. Product decisions

The second card between product funnels was requested by the author of the issue #2480 and approved by the maintainer on 10/14/2026 (option A: enters, with two guards — blocked or anonymized contact does not get a new card, and anyone who has already passed through the destination pipeline does not get another card there, whether or not they have a card open in another product).

- **A contact can have two cards open, one per product pipeline.** Who starts at
  Investments and then a Consortium question (or the opposite) get a second card; the first
  **doesn't** close. Each pipeline tells its story.
- **Input pipeline (Reception) card is transferred**, not duplicated: closed with reason
  canonical transfer, which does not count as a commercial loss.
- **Supported by default.** Intent without configured target behaves exactly as it does today.

## 3. The drawing

### 3.1 Data

Two optional columns in `ai_router_members`, together or none:

- `pipeline_id uuid` — intent target pipeline.
- `stage_id uuid` — stage in which the card is born.

Integrity rules: CHECK "both null or both filled"; the stage belongs to the pipeline and
at the same `organization_id` (composed FK or validation in the API **and** in the bank — the precedent is the FK
composed of `flow_pointer_id`, migration 0394, with `on delete set null`); pipeline or stage deleted
return the intention to the old behavior, without bringing down the router. Triple migration as
the doctrine dictates: file at `supabase/migrations/`, idempotent appendix at `baseline.sql`,
and the `-- manifest: <o quê e porquê>` line in the `.sql` header (the `MANIFEST.md` is historical). Number: next free — turn `pnpm checar:colisao-de-migration`.

### 3.2 Where to decide

`lib/agent-engine/agent/resolve-turn-agent.ts` already returns `flowPointerId` from the married member
(line ~317, `outcome === 'sticky' ? null : …`) and `inbound-turn.ts` (~2449) consumes it. The destination
of pipeline is direct cousin: the resolver returns `destinoDeFunil: { pipelineId, stageId } | null`,
**only** for `classified` and `reclassified` with a member that has a destination. Never stops `sticky`,
`fallback`, `no_match`, `classifier_failed`, `no_router` nor `campanha`.

The `RouterMember` in `router-config.ts` wins both fields; `loadActiveRouter` reads them.

### 3.3 Where to run

On the shift, **before the product agent uses any tool** (next to where the shift already
applies `flowPointerId`). Without this, in the first response after classification the agent will still
sees the card in the wrong pipeline — that's what the measurement showed.

Check note for those implementing: in the engine, `leadId` of the shift is the **contact id**
(`job.contact_id`), not the one on the card. Confirm how the agent locates his card (by scope of
pipeline from the published version) to ensure that he sees the new card in the same turn.

### 3.4 What to do with the card — `garantirCardNoFunil(contato, pipelineId, stageId)`

**Pure** decision function (testable case table) plus a thin layer that talks to the bank:

1. Contact already has an **open** card in the destination pipeline → **does nothing**. Idempotent and never
moves back a card that has already moved forward (resolves "return to Chatting").
2. Otherwise, the contact has an open card in an **input pipeline** → **transfer**: clones to the destination and
ends the origin with the canonical motif `moved_to_another_pipeline`.
3. Otherwise (no card, or just cards in other product funnels) → **creates** a new card at the destination and
**does not close** others. It's the "two cards".

**Entry pipeline = pipeline that is not the destination of any router intent.** This avoids a new
column: Reception is never a destination, so it is an entry point; Investments and Consortium are destinations, so
they are parallel pipelines. A more explicit alternative, if the reviewer prefers: `ai_routers.entry_pipeline_id`.

**Do not write a second "switch pipeline" implementation.** The comment in
`create-or-move-lead.ts` already cites the reason (two would differ in the first change). Extract
`transfereParaOFunil` (today private there) to `lib/leads/`, next to `clonar-para-funil.ts`, and use
the same for both callers. What it already does: checks the destination stage, checks that the origin
has a loss step, creates the clone with title, contact, value, tags and custom fields, and
closes the origin.

### 3.5 Failures and security

- **Open failure.** Error when transferring, cannot silence the service: the shift continues, records
  `log.warn`, and the failure appears where the operator looks (Activity / Executions tab) with the reason. O
  The resolver header itself already defines the router as "strictly additive".
- **Multi-tenant.** The destination comes from the router line (resolved from the channel), never from the network body.
  request or customer text. All reading and writing filters `organization_id`.
- **Antiloop.** What the turn writes cannot trigger the "Reception → pipeline X" rule again or
  another chain trigger; If the transfer emits lead event, it needs to load the
  origin mark (`caused_by_rule` or equivalent) for the existing lock to recognize it.
- **Audit and timeline.** A readable activity on **two** cards ("Taken to pipeline
  Investments by router, intention Investments") using shared constant for the
  type (the column is open vocabulary, without CHECK — see `CLAUDE.md`).

## 4. Screen

On the router screen (`app/app/ai/routers/[id]/_client.tsx`), in each intention, two fields
opcionais: "Take the card to the pipeline" and "Step". Help text in plain language:
"When the customer requests this, the card goes into this pipeline." Zod in the API
(`app/api/v1/ai/routers/[id]/members/route.ts`, `lib/ai/agents/router-members-http.ts`),
`lib/ai/agents/router-members.ts`, `lib/database.types.ts` regenerated, i18n in pt, en and es.
The screen needs an existing navigation port (it's the router's screen, which already has one).

## 5. Expected evidence

- **Unit** of pure decision: no destination; `sticky`; you already have a card at your destination; just card in the pipeline
  input; only card in another product pipeline (two cards); no card; archived pipeline or stage;
  bank error.
- **Invariants (`test:db`)**: isolation between two organizations (fate of one does not reach the
  other); FK/CHECK; deleting pipeline or step returns the intention to the old behavior.
- **E2E on a cool bench, on the screen, with the real agent**: "Hi" → Reception; "I want to invest" →
  card in Investments › stage configured and origin closed as transfer; then "I want
  consortium" → **two open cards**; back to talking about Investments → no new cards, no
  step backwards. According to the repository doctrine, the proof passes through the agent and also through the tool
  direct, and both must agree.
- Run `pnpm test:db` locally (schema); `pnpm gov:verify` **doesn't** cover it.

## 6. Doctrine Checklist

Destino: **core** (the router is intended to be a core resource and today does not fulfill its promise of
deliver the customer to the right pipeline; with just one pipeline, nothing changes). Fragment at `.changes/`
(`capacidade_nova`). Triple migration. Without `console.log`. Zod on every input. i18n complete.

## 7. Out of scope

AI tool to move cards between funnels (prohibited on purpose); move old cards now
stopped at Reception (requests separate action, for example "take to another pipeline" on the card screen);
pipeline field per automation rule.

## 8. Open-ended review questions

1. ~~ Derived or explicit "Entry pipeline"?~~ Resolved: Derived (see status at top).
2. Contact with a **closed** card (gained or lost) in the destination pipeline: open a new card or
reuse `lib/leads/reabertura.ts` reopening policy?
3. Confirm in the code how the agent locates the card after the transfer in the same turn.
4. It is worth a warning when a card remains at Reception for more than X hours (customer who said
"Hi" and disappeared)?
