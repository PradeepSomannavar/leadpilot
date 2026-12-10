# The next step in the new demand in the language of those who read it — on-screen proof of the PR #2040

Captures from @jmpo, backing PR's statement #2040: the next step that `fn_service_inbound` records in the new demand ("Reply to new customer message") appears in the reader's language, and the next step written by a person comes out as they wrote. Production build (`next build` + `next start`), Supabase local with `baseline.sql` applied from scratch, optional envs missing.

- `before-dashboard-es-upstream-main.png` — before, at `main`: user in Spanish, "Casos abiertos" panel showing the text in Portuguese.
- `after-01-dashboard-es.png` — then: the same panel in Spanish, "Responder al nuevo client mensaje".
- `after-01b-requests-es.png` — the entire demands section, in Spanish.
- `after-02-requests-pt.png` — the same panel with the user in Portuguese: the usual text.
- `after-03-written-by-person.png` — next step written by a person, user in Spanish: comes out as written.
