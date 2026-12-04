# Import and export flows (follow-ups and scripts)

> Status: implemented. Routes `GET /api/v1/ai/followup-flows/:id/export` and
> `POST /api/v1/ai/followup-flows/import`; rules in `lib/followup/portabilidade.ts`.
> Ready example: [`exemplos/fluxo-de-exemplo.fluxo.json`](exemplos/fluxo-de-exemplo.fluxo.json)
> (a test ensures it matters and publishes: `tests/unit/followup-portabilidade.test.ts`).

Setting up a flow on the canvas is delicate: a loose connection, a dead-end branch and **Publish**
refusal. Exporting and importing lets the flow become a **file** and return, in this or another account
(another organization, another installation), without redesigning anything.

## On screen

In **AI Agent › Follow-ups**, **Flows** tab (and on the service flows screen, when the
module is connected):

- **Export**, on each card: download `nome-do-fluxo.fluxo.json`.
- **Import flow**, next to "New flow": choose the file (or paste the content), give another
  name if you want, and import.

The two buttons appear for **manager** role or above, as Duplicate and Delete. Using the API, export
accepts any member (the file doesn't show anything that the flow screen doesn't already show) and import requires
manager, the same as creating flow.

## What happens when importing

1. **The file is validated by the SAME rules as the editor.** Type of each box, limits of each
   field (minimum wait of 5 minutes, up to 60 boxes, up to 120 connections, connection that points to box
   non-existent, repeated id…). File rejected records nothing, and the screen lists each problem with the
   path to the field, for example `flow.graph.nodes.3.config.duration_ms: …`.
2. **The flow is created as a DRAFT.** It is never published upon import and does not send a message to
   nobody. To go live, it goes through **Publish**, with the same conference as any stream
   hand-drawn (path to the end, covered exits, chosen stage…).
3. **Each account reference is checked.** See next section.
4. **Free name:** if a flow with the same name already exists, the imported one gets "(imported)".
5. **Audit:** registers `followup_flow.imported`, with counts and pending codes, never
   message text.

The file **doesn't** have subscriptions, published versions, agent links or the "Active" status.

## References to things in the account (steps, models, people)

Some boxes point to account records by internal identifier. In another account these
identifiers do not exist, so the file also contains the **name** of each thing mentioned (section
`references`). Upon import, for each reference:

| Situation | What does importing do |
|---|---|
| The record exists in this account (import in the same account) | Keep it. |
| It doesn't exist, but the name matches **a** record here (without differentiating accents and capital letters) | Call the registry here and let it know ("automatically adjusted"). |
| Does not exist and the name does not match, or matches two or more | Don't guess: clear the field (or return to neutral value) and show **"resolve before publishing"**. |

Case by case:

