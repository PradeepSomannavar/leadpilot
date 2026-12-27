# Calendar reminder sender

## Contract

`calendar_event_types.reminder_channel_session_id` is optional. Priority:

1. Channel configured in the type, for all your reservations.
2. `calendar_appointments.conversation_id` Channel, checking organization and contact.
3. Unlinked: Organization's only eligible message channel.

Explicit/linked channel disconnected, archived, paused or outside the free text window does not permit number changes. Two eligible in automatic are ambiguity, without stamp or shipping. Reading error also prevents sending; it is not absence. Exact count protects against list truncating by PostgREST.

The time, content of reminders, steps, cooldown, native sending guards or stamp are not changed before sending. No sender can be deduced from tags, title, person responsible or last conversation. The field is born null; no legacy data is remapped.

## Multi-channel operation and deletion

With two or more eligible channels and no channel of the type or valid conversation in the reservation, the automatic is prevented and the Center indicates the necessary configuration. Configure the sender for each type that receives manual reservations; there is no need to change appointments or fabricate conversations. With a valid link, other eligible channels do not prevent sending.

Archiving, pausing or disconnecting the channel preserves the link and prevents silent switching. Physically deleting the session only clears `reminder_channel_session_id`; organization, service, duration, price and reminders are preserved. The type returns to the automatic selection described above: valid conversation first, or only eligible. If there is only one other eligible channel left and there is no linked conversation, that channel can be chosen; To maintain an explicit choice, configure the fallback before deleting. If there is ambiguity or conversation without a valid channel, sending will continue to be prevented.

Automatic reading preserves accurate counting and reads the organization's unarchived WORKING channels. The ten-line ceiling was deliberately removed so as not to confuse a partial list with the complete set; no performance gain was measured. Truncated list and reading error guards remain mandatory.

## Live system

- **Input and reading:** Settings › Schedule types (`page.tsx`, `_client.tsx`) and GET `/api/v1/agenda/tipos`.
- **Writing:** POST/PATCH from the same API, manager role, channel validation and native auditing `agenda.tipo_criado/alterado`.
- **Isolation:** organization/channel composite foreign key, also for service_role; RLS of types preserved.
- **Consumer:** cron `agenda-reminder` → `resolverRemetenteDoLembrete` → canonical message handler.
- **Visible failure:** `atualizarAvisoDeRemetente` opens an item `other` in Central. Partial index prevents two open notices for the same reservation.
- **Resolution port:** `inbox-destino.ts` projects link to scheduling types after checking organization, existence of reservation and manager role.
- **Return:** correct sender allows the next attempt within the deadline; successful choice resolves the warning. Cleaning via RPC closes expired, canceled, deleted or disconnected reminders. Anonymization trigger removes reference from warning; export LGPD includes the new reference.
- **Does not resurrect:** existing stamps remain; warning cleaning does not rearm steps. Without a consumer after a partial update, the RPC failure appears in the cron log.

## Provas

Pure decision tests, full cron path with captured transport, API, selector via real tree React and PostgreSQL invariants. Proof React is not declared as proof of browser or full installation. Evidence of execution and limits are in the contribution report.
