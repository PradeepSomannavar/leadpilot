# The package contract, field by field

A package is **one JSON file**. There is no ZIP, folder, `package.json`, build, or dependency
installation. The authority is `lib/extensions/manifest.ts` — this document is a reading of it, and
when the two disagree, the code is right:

```bash
grep -n "EXTENSION_LIMITS" -A 16 lib/extensions/manifest.ts   # os limites numéricos
sed -n '/^const manifestSchema/,/^  .strict();/p' lib/extensions/manifest.ts   # o schema
cat lib/extensions/capabilities.ts                             # portas e permissões
```

## The JSON before the fields

The parser is strict, and it rejects **the entire package** — never a single field:

- UTF-8, no comments, no duplicate key in the same object, no `__proto__`, `prototype`, or
  `constructor` as a key.
- No HTML, script, SQL, CSS, expression, or asset URL. **All text is rendered as text** —
  writing `<b>` shows `<b>` on the screen.
- No NUL and no malformed Unicode.
- Structural limits (`EXTENSION_LIMITS`): depth **12**, **20,000** nodes, **32**
  properties per object, **65,536 bytes** (64 KiB) per package.
- Compressed transport is refused in this profile.

## Manifest fields

No field is optional, and **an unknown key rejects the package**. Order does not matter; spelling
does.

| Field | Rule | Note |
|---|---|---|
| `format_version` | exactly `1` | it is the **format** version, not yours |
| `profile` | exactly `"declarative"` | the only profile that exists |
| `publisher` | slug `^[a-z0-9]+(?:-[a-z0-9]+)*$`, 2 to 64 characters | who publishes; no uppercase, accent, or space |
| `name` | same slug format | `publisher` + `name` + `version` is the identity |
| `version` | SemVer `x.y.z`, integers without leading zeros, up to 64 characters | no `-beta`, no `+build` |
| `license` | exactly `"MIT"` | |
| `host_api` | `{ "min": n, "max": n }`, positive integers, `min <= max` | the window **you** guarantee; see below |
| `permissions` | non-empty list, no duplicates, from the closed vocabulary | it is what the screen shows to whoever will accept |
| `dependencies` | exactly `[]` | an extension that depends on an extension does not exist |
| `data` | exactly `{ "mode": "none" }` | the package stores no data; it is the only option |
| `display.title` | localized text, up to **100** characters | appears in the list and at the top of the guide |
| `display.summary` | localized text, up to **400** characters | |
| `display.category` | `productivity`, `sales`, or `service` | |
| `display.icon` | `ListChecks`, `BookOpen`, or `Lightbulb` | the list is closed; a custom image is refused |
| `configuration` | `{ "density": "comfortable" \| "compact", "show_description": bool }` | these are the **initial defaults**; whoever administers the organization changes them later |
| `contributions.crm_cards` | up to **4** cards, `id` unique among them | it may be an empty list, and such a package does nothing |

### Localized text

```json
{ "pt-BR": "obrigatório", "es": "opcional" }
```

Only these two keys. No `en`, no `pt`, no `pt_BR`. The text must have content after
trimming whitespace, and the limit counts **characters** (not bytes). Without `es`, those who use the CRM in Spanish
see pt-BR with a marker that there is no translation.

### `host_api` — the window you guarantee

The current host is the `HOST_API_VERSION` constant in `lib/extensions/manifest.ts`
(`grep -n "HOST_API_VERSION =" lib/extensions/manifest.ts`). A package is compatible when
`min <= host <= max`.

The window is **your declaration**, not decoration: saying `{"min":1,"max":1}` means "I guarantee
this up to contract version 1", and on a newer host the package becomes incompatible — which is
correct. Packages written for the multi-port vocabulary declare `min` 2.

An active guide that becomes incompatible **does not silently disappear**: the screen warns and points to management.

### `permissions` and `capability` — the pair that must add up

The vocabulary is in `lib/extensions/capabilities.ts`, and it is closed on both sides:

| `permissions` (what you declare) | `capability` (what the card's button requests) | Opens |
|---|---|---|
| `navigation.tasks` | `tasks.open` | Tarefas |
| `navigation.inbox` | `inbox.open` | Conversas |
| `navigation.kanban` | `kanban.open` | Funil |
| `navigation.contacts` | `contacts.open` | Contatos |
| `navigation.agenda` | `agenda.open` | Agenda |
| `navigation.radar` | `radar.open` | Radar |

**Every capability used in a card must be covered by a declared permission.** Using
`inbox.open` without declaring `navigation.inbox` is refused — at installation, activation, and rendering.
The reason is not bureaucracy: the permission list is what the screen shows **before** someone accepts the
extension, and a port used without being declared hides exactly the information that screen
exists to provide.

Declaring a permission that no card uses is allowed and is noise — whoever installs reads one more port
than the extension opens.

**The package never supplies an address.** It names the port; the host translates the name into a destination that is
a constant in the code. There is no URL field, no prefix, no "custom destination" — and there will not
be one: ADR-0003 refuses free addresses "forever", because it would reach the screens where the
installation stores secrets with all tests green.

### A card

```json
{
  "id": "slug-estavel",
  "title": { "pt-BR": "até 100 caracteres" },
  "description": { "pt-BR": "até 400 caracteres" },
  "icon": "BookOpen",
  "blocks": [{ "heading": { "pt-BR": "até 100" }, "body": { "pt-BR": "até 2.000" } }],
  "action": { "label": { "pt-BR": "até 100" }, "capability": "inbox.open" }
}
```

- `id` is **stable identity across versions**: it is what the guide URL carries. Renaming the `id` in
  version 1.1 breaks the link someone left open (`409 extension_card_unavailable`).
- Up to **8** blocks per card. The list may be empty — the card then has only a title, description, and button.
- The button is mandatory: every card has an `action`.

## The catalog entry

The catalog is another file, and it is what whoever administers the installation admits through the UI. Each entry
repeats part of the manifest and adds what proves the bytes:

```json
{
  "publisher": "…", "name": "…", "version": "…", "license": "MIT",
  "host_api": { "min": 2, "max": 2 },
  "display": { … },
  "permissions": ["…"],
  "sha256": "64 hex do arquivo do pacote",
  "byte_length": 3246
}
```

The check is **byte by byte**, and the permission list is compared **in order**. Reformatting the
package JSON after publishing (one space, one line break) changes the `sha256` and the download is
refused with `extension_digest_mismatch`. Publishing the same version with different bytes is
`extension_version_conflict` — a new version requires a new number.

`.agents/skills/deskcomm-extension/scripts/validate-package.sh` prints the ready entry, with the digest and size calculated from the bytes
you have just validated.

## Ceilings that are not in `EXTENSION_LIMITS`

They live in migration `0271` and in the download client. The commands, because the numbers age:

```bash
grep -n ">= 8\|>= 128" supabase/migrations/*_0271_*.sql   # catálogos, preparações, ativas por organização
grep -n "DOWNLOAD_TIMEOUT_MS" lib/extensions/download.ts  # prazo total do download
```