| Where | No match |
|---|---|
| **Move lead in the pipeline** (destination stage) | Destination is empty; Publishing requires choosing. |
| **Condition** "Lead stage" | The rule stays, and the Publish the refusal (step not found) until you choose the step. |
| **Action › model** (`template_id`) | The id is left out and the pending issue is **blocked**: choose the model in the editor. Publish does not check the model, so this check is from the import screen. |
| **Action › AI message › booking model** | The reserve model comes out. If the long wait requires a reservation, Pubar charges. |
| **Internal reminder › responsible** | Becomes "owner of the lead" (the person's email is not included in the file). |
| **End › start next flow** | It becomes "do nothing". |
| **Trigger "pipeline step"** | Trigger returns to **Manual** (does not fire alone) and the issue blocks. |
| **Trigger "Absence confirmed by the team"** with non-existent type of commitment | Returns to **Manual**. Removing just the missing type would make the trigger valid for all types, silently. |

**Archived** step counts as non-existent: Publish does not accept archived destination.

What **is not** checked, because it does not point to the account record: the `media_url` of an Action (the URL goes as is; if it points to the storage of the source installation, check if it is still accessible), the `key` of a rule `lead_date` and the `save_to` of a Response (custom field names: create the field with the same name in the destination account) and the `skill_name` (the skill must be installed).

## The file format

```json
{
  "format": "followup_flow",
  "version": 1,
  "exported_at": "2026-10-17T12:00:00.000Z",
  "flow": {
    "name": "Retomar quem parou de responder",
    "surface": "followup",
    "handoff_policy": "pause",
    "trigger_config": { "kind": "silence", "params": { "threshold_minutes": 1440 } },
    "graph": { "nodes": [ … ], "edges": [ … ], "settings": { … } }
  },
  "references": {
    "stages": { "<uuid>": "Proposta · Funil de Vendas" },
    "templates": { "<uuid>": "Boas-vindas" },
    "flows": { "<uuid>": "Agendamento" },
    "event_types": { "<uuid>": "Consulta" }
  }
}
```

- `format` and `version` are mandatory and fixed.
- `surface`: `followup` (default), `crm_automation` or `atendimento`. A single service itinerary
matters with the **Service Flows** module connected in the installation.
- `handoff_policy`: what the flow does when one person takes over the conversation: `pause` (pause, the
default), `cancel` (ends) or `allow` (continues).
- `references` is optional. A handwritten (or AI) file without this section is valid:
references become pending instead of being linked by name.
- Maximum size: 512 KB.

A file can be written from scratch following the catalog below. Importing is the safest way
from creating a large stream, because the error appears with the exact path before anything is written.

## Bot catalog: everything a flow can have

The source of truth is `lib/followup/graph-schema.ts` (shape of each box) and
`lib/followup/api-schemas.ts` (triggers). This catalog describes these files; if they diverge,
they win.

### Structure

- `graph.nodes`: from 2 to 60 boxes. Each has `id` (single), `type`, `label` (1–60 characters),
`position` (`{ x, y }`, just drawing) and `config` (depends on the type).
- `graph.edges`: up to 120 connections. Each has `id` (unique), `source` and `target` (box IDs that
exist), `priority` (integer, default 0) and `condition` (through which exit of the source box it leaves).
- `graph.settings` (optional): see [Stream Settings](#configurações-do-fluxo).

Every object is **strict**: unknown key is rejected (this is what catches typos).

### Gatilhos (`trigger_config`)

| `kind` | On screen | When it fires | `params` |
|---|---|---|---|
| `manual` | Manual | Never alone: An automation rule ("Start Message Flow"), AI agent, or API enrolls the contact. | — |
| `webhook` | Automation (Webhooks) | By a rule in Webhooks. | — |
| `lead_created` | Lead created | When a business is born. | `{}` (optional) |
| `stage_change` | pipeline Stage | When the lead enters a stage. | `{ "stage_id": "<uuid>" }` |
| `silence` | Silence | When the contact is silent. | `threshold_minutes` (5–10080), optional `max_silence_minutes` (ceiling: only recent silence), `reentry_pause_minutes` (pause before restarting for those who have already gone through the flow), `reentry_pause_basis`, `max_enrollments_por_contato` (1–50: how many times in total the flow can restart for the same contact), `exige_resposta_da_equipe` (`true` = only reaches those who the team has already responded), `segments` |
| `inbound_after_silence` | Customer returned | When the contact writes again after a period of interruption. | `threshold_minutes` (minimum 1 hour, maximum 90 days), optional `segments` |
| `case_opened` | Agent asked for help | When the agent opens a case. | `{}` (optional) |
| `appointment_no_show` | Foul confirmed by the team | When the team confirms the absence of a commitment. | optional `event_type_ids` (empty = all types) |

Everyone accepts `cancel_on_reply` (`true`/`false`): `true` closes registration on the first response
contact instead of going with the flow. Absent is worth `false`, except in `appointment_no_show`, where absent
value `true`: the fault sequence always stops when the patient responds.

A service script (`surface: "atendimento"`) only publishes with trigger `manual`: it starts with
trigger word (`settings.gatilhos`) or by the router.

### Boxes (`type`) and `config` of each

| `type` | On screen | What does it do | `config` |
|---|---|---|---|
| `trigger` | Trigger / Start of flow | Entry point. One per stream. | `{}` |
| `wait` | Wait | Pause. | Fixed: `{ "mode": "fixed", "duration_ms": 300000…7776000000 }` (5 min to 90 days), optional `immune_to_reply: true` (the customer's response **does not** shorten the wait; for long cadences), optional `ate_o_horario: { "start": "09:00", "end": "18:00", "weekdays": [1,2,3,4,5] }` (the wait only **ends** on these days and times, in the organization's time zone; if it expires outside, it continues until the next opening — 0 = Sunday). Inteligente: `{ "mode": "smart", "min_ms", "max_ms", "guidance"? }` (a IA escolhe dentro da faixa). |
| `condition` | Condition | Decide the path based on the lead's state. | `checks` (1–10 rules), `combinator` (`and`/`or`, default `and`), `branching` (`combined` = Yes/No outputs; `per_check` = one output per rule, each rule with an `id`). |
| `ai_classify` | Classify (IA) | Wait for the response and the AI chooses a class. | `classes` (1–8 names), `grace_timeout_ms` (minimum 15 min: time to respond), `target` (`last_reply`/`summary`), `hint` (hint for AI, up to 500), optional `branches` (stable ids; see [Outputs](#saídas-de-cada-caixa-ligações)). |
| `match_reply` | Answer (text) | Wait for the answer and decide via text, without AI. | `branches` (1–8, each `{ id, label, op: "eq"/"contains", pattern }`), `grace_timeout_ms` (minimum 15 min), optional `save_to` (`{ "kind": "contact_name" }` or `{ "kind": "lead_custom", "key": "campo" }`) and `if_exists` (`skip`/`overwrite`/`confirm`). |
| `repeat` | Repeat | Repeat the `body` section N times, with N taken from the last reply (number or word). | `{ "max_count": 1…20 }` |
| `action` | Action | Send message. | Text: `{ "mode": "text", "body": "…" }` (up to 4000), optional `media_url` (image, video, audio or document via URL; `body` becomes the subtitle — in the audio, voice note, there is no subtitle). AI: `{ "mode": "ai_message", "prompt_hint": "…", "fallback_template_id"? }`. Model: `{ "mode": "template", "template_id": "<uuid>" }`. |
| `internal_task` | Internal reminder | Creates tasks for the team; **doesn't** send message. | `titulo` (up to 200), `vence_em_dias` (0–365), `atribuir_a` (`"dono_do_lead"` or `{ "usuario_id": "<uuid>" }`), `prioridade` (`low`/`medium`/`high`/`urgent`). |
| `move_lead` | Move lead in the pipeline | Moves the card to another stage **of the same pipeline**. | `stage_id` (empty in drafts; required to publish), `lost_reason` (required when moving to a lost stage). |
| `edit_lead_tag` | Edit lead tag | Writes tags to the lead. | `tags` (up to 10, up to 60 characters each; empty only in drafts). |
| `collect` | Question | *(customer service scripts only)* A field the AI asks about in the conversation. | `key` (lowercase/numbers/_), `label`, `type` (`text`/`number`/`date`/`boolean`/`select`/`cpf`), `required`, `permite_correcao`, `options` (for `select`), `question`. |
| `skill` | Skill | *(customer service scripts only)* Loads an installed skill for the step. | `{ "skill_name": "…" }` |
| `end` | End | Closes. | `outcome` (`converted`/`exhausted`/`custom`), `note`, opcional `ao_finalizar`: `{ "tipo": "nada" }`, `{ "tipo": "ia", "prompt"? }`, `{ "tipo": "skill", "skill_name" }` ou `{ "tipo": "proximo_fluxo", "fluxo": "<id do fluxo>" }`. |

**Variables in text** (`body`, `titulo`): `{{nome}}`, `{{primeiro_nome}}`, `{{contact.name}}` and
other contact fields, `{{lead.title}}` and other deal fields. Inside a `repeat`:
`{{volta}}` (the current lap) and `{{voltas}}` (the total).

### Condition rules (`checks`)

Each rule is `{ "field", "op", "value" }`, with optional `id` and `label` (`id` is required in `per_check`).

| `field` | What compares | Useful operators |
|---|---|---|
| `lead_stage` | Lead's current stage (`value` = stage id) | `eq`, `neq` |
| `tag` | Lead tags (`value` = the tag) | `eq`/`contains` = "has the tag"; `neq` = "does not have" |
| `steps_taken` | How many steps has the lead already taken in the flow | `eq`, `gte`, `lte` |
| `last_outcome` | Last class chosen by a `ai_classify`/`match_reply` | `eq`, `neq`, `contains` |
| `lead_date` | A date in a custom lead field (`key` = field name, e.g.: `fim_teste`), per calendar day in the organization's time zone | `passou_ha` N (the date is today or is N days or more in the past; N = 0 includes today), `falta_para` N (N days or more are left). Only these two operators are valid for `lead_date`. |

Missing data never satisfies a denial, and an empty or invalid date field always answers "no": a lead that has not yet been classified **doesn't** pass through
`last_outcome neq "quente"`.

### Outputs of each box (connections)

The `condition` of a call tells which exit from the **origin** box it leaves through:

| Original box | Outputs | How Link Writes |
|---|---|---|
| Any single outbox | Always | `{ "type": "always" }` |
| `condition` combined | Yes, No, Other cases | `{ "type": "cond_result", "value": true }` / `false`; `always` |
| `condition` `per_check` | One per rule, None of them | `{ "type": "branch", "branch_id": "<id da regra>" }`; `always` |
| `ai_classify` (without `branches`) | One per class, No response, Other cases | `{ "type": "class_match", "value": "<classe>" }`, `{ "type": "class_match", "value": "no_reply" }`; `always` |
| `ai_classify` (with `branches`) / `match_reply` | One per branch, No response, Other cases | `{ "type": "branch", "branch_id": "<id>" }`, `{ "type": "branch", "branch_id": "no_reply" }`; `always` |
| `repeat` | Next round, It's over, Other cases | `{ "type": "branch", "branch_id": "body" }`, `"done"`; `always` |

`always` is the "other cases" output: the engine only uses it when nothing else works, and never sends the
lead by two at the same time. Reserved ids (do not use as rule/branch id): `else`, `no_reply`,
`true`, `false`, `body`, `done`.

### Flow Settings

`graph.settings` (all optional):

| Key | What is it for |
|---|---|
| `somente_interno` | The entire flow doesn't talk to the customer; The Post refuses any shipping box. |
| `gatilhos` | *(script)* Up to 30 words/expressions that start the script when they appear in the message. |
| `max_tentativas_pergunta` | *(script)* How many times a question is asked without an answer (1–10, pattern 3). |
| `expira_em_horas` | *(script)* Deadline, without customer message, for the script to expire (1–720, default 72). |
| `pode_recomecar` | *(script)* The script can start again for those who have already completed it. |

## By API

```bash
# Exportar (sessão do navegador)
GET /api/v1/ai/followup-flows/<id>/export
→ { "data": { "file_name": "….fluxo.json", "file": { …arquivo… } } }

# Importar
POST /api/v1/ai/followup-flows/import
{ "file": { …arquivo… }, "name": "opcional" }
→ 201 { "data": { "flow": { …rascunho criado… }, "pendencias": [ { "codigo", "bloqueia", "no", "referencia" } ] } }
→ 422 { "error": { "code": "invalid_flow_file", "details": { "problemas": [ "flow.graph…: …" ] } } }
```

Pending codes: `etapa_remapeada`, `etapa_nao_encontrada`, `modelo_remapeado`,
`modelo_nao_encontrado`, `modelo_reserva_removido`, `responsavel_trocado`, `proximo_fluxo_remapeado`,
`proximo_fluxo_removido`, `gatilho_trocado_para_manual`. `bloqueia: true` = stream should not go live
without you solving it.
