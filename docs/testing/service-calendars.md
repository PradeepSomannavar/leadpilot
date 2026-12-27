# Service schedules

Expansion is opt-in over `calendar_event_types` and `calendar_appointments`. Each person keeps their reservation; the collective occurrence occupies professional/resource once. The query does not prove reservation, and reservation does not prove communication or publication Google.

## Caminhos reais

- Calendar Settings → **Service and Schedules** → `POST /api/v1/agenda/servicos`: Current manager, organization and review. Weekly scheduling and exception on a date are different; exceptions do not eliminate blockages/conflicts. Existing reservations remain. Resources can be created/changed without deleting reservations.
- Inbox → **Book service** → inquiry → requested people → shared writer `POST /api/v1/agenda/agendamentos`. Either the entire group is reserved in the transaction, or no people are created. The human session uses the authenticated port `fn_appointment_change`; Internal RPCs remains restricted to the server.
- Agenda → **Classes and collective reservations**: grouping by persisted occurrence; rescheduling/cancellation affects the chosen person. Query ceiling and rule saved in the reservation are visible. No-opt-in types preserve individual journey, choice over colleagues, and previous human fit.

## Google and review

Publishing only uses CRM, shared service calendar, or assigned professional calendar. The holder comes from the real connection; a class without a professional does not need a fictitious person in charge. Native claims/leases/revision/ETag/intent/stable event/reconciliation are preserved. Network stays out of the transaction. The managed copy is recognized by the persisted tuple organization/connection/calendar/event, never by title/prefix. Revocation, access and coverage are checked. Service sources use existing crons, without changing personal global choices. Changing the destination does not transfer already published reservations.

A remote edition must respect scheduling, duration and stock. Refusal preserves the original reservation and generates visible conflict, without declaring synchronization of different times. Canceling an existing reservation does not require availability for a new entry. Blocking events do not change the local blocking range: the operator removes or adjusts the blocking via the door itself. The schedule capacity exception remains when switching between the two collective modes.

The factual collector reads only current contact/conversation bookings, with participant, status, saved rule, current revision and verifiable publication. The local factual projection is shareable by consumers, but this contribution does not change the review runtime, consents, or providers. Integration with reviewers belongs to dependent contribution. Other class participants do not go into the context of this contact.

## Proofs and limits

`regras.test.ts` covers zone/programming/duration/capacity. `agenda-servicos.test.ts` uses real PostgreSQL for capacity throughout range, run, atomic group, dedup, markdown/cancellation, pro/crowd resource, locks, coverage, two org, and authenticated creation. `agenda-servicos-update.test.ts` reapplies the baseline with a class already reserved and provides individual preservation and exclusivity. Historical deduplication of the baseline does not displace class participants.

Existing RLS and define fences remain unloosened. Regressions from MCP, Joint Tool, Local Times, Colleagues, Docking, Context, Inbox, and i18n cover the affected integrations. Isolated evidence does not demonstrate universal model accuracy, external delivery, or actual publication. Full gates, normal build, authenticated UI, and directed integration are still required before promotion; the prototype is not proof of the CRM.

`agenda-servicos.spec.ts` uses real session and PostgREST for dashboard/Inbox, capacity by time and grouping. Your shared Google case injects only HTTP transport: the real claims/intent/ETag machine recovers lost response without new event, preserves identity on rescheduling, accepts valid remote change, flags incompatible duration, allows authenticated choice, and cancels even when time is locked. The synthetic receiver does not prove the availability of the real provider.

After there are collectives, the rollback maintains compatible schema and processor. Disabling new entries and patching forward is safe; indiscriminately returning to an image that is unknown to the collective is not a proven reversal. Own backup/image manifest precede promotion; bank restore is not automatic.

## Living System — artifacts

1. Input: current actor/review, schedule and `fn_calendar_service_check` sources.
2. Output: REST/MCP handlers, preview, receipts, crons and factual context.
3. Record: native activity/`fecharOLaco` and audit; configuration audit and Google state persisted.
4. Screen: `ConfiguracaoDoServico`, `ReservarServicoNaConversa`, `ReservasColetivas`.
5. Port: Existing Calendar, Inbox and Calendar Settings.
6. Anti-death: retry/conflict Google and communication via existing Case; Pure consultation does not require follow-up.
7. Configuration: conditional and preview form with reason; Incomplete configuration does not become a vacancy.
8. AI↔human: common facts and real authorship; Free text does not become execution.
9. Return: refusal/revision requests re-consultation; reconnection/reconciliation changes future availability. Veto does not create another reservation.
10. Map: configuration/write/inventory/context have input and output on reconciliation map Google.
