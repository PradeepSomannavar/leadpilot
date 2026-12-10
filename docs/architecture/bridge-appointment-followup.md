# The bridge between scheduling, follow-up and Radar

Contract implemented in Task6 of community 360, migration 0224. The CAL-W0-PONTE audit of 2026-08-30 indicated a rule without consumers; This document now describes executable grafting. History and past measurements remain in Git.

## Presence and time

`calendar_appointments` keeps contact/conversation, time and status. The operator records attended/absent after the start; cancellation remains operational. `fn_appointment_change` validates organization, effective role and observed review. `auth.uid()` provides authorship; API body and tools do not impersonate the operator. Certified inbound text can accompany the commit as evidence, without automatic inference of meaning.

The review changes with time, link, cancellation and outcome. Notes, sync checkpoints, and Meet metadata do not increase it. Source, actor, message and moment of outcome reference existing data; the timeline and audit store human action. References deleted due to retention become null, without undoing the recorded fact.

`organizations.settings.agenda` uses shared schema and UI in Settings → Calendar: `confirmation_delay_minutes` (10 by default) and `unknown_protection_minutes` (1440). The horizon cannot be shorter than the initial expectation. Invalid legacy values degrade to defaults, without interrupting the sweep.

The existing follow-up cron calls `fn_appointment_confirmation_sweep`. After the end + initial wait, notice opens for appointment/review; snooze resolves and reopens the same warning. After the horizon, climb the unknown. Time never changes state to fault nor initiates recovery.

## A protection rule

`lib/calendar/protection-followup.ts` calculates future/ongoing commitment/pending attendance/expired protection. Another living commitment continues to protect the contact. After the horizon, only exceptional protection ends; the unknown is visible on the Radar and Central.

Consumidores: `silence-sweep`, engine, message automations, text inline, daemon jobs, callbacks, Radar and score. `lib/calendar/effect.ts` carries proactive purpose in internal context to the `beforeSend` of the canonical message handler. No public schemas support bypass. The adapter Supabase reads pages sorted by ID until the page is empty; a short page does not prove absence, as PostgREST may truncate it below the requested threshold. Reading unavailable postpones diagnosis; does not produce a falsely healthy score. Dedicated link/reminder for Tasks7/8 must have its own internal producer, preserving attendance and authorization safeguards.

A transport that has already accepted the message cannot be undone. Guards are reevaluated immediately before taking effect; queued/failed are not send completed. Shift deliberately without sending ends with `turn_skipped` and a visible reason, without inventing sending or repeating indefinitely the CRM mutations carried out.

## Foul confirmed → terminal decision

The internal event `appointment.outcome_confirmed` has consumer `followup-gatilho-presenca.v1`. `fn_appointment_recover` validates the event, organization, appointment and review under org/contact mutex. Private receipt `appointment_recovery_receipts` and sign up are atomic. Apt published flow starts in the pinned version; no fit flow, multiple pointers or other live flow (including paused) generate visible terminal results. There is no incidental precedence by UUID or hidden wait for vacancy. Retry after releasing the seat does not initiate declined recovery.

The receipt retains the original result and `invalidated_at` when interrupted. RLS/ACL allow SELECT only service_role; internal commands write. The detail route first proves access to the appointment by the session and only then projects the receipt by org/id/revision. `source_event_id ON DELETE SET NULL` retains the decision after expungement. Missing event never grants new start, with or without receipt.

Distinct canonical inbound, certified under the Task4 mutex, invalidates recovery when `sent_at >= date_trunc('second', outcome_recorded_at)`. Previous history is ignored; two subsequent responses out of order remain valid. In the same second, distinct identity counts as return. When the provider omits timestamp, the ingestion uses its fallback: there is no canonical data capable of separating history from live input in this case. There is no classifier or extra counter.

Certification invalidates the receipt before the consumer or interrupts registration already created, including paused and `cancel_on_reply=false`. `messages.created_at` is not used as a certification order: a transaction can start before the end and acquire the mutex afterwards. The DB test reproduces this order.

## Job, loop and callback

The engine already writes a key `node_id:steps_taken` in each step event. The job's internal payload now carries `source_step_key`, its enqueue key. There is no new revision/epoch: rechecks increment the existing counter and remain valid, while any subsequent step that advances/terminates that execution invalidates the job even if the flow returns to the same `node_id`.

`fn_followup_job_current(org,job,enrollment,node)` validates the tuple, state, retrieval source, and enqueue event. Only canonical keys of the step are included in the comparison; registration receipt key is not a step. Old job without marker or whose source event was purged fails closed; the consumer does not recapture the current generation. Trigger protects client writing in follow-up jobs and step events; the job marker and link are immutable also for internal updates.

`jobId` and `JobClaim { worker_id, acquired_at }` track the context until transport and callback. The claim PG returns `locked_at::text` to preserve microseconds; inline captures the value returned by UPDATE. No edge recaptures the owner/instant of the current line. `fn_followup_claim_current(org,job,worker,acquired_at)` requires running state and exact acquisition: reaper or reclaim, even by the same logical worker, invalidate the old executor. `fn_followup_apply_step` validates claim and generation under mutex + job line lock and combines enrollment CAS + event in the same commit. Old callback does not leave an orphan event, does not resurrect cancellation and does not advance a later loop. Inline settles terminal retry/warning atomically with the original acquisition; absence of token fails closed. The PG queue also compares acquisition on executor completion/cancel/fail/defer operations.

Inline and daemon use `lib/agent-engine/edge/crm/send-ledger.ts`: the `(job_id,seq)` intent determines the ledger, metadata.idempotency_key, and internal message ID. Retry by the other executor reconciles the same receipt, including after submission accepted and callback unavailable. `queued` tries the same message again; `sending` does not double in-flight transportation; only sent/delivered/read confirms sending.

## Surfaces and authorization

Calendar, contextual entry via Inbox, Central notice and Radar open `/app/agenda?compromisso=id`, even outside the current week. `DetalheDoCompromisso` shows presence, evidence, snooze, result/impediment and interruption; follow-up opens the existing dossier. Revision is captured when you start drafting or deciding. Polling can show the result asynchronously, but revision change blocks the old edit until explicit discard and revision. CAS declined also preserves the lock. Trigger configuration is in the existing follow-up editor and the lack of configuration is explained on the screen.

The detail GET projects the existing `time_zone` into the appointment. The time range and customer-service record use this time zone and the interface's canonical language (`useTagDeIdioma` → `tagDeIdioma`); `formatRange` preserves the end date when the range crosses midnight. Changing the language does not change the instants, authorship or revision. The frontend test uses an English/Honolulu browser, a São Paulo appointment and an actual PT→ES language switch.

Human radar uses authenticated `createClient()`. For agent, demand candidates with lead are validated in their own batch under RLS + org; limited cold pool is not authorization. Leadless demand requires visible linked conversation. Counts are after clipping. Full management/support preserves org-wide vision; viewer/readonly remains 403. Runtime/MCP preserves internal context and shared computation.

Final local test on 2026-09-06: The seven `tests/e2e/agenda-presenca-recuperacao.spec.ts` cases passed the production build, including crons, two-way receiver, acquired due, protection beyond a thousand lines, Radar RLS, and two sessions. Selected evidence and limits on `docs/testing/user-journey-map.md`; commands, logs and reconciliation of rounds in `.superpowers/sdd/comunidade-360/task-6-report.md`. The controlled HTTP receiver proves transport, not actual pairing/delivery of WhatsApp or Google consent. Edge map: `followup-dossie.architecture.json`.
