---
impacto: nada_mudou
secao: adicionado
titulo: Negotiation price table with starting prices and limits per procedure, imported from a spreadsheet
---

The database now stores a price table per organization, with each procedure's
code, description, and **starting** price and **limit** in US dollars and reais.
The importer reads `.csv`/`.xlsx` files, shows a **preview** of accepted and
rejected entries (with the reason and row number for each rejection), and only
saves after confirmation. Confirming the same spreadsheet twice does not import
it again, and repeated procedures do not create duplicates.

The UI does not change in this release: there is not yet a screen for opening
the table, and the agent does not yet use it to negotiate. Negotiation
conversations, counteroffer history, and approval above the limit come later.
Contributed by @webtecnica (#4643).
