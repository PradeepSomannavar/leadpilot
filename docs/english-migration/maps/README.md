# Rename maps

Portuguese name -> English name, one JSON file per area. These files are the input to the W3
rename tickets and the record of what will be renamed.

| File | Shape |
|---|---|
| `03-paths.json` | `moves`: `{ from, to }` for files and folders |
| `04-identifiers/*.json` | `symbols`: `{ file, old, new }` exported/local identifiers |
| `05-db/*.json` | `tables`, `columns`, `values`, `jsonKeys`, `constraints`, `indexes`, `policies`, `realtime`, ... |
| `06-routes.json` | `routes`: `{ from, to, url_from, url_to }`; `external` lists public URLs that must not change |
| `07-contracts.json` | contract fields by section |
| `terms.json` | glossary term -> English term |

Validate before applying:

```bash
node tools/english-migration/check-maps.mjs 79e88b875
node tools/english-migration/check-db-map.mjs docs/english-migration/maps/05-db/W2-DB-*.json
node tools/english-migration/check-contracts-map.mjs docs/english-migration/maps/07-contracts.json 79e88b875
```

Use the base ref (`79e88b875`) for the "old name exists" checks; after a W3 ticket has been
applied, pass `HEAD` instead. `check-maps.mjs` also rejects new names that still contain
Portuguese vocabulary and new names that collide within a file or table.
