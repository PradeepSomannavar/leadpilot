# Features — Mentioned but not found

WARNING: these items were MENTIONED in the CHANGELOG but were not found in the menu or code. They may have been renamed, moved, or removed. Do not claim they exist.

This list covers CHANGELOG mentions that could not be verified.
Entries through 1.79.0 were checked against the menu and code on 2026-10-10.
The menu and code take precedence over this file. To check subsequent changes, run
`bash scripts/buscar.sh <palavra>` from the skill directory.

| Feature | Since | What is known | Evidence |
|---|---|---|---|
| Extension theme | 1.70.0 | A declarative extension can contribute a theme. (Organização → Extensões) | Searched for “theme”, “tema”, “gancho”, and “hook” in lib, app/app/extensions, and docs; found no theme hook |
| Avatar dot legend | 1.70.0 | The colored dot on the list avatar explains what it means. | Searched for “2075”, “bolinha”, and “legenda” in app, components, and lib; found no legend |
| Messaging panel | 1.41.0 | The Mensagens button is available as users navigate, with search, channels, and a compact customer-service view. | Searched for “painel flutuante”, “compacto”, and “docked” in components and app; found no panel |
| Extra reasons removed | 1.35.1 | The unused field was removed from Organização; reasons are created under Etapas do funil. (CRM → Etapas do funil, moved from Organização) | app/app/settings/tenant/pipelines/_client.tsx:Motivos de perda (separados por vírgula) |
| External cron timer | 1.8.0 | A cron service calls periodically so follow-ups can run without the scheduler. (External timer runbook) | docs/runbooks/cron-externo.md was removed; relogio-http.md covers only the internal scheduler |
