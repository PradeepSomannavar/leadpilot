# Schedule configuration by service

The list uses the registered services, without a second registration of titles. `Configurar [nome]` opens Service, Schedules, Google and Blocks. The name/duration form remains its own operation. Accounts Google and general rules are after the list, in collapsed sections.

Tabs keep controls mounted. Browsing does not save, activate services, or request synchronization. Schedules summarize day/date, time, duration and capacity; the edition maintains a weekly schedule and date exceptions. Additional options maintain professionals, features and spindle. Validation errors reveal the corresponding collapsed tab and controls.

The target calendar is identified first by name, then by account. Selected fonts remain visible; other eligible sources are collected. Capacity remains per service: sharing calendar does not create global limit. Timetable consultation, reservation, human confirmation, communication and publication remain separate facts.

## Optional general title

The manager can define up to 80 characters in **Title of the agenda area**, in the general rules. Empty uses `Agendamentos` in the interface language. Service names and proper title are free text, never HTML or translation keys. No titles are sent to agent or reviewer contexts.

`PATCH /api/v1/settings/agenda-apresentacao` strictly accepts `{ "title": "Consultas" }`. Requires session and role `manager` for existing authorization, respects write lock on support and uses active session organization. The body does not accept organization or other configurations. Writes only `organizations.settings.agenda_presentation.title`, preserving the other keys, including other keys of the presentation object. Empty writes `null`; there is no migration.

Comparing the original settings during the update prevents loss due to concurrent writing; no match returns 409 and asks for reload. Failed reading, missing organization or incompatible settings format prevent recording. The audit only records the presence of an individual title. The strict deadline route remains independent.

## Compatibilidade

This interface depends on the schedules per service. Does not change the engine, schema, reservation payloads, expected revisions, idempotence, calendar eligibility or contexts. Draft services remain inactive. Individual types continue in the previous flow. Users who only read do not gain manager operations.
