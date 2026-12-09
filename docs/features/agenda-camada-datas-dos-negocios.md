# Agenda — "Business dates" layer

The Agenda responds to “what is marked”. This layer adds another question of
who works with dates: **what business has a date on this day**. It reads the date fields
of the **business** — the same ones that the pipeline Calendar tab uses — and draws the business in
day of each date, above the grid. The labels are what the pipeline declares.

It's the first slice of #3221: the choice is up to each person, on their own screen, and it's
**remembered** — on/off, pipeline, field and end-field return as she left them,
on any device. Configuration by the administrator and the middle days of a
interval follow in the issue.

## How to use

1. In the Calendar, the **Business Dates** switch is above the grid. He is born
   **off**: no choice, no item and no query.
2. On, choose the **pipeline** and **date field**. Only funnels appear that
   declare business date field; only fields of type *date* of the scope appear
   *business*.
3. Optionally, choose a **second field** (for example, the return). The business
   It also appears on the day of this field.
4. Each item shows the deal title, the field label ("Shipment",
   "Return"), the pipeline and the stage. Clicking opens the deal in the pipeline, where the date is
   edited.
5. The choice is **remembered by person**: close the Agenda and return (here or in
   another device) reopens the layer as you left it. Turning off does not turn off the
   choice — rebind back to the same pipeline and field.

## The choice is saved in the person's `user_metadata`

The site is `raw_user_meta_data` of Supabase, under `camada_datas_dos_negocios` —
the same where the profile records language and zone and where `lembretes_de_tarefa` lives.
Without migration, per PERSON and not per browser (the width of Inbox columns is
the opposite case: there the choice is made by the monitor), and outside of `organizations.settings`,
which would be a worthwhile choice for colleagues in the company.

In reading, the choice is **sanitized against the funnels that the person can choose
today**: archived pipeline, missing field and invalid id return to default, and the
person chooses again — the Agenda never opens with an error because of what was left
recorded. `ligada` is the only one that survives these falls: whoever turned on the layer
I wanted to see it connected, and what no longer exists is just the pipeline/field.

## Limits, on purpose

- **Read only.** The layer does not create, move or change business, it does not occupy time
  free, does not enter `crm_find_free_slots` and does not generate a reminder.
- **Nothing by default.** No fields are chosen by name heuristic
  (`data_inicio`, `data_fim`): the choice is explicit, on the screen.
- **One item per day.** Start and end on the same day saw an occurrence with both
  labels. The days in the middle of a range are not included: the layer marks dates, not
occupation.
- **Field renamed or removed** is no longer valid: the layer forgets the choice and
asks for the field again, with the reason visible (the server responds
`campo_nao_e_data`). Forgetting is also recorded — the next visit is not
  repete o 422.
- **Date that does not exist in the calendar** (`2026-02-31`, `2026-13-01`) is a refusal
explicit: the server responds `data_de_calendario_invalida` (422) before
query the database, and the layer tells you why — instead of showing an empty grid
which would be confused with "no business in this period". The parameters pass
by the canonical schema `datasDosNegociosQuerySchema` (`lib/schemas/agenda.ts`):
`pipeline_id` is UUID, `campo`/`campo_fim` follow the pipeline writing ruler and
`de`/`ate` are real calendar days, with `de <= ate`.
- **Cropping = what the grid draws.** Day, week or month, the same days as the columns
of the grid, whatever the browser zone.
- **Ceiling of 500 trades with date within the cut-out**, in date order. It's gone from that,
the layer warns you that there is more; a large pipeline with old dates does not consume this ceiling.
- **Full date uses the server time zone.** Value with time, coming from API or import,
falls on the day of the stamp in the process zone, not the organization's, and close to the
midnight may appear the next day or be left out of the appointment. Day value
pure (`YYYY-MM-DD`) does not have this limit.
- Reading uses the list of funnels and the visibility that the person already has in the CRM; who
can't see the pipeline, can't see the date.

## Living System Checklist

1. Entrada: `funisComCamposDeData` (`lib/calendar/datas-dos-negocios.ts`), alimentada
by Agenda CSR with the organization's funnels.
2. Output: `itensDaCamada` → `GET /api/v1/agenda/datas-dos-negocios` →
   `CamadaDatasDosNegocios` (`app/app/agenda/_components/`).
3. Registration: none. The layer doesn't write — no auditing, no event, no queue.
4. Visibilidade: `requireRole("viewer", { resource: "crm_leads" })` + policy
   `crm_leads_select` → `fn_can_view_lead` (`supabase/baseline.sql`).
5. Port: switch on the Agenda itself (`data-testid="camada-datas-alternar"`),
above the grid.
6. Anti-death: field that disappeared responds `campo_nao_e_data` and the screen asks again to
choice; network failure shows reason and does not invent item; empty list is said to be
   vazia.
7. Configuration: none new. The fields come from the `settings.fields` of the pipeline; nothing
   env, credencial ou migration.
8. Continuity: does not affect commitment, history, rescheduling or occupancy of the
Google — the grid receives exactly the same list as before.
9. Return: the item leads to the business (`/app/pipelines/<funil>?lead=<id>`), which is where
the date is corrected; the return is the Agenda itself.
10. Mapa: `docs/architecture/agenda-camada-datas-dos-negocios.architecture.json`.
11. Proof: `tests/unit/datas-dos-negocios-na-agenda.test.ts`,
    `tests/unit/agenda-camada-datas-dos-negocios.test.tsx`,
    `tests/unit/agenda-camada-datas-desligada-e-igual.test.tsx` e
    `app/api/v1/agenda/datas-dos-negocios/route.test.ts`.
