# The definitions — the ones the product uses, and the pitfalls that distort the reading

Measured in the code in September 2026 (v1.17.0). Table and column names are the real ones from
`supabase/baseline.sql`.

## Three "handoffs", three numbers

| where | counts what |
|---|---|
| Uso e orçamento | only `event_log.event_type = 'ai.handoff_triggered'` (legacy runtime) |
| Evolução da IA | `agent_inbox_items.kind = 'handoff'` (current engine) **plus** the `event_log` above |
| Desempenho › Atrito | `crm_lead_activities.type = 'handoff_triggered'` |

This guide's definition: **add `agent_inbox_items` (current engine) and `event_log` (legacy)**, as
Evolução does — and state it. Handoff **has no `agent_id`**: attribution per agent is a proxy through the
conversation's current agent (`conversations.active_ai_agent_id`), which may have changed afterwards.

## "Won" and "lost"

- Desempenho and Atrito: `crm_leads.status` by `closed_at`; **leads owned by the agent do not enter**
  Won/Lost per attendant (the filter requires `owner_user_id`).
- Evolução: agent state transitions (`lead_state_transitions.to_stage`), which is something else —
  the agent's step, not the pipeline stage.
- This guide's definition: `crm_leads` by `closed_at`, all owners, with `owner_kind` separated.

## Time zone

- `organizations.timezone` (default `America/Sao_Paulo`, **not validated** on write) is the definition for the
  Atividades screen and for this guide. Uso and Evolução group by **UTC day**; the monthly budget too.
- The number's sending window is `channel_knobs.window_start_hour/window_end_hour` in
  `channel_knobs.timezone`; the **agent's** hours are another field (`trigger_config.filters.business_hours`)
  and outside them the turn is postponed, not lost.
- Always `at time zone o.timezone` in queries; if the time zone is invalid, say so and use
  `America/Sao_Paulo`.

## `sent_at` is not `created_at`

Inbound: `sent_at` is the WhatsApp timestamp; outbound: `sent_at` is the moment of enqueueing, and real
delivery is in `delivered_at`. Uso counts received messages by `created_at`; Atrito by `sent_at`.
This guide's definition: `sent_at`.

## Who replied

`messages.direction` + `messages.sent_via` (`ai`, `user`, `external_device` = phone, `automation`,
`crm`, `system`) + `sent_by_user_id`. The Desempenho screen measures "first reply" only from a human
(`sent_by_user_id` filled in) — AI is left out. This guide separates AI × human × nobody.

## Groups and archived

No product metric function filters `conversations.is_group` or `status = 'archived'`.
This guide filters `is_group = false` and treats `archived` as closed.

## Abandonment depends on "now"

"Abandoned" compares `last_outbound_at` with `now() - N horas`: the same period yields a different
number depending on when the query runs. Record the measurement time in the report.

## Cost without a price

`llm_calls.cost_cents` is **null** when the model is not in the price table (gateway, OpenRouter
with an unknown id). `sum()` hides it; always print `count(*) filter (where cost_cents is null)`
next to it. Cost is in **dollar** cents.

## Empty `agent_id` in history

`llm_calls.agent_id` only started being recorded after a fix; old calls have no
agent. The `ai_agent_runs` table is empty in the current engine — that is why the "Uso das capacidades" screen per
agent tends to show zero, not because the agent used nothing.

## Open vocabulary

`crm_lead_activities.type`, `llm_calls.purpose`, `crm_leads.source`, `lost_reason` have no
restriction in the database: a `group by` may return values outside the list. Show them as they are, without
"correcting" them.

## Anonymized records

An anonymized message body becomes a fixed text — two anonymized messages in sequence
look like a "re-ask" to the product's similarity metric. Counters include anonymized messages;
text rates, do not trust them.

## Silent caps

Uso reads at most 50 thousand rows; Evolução 50 thousand (with a warning); Radar 500 leads. In a large
organization, the screen truncates; the direct query does not. If the numbers diverge from the screen, that is it before
any other hypothesis.

## "Derived" requests

The `demandas` entity was created after conversations; earlier history was filled with
`aberta_em = conversations.created_at`. Request lifetime analyses mix two
shapes — cut by the period after the entity existed, or state it.

## Follow-up: flow × promise

Flows (`followup_enrollments`) record an outcome (`converted`, `replied`, `exhausted`,
`opted_out`, `handoff`). The agent's return promises ("volto amanhã", `cron_jobs`) do **not**
record an outcome — "replied within 48 h after the return" is an inference, and this guide states it.
