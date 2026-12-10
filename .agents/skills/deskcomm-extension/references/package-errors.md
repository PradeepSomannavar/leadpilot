# Why the package was rejected

The parser rejects **the entire package** and deliberately does not identify the invalid field:
the public message never includes bytes or text from the package. Troubleshoot by elimination.
The quickest route is `.agents/skills/deskcomm-extension/scripts/validate-package.sh`, which runs the
same schema locally before you submit anything.

## `extension_invalid_package` — the schema rejected the package

In order of expected frequency (based on reading the schema, not on field measurements; no
third-party packages have been published yet):

| Cause | What it looks like | Fix |
|---|---|---|
| Unknown key | any extra field at the top level or inside `display`, `configuration`, a card, a block, or `action` | remove it; authorship, website, tags, and images do **not** belong in the package |
| `"en"` in localized text | `{ "pt-BR": …, "en": … }` | only `pt-BR` (required) and `es` (optional) |
| Empty or whitespace-only text | `{ "pt-BR": "" }` | every localized text value needs content |
| Character limit exceeded | 101 characters in the title, 2,001 in the body | count **characters**, not bytes |
| Slug with uppercase letters, accents, spaces, or `_` | `publisher: "Minha_Clínica"` | `minha-clinica` |
| Version with extra characters | `"1.0.0-beta"`, `"v1.0.0"` | `x.y.z`, integers without leading zeros |
| Empty `permissions`, duplicate entries, or an unknown name | `["navigation.tarefas"]` | see `lib/extensions/capabilities.ts` for allowed names |
| Nonempty `dependencies` | `["outra-extensao"]` | exactly `[]` |
| Two cards with the same `id` | | each `id` must be unique within the package |
| More than 4 cards or more than 8 blocks | | cut content or split it into two packages |
| Duplicate key in the same object, `//` comment, or trailing comma | JSON that your editor accepts but the parser does not | use strict JSON |

## `extension_incompatible` — the schema passed, but the host rejected the package

The response names one of these six reasons:

| Reason | What happened |
|---|---|
| `host_api_unsupported` | your compatibility range does not include the current host. `{"min":1,"max":1}` on host version 2 is typical — and correct: the package declares which versions it supports |
| `permission_unsupported` | an unknown permission, **or** a card uses an entry point you did not declare |
| `capability_unsupported` | an unknown `capability` |
| `format_version_unsupported` | `format_version` is not 1 |
| `profile_unsupported` | `profile` is not `"declarative"` |
| `dependency_unsupported` | `dependencies` is not empty |

Permission coverage is easy to miss: when adding a card with a new entry point, add its
permission **at the same time**, in the same version.

## Errors that appear later, in the catalog

| Code | What happened |
|---|---|
| `extension_digest_mismatch` | the downloaded bytes do not match the catalog's `sha256`. Usually, the file was reformatted after the digest was calculated (a space, a line break, or an editor saving with a BOM) |
| `extension_version_conflict` | the same version already exists with different bytes. Published versions are immutable; change the version number when the content changes |
| `extension_payload_too_large` | the package exceeded 64 KiB or the limit on depth, nodes, or properties per object |
| `extension_unsafe_origin` | the catalog origin is not allowed (special address, redirect, or credentials in the URL) |
| `extension_card_unavailable` | someone clicked a card the installed version no longer has because you renamed an `id` between versions |

## Errors outside the package author's control

- **`extension_active_limit`, `extension_catalog_limit`, `extension_installation_limit`**:
  installation limits, not package limits (`grep -n ">= 8\|>= 128" supabase/migrations/*_0271_*.sql`).
- **`extension_core_update_in_progress`**: the CRM is updating. Publishing waits for the system;
  removal does not.
- **`extension_removed`**: the installation administrator removed the extension. Organization
  settings are preserved, and reinstalling restores the associations as **inactive**. The
  platform does not make reactivation decisions for an organization.
