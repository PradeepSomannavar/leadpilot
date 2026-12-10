# Identification of those responsible for the agenda

Profile name after trim, if it is non-empty text; otherwise, email from the same user. Without both: “No name or email” with full ID to distinguish options. Reading unavailable: separate warning with full ID. Text is rendered as text, never HTML. Account Google does not define CRM user identity.

Configuration uses non-revoked members of the active organization by the session client. GET agenda/people maintains minimal role current agent, query and scope; it only enriches IDs already authorized. Administrative reading is restricted to these IDs and validates the returned ID. The DTO keeps full_name (name-only) and adds display_label, without exposing metadata, telephone number, last access or separate email. No identity fields appear in logs. The nomesDosAtendentes global helper and its consumers remain intact.

IDs selected, colors, permissions, availability, links, Google, engine and contexts do not change. There is no migration or profile change.

Destino: core; identification is necessary for common operation, without extension. Input: active members and Auth from the same user. Outputs: responsible/professionals in settings and filter/agenda form. Port: Existing Calendar and Settings navigation. Failure: distinguishable label, failure count without PII and new reading on next load; does not record fallback or invent name. AI/human continuity and automated decisions: untouched. Living System Checklist: reading without mutation, explicit state and existing paths preserved; does not create an isolated journey.
