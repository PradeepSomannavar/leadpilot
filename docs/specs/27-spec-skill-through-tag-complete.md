# Spec 27 — The skill by tag, complete: the tag arrives before the answer

Status: **DELIVERED WITHOUT SLICE 2** (maintainer's decision at #3468: selection by business
remains for future proposal; the skill continues reading the conversation and contact). Continuation of PR #3230 (`feat(skills): a skill também
entra pela etiqueta da conversa ou do contato`, merged on 10/23/2026, in
1.89.0). #3230 handed over the trigger; This spec closes the holes that prevent
trigger in practice.

References to the code cite the symbol; when they bring line, it has been checked
in main `40db34708` (24/10/2026). The operating numbers were measured on a
installation 1.89.0 in production, in a single organization, on 10/26/2026 between 08:50 am and
09:12 am (Brasília), with read-only query and always filtered by
`organization_id`.

## The problem, in one sentence

The skill enters through the tag, but **no one puts the tag at the right time**: the
prospecting does not record the branch in the contact, the agent makes the appointment late (and sometimes in the
place that the skill does not read), and the operator has no way to test a skill that only
enters by tag.

## What was measured

| # | Measurement | Result |
|---|---|---|
| M1 | Prospecting conversations with industry etiquette (conversation or contact), before any manual correction | **6 of 198** |
| M2 | Tag recordings made by prospecting agent within 30 days (`api_audit_log`, `mcp.tool_called`, `crm_manage_tags`) | 44 in total; **3** with the branch |
| M3 | Of the 44 recordings, how many were in the **business** (`target_kind: lead`) | **13** — invisible to the skill (the matcher only reads conversation and contact) |
| M4 | Actual prospecting agent shifts on 10/26 at 8am (almost all follow-up reminders, no new message from client) | 17 shifts; branch skill entered **6**, all by old message word, none by tag |
| M5 | `skill_activations.trigger` in the organization | `hard` 208, `probe` 13 — there is no way of knowing how many entered through the tag |
| M6 | **Test** button with skill that only enters via tag | does not enter: `etiquetasParaOMatcher` returns `[]` when there is `preview` |

Where is each cause in the code:

- **Prospecting does not label.** `criarPegadaDoCandidato` (`lib/prospecting/store.ts`)
  create contact (`createContactHandler`, without `tags`), business
  (`createLeadHandler`) and conversation (`beginServiceAtOrigin`, which already records
  `active_ai_agent_id` and `metadata.prospecting_campaign_id`). The campaign branch
  exists (`prospecting_campaigns.search.niche`) and is not going anywhere.
  `campaignConfigSchema` (`lib/prospecting/schema.ts`) is `.strict()` and has no
  label field.
- **Tag marked in the shift is only valid in the following shift** (limit 3 declared in the
  #3230): `etiquetasParaOMatcher` reads the labels before `matchSkills`, in
  start of shift (`inbound-turn.ts`, `skillMatch`). In prospecting the first
  turn is the first answer, the most important.
- **Reminder has no new message**: the matcher signal is
  `recentInboundSignal` (the latest inbound, old ones); the skill only enters through
  label or by old message word (M4).
- **Business tag not active** (limit 1 of #3230): the query
  `etiquetasParaOMatcher` joins `conversations.tags || contacts.tags`. The agent
  writes to the business when it chooses `target_kind: lead` (M3), and the node
  `edit_lead_tag` of follow-up flows always records in the business.
- **Preview does not read label** (limit 2 of #3230): `if (preview) return [];`.
- **Telemetry does not separate** (limit 5 of #3230): tag matching records
  `trigger='hard'`, the same as the keyword; to CHECK
  `skill_activations_trigger_check` only accepts `hard` and `probe`.

## What changes

### 1. The prospecting campaign writes labels to the contact before sending

- `campaignConfigSchema` wins `contact_tags`: **optional** list of up to 5
  tags, normalized by `normalizarTags` (`lib/contacts/tag-normalizada.ts`,
  lower case, 40 characters). Absent = today's behavior, byte for byte (a
  comparison of `activateCampaign` between the saved and sent config continues
  valid for old campaign).
- On the campaign screen (`app/app/prospecting/_client.tsx`, step
  configuration, in both modes: by conversation and manual), field **"Document Tags
  contact"**, pre-filled with the standard search niche (`search.niche`)
  when it fits (up to 5 parts, each with up to 40 characters), and editable.
  Niche that doesn't fit leaves the field empty instead of recording a cut label. O
  help text says what it's for: "skills with these tags go into
  from the first response."
- In `criarPegadaDoCandidato`, right after `contactId` exists (contact
  new **or** reused by `contatoDaCampanha`) and **before** sending, call
`fn_contato_adicionar_etiquetas(p_org, p_contato, p_etiquetas)` — the same
  atomic join that the `add_tag` action uses (`lib/automation/actions/add-tag.ts`,
  migration 0682). If `adicionadas` is non-empty, output `contact.tag_added`
  as the action `add_tag` issues. Junction failure does not bring down the approach: logs
  notice and follow (the skill still enters per word).
- Applies to both input modes (`funnel_entry` `on_start` and `on_send`):
  both go by `criarPegadaDoCandidato`.
- **Campaign already started:** new action `adjust_tags` on the route
  `/api/v1/prospecting`, with the same ruler as `adjust_pace` (only campaign
  paused, audits `previous` and `next`). Valid for contacts created from then on
  onwards; whoever has already been addressed is not rewritten.

This solves, in prospecting, limit 3 (the tag already exists in the first
shift) and reminders (the label is on the contact when the reminder runs).

### 2. The skill also reads the business label (NOT delivered)

Outside of #3468: the same person with businesses in two niches would activate the skills of both in
same conversation, and an old purchase could activate skill. Valid as a proposal, waiting for
explicit selection rule.

- `etiquetasParaOMatcher` starts to add the tags of the contact's business
  turno: the open ones (`crm_leads.status = 'open'`); without an open business, the most
  recent. The contact is that of the shift conversation (`conversations.contact_id`, the
  same join that the query already makes), always with `organization_id` in the three
  tables; nothing comes from the request body.
- Continues opening failure: reading error becomes a warning and an empty list.

This closes limit 1 and makes the 13 writes of M3 and the node
`edit_lead_tag` of the streams.

### 3. The Test button accepts mock labels

- `testRunSchema` (`lib/ai/agents/validation.ts`) wins `sample_tags`: list
  optional, same normalization and ceiling of 20.
- `TurnPreview` wins `tags?: string[]`; `etiquetasParaOMatcher` returns
  `preview.tags ?? []` instead of `[]`.
- In the test panel (`app/app/ai/agents/[id]/_components/TestPanel.tsx`), field
  "Conversation Etiquettes (Simulation)".

This closes limit 2: the operator proves from the screen that the skill enters through
label.

### 4. Telemetry tells where the skill entered

- `matchSkills` returns the reason for each match (`palavra` or
  `etiqueta`); when the two get married, it is worth `etiqueta`.
- `skill_activations.trigger` accepts `tag`. new migration
  `20261106103005_9230_skill_activations_trigger_tag.sql`, change CHECK to
  `('hard','probe','tag')`, idempotent, with `-- manifest:` in the header and
appendix in `supabase/baseline.sql`.
- The turn trait (`traco-do-turno.ts`) already adds `trigger` per skill, so `tag` reaches the trait data. **Showing "entered via tag" on a screen is outside this spec**: today no screen displays the `gatilho` field of the trace (measured by searching `app/` and `lib/`).

## Outside this spec (on purpose)

- Prompt, skill and reminder text for each organization: it is configuration,
not product.
- Router that reclassifies prospecting conversation, list of templates
signature deleted upon login renewal, campaign instruction repeated in
every turn: measured in the same session, are not from the skill engine by
label; They go in their own specs.
- Reevaluate the matcher mid-shift when the agent puts a tag: with the
item 1, prospecting does not need this; in conversations that the customer begins to
keyword remains the door.

## Slices (one PR, one commit per slice)

1. `feat(prospeccao): a campanha grava as etiquetas do contato antes de abordar`
— schema, `criarPegadaDoCandidato`, `adjust_tags`, screen, tests.
2. (outside #3468) `feat(skills): a etiqueta do negócio também ativa a skill`.
3. `feat(skills): o Testar aceita etiquetas simuladas` — preview schema,
`TurnPreview`, panel.
4. `feat(skills): a ativação registra que entrou pela etiqueta` — migration
(triple), `matchSkills` and recording.

## How to prove it

- **Unit, with sabotage** (each one turns red without the repair line):
  - `criarPegadaDoCandidato` with `contact_tags: ['estetica']` calls the join with
new and reused contact; without `contact_tags`, it doesn't call.
  - `campaignConfigSchema` without `contact_tags` = same output as today.
  - `adjust_tags` refuses running campaign and audits `previous`/`next`.
  - `etiquetasParaOMatcher` does not read conversations from another organization (two tenants).
  - Preview with `sample_tags: ['estetica']` matches the skill of `any_tags: ['estetica']`.
  - Match by tag writes `trigger='tag'`.
- **Invariants:** the migration passes the two majors of Postgres of the CI.
- **On the screen, as a layman** (fresh bench from `baseline.sql`): create campaign,
see the pre-filled field with the niche, start, check the label on the form
of contact before the first message; in Agent Test, simulate the
tag and see the active skill in the test result.
- **In the original measurement installation**, after deployment: repeat M1 with the
new contacts (meta: every campaign contact with `contact_tags` is created with the
  etiqueta) e M5 (aparecer `tag`).

## Destino

**Core.** Without `contact_tags` and without skill with `any_tags`, nothing changes; the
tag query only runs when a loaded skill has `any_tags`
(as it is already at #3230).

— Paulo Lima Jr
