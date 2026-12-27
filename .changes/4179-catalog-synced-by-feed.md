---
impacto: capacidade_nova
secao: adicionado
titulo: Sync the catalog from the reseller's feed with an optional module that is off by default
---

Server administrators can enable the Catálogo sincronizado por feed module under Recursos opcionais. Once enabled, each company's Products screen includes a Catálogo por feed section where users can paste the JSON or CSV feed URL published by the reseller's inventory system, preview the changes, and sync. From then on, the server fetches the feed every 2 hours, creates new products, updates changed prices and inventory, and deactivates products removed from the feed without deleting any products. An empty feed, or a feed with no recognizable items, deactivates nothing.

The section shows the last fetch and the changes it made. After three consecutive failures, an alert opens in the notification center and clears automatically on the next successful fetch.

When the module is off, as it is by default, nothing changes: the section is hidden, the route responds as not found, and no feeds are fetched, even for companies that registered a feed URL before the module was disabled. Installation operators do not need to take any action.

Credit: @webtecnica, who implemented synchronization (#4179, issue #3587).
