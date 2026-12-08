# Spec — Declared data module (class `data`), wave 1

**Status:** wave **1st delivered** (#2334, `40d03e2de`, 10/08/2026); wave **1b to do**. The decision that
the support is [ADR-0005](../adr/0005-plataforma-de-modulos-de-terceiro.md), accepted on 10/14/2026.
**Written on:** `efed1d574` (02/10) as a proposal. **Rewritten on:** `ccbae41fd` (14/10) as a record of
what was delivered and what is missing.

> Wave 1 delivers the following: a third party publishes a **declarative file**, the administrator of the
> installation installs it, and **real tables, screens and actions from a niche** appear in the product — without a
> line of code from third party running nowhere, no new container, no egress, no RAM
> additional and with the data within the client backup.
>
> **Proof of acceptance of the entire wave (1b):** port the fees module, which is currently code in
> repository, for a declared artifact, **without any PR in Core**. The gaps that this proof will
> reveal are already written in §7.3.

How to read this document: each section says **what is there** (with the path) and **what is missing**. Nothing here
what is marked "exists" is a promise; nothing marked "missing" is built. When in doubt, turn the
command that accompanies the section.

---

## 1. What wave 1 DOES NOT deliver

Said before the rest, because the doctrine prohibits announcing what does not exist:

- no third-party code executes (this is class `connected`, wave 2);
- no external integration, third-party credentials, or provider webhook;
- no message sent;
- no hooks on hot path (intake, drain, shift, send);
- no public storefronts or charges (wave 4);
- no ratings, download counts or telemetry.

---

## 2. The artifact

The same strict JSON package as the extensions, with `profile: "data"`. Still valid: UTF-8, ceiling
bytes, strict parser, no unknown keys, no `null`, declared license, and **no URL**
(the address lives in the revised catalog — ADR-0003 D3). Validation is twofold: Zod on the job
(`lib/extensions/manifest.ts`) and the vocabulary is closed again in the database, in the compiler.

**Artifact ceiling — missing.** Continues at 64 KiB (`EXTENSION_LIMITS.packageBytes` at TypeScript and
`octet_length(p_document) not between 1 and 65536` in `fn_extensions_finish_install`). A niche with
six objects and forty fields is more than that. The decision is to **raise the ceiling**, not compress JSON —
Readable text is what makes catalog review possible. Enter 1b.

### 2.1 Objects and fields

The objects live in the key **`data`**, which the manifest already reserved — no 14th key. The profile
declarative continues to require `{"mode": "none"}`; the data profile uses:

```jsonc
"data": {
  "mode": "declarado",
  "objetos": [{
    "slug": "odontograma",
    "rotulo": { "pt-BR": "Odontograma", "es": "Odontograma" },
    "campos": [
      { "slug": "dente",    "tipo": "inteiro", "obrigatorio": true },
      { "slug": "valor",    "tipo": "dinheiro" },          // vira valor_cents bigint + valor_moeda
      { "slug": "laudo",    "tipo": "texto_longo" },
      { "slug": "feito-em", "tipo": "data" }
    ],
    "refs": [{ "slug": "paciente", "entidade": "contato", "obrigatorio": true, "ao_apagar": "cascata" }]
  }]
}
```

**There is (1a)** — what the validator and compiler accept today:

| Item | Current vocabulary |
|---|---|
| Object Keys | `slug`, `rotulo`, `campos`, `refs` |
| Field Types | `texto`, `texto_longo`, `inteiro`, `booleano`, `data`, `data_hora`, `dinheiro` (becomes `<campo>_cents bigint` + `<campo>_moeda text` with 3-letter CHECK) |
| `refs.entidade` | only `contato` (composite FK `(organization_id, <ref>_id)` → `contacts(organization_id, id)`) |
| `refs.ao_apagar` | only `cascata` |

To check the vocabulary without believing this table:

```bash
grep -n 'export type ObjetoDeclarado' -A10 lib/extensions/manifest.ts
grep -n "modulo_tipo_de_campo_desconhecido\|modulo_entidade_desconhecida\|modulo_acao_ao_apagar_nao_suportada" supabase/baseline.sql
```

Type, entity or action outside the vocabulary **refusal** — never becomes a guess column.

**Falta (1b):**

- object keys `escopo` (only `organizacao`), `unico`, `indices` and `privacidade`
(`{"pessoal": [...], "sensivel": [...]}`) — **the validator today rejects all of them**;
- types `decimal`, `escolha`, `escolha_multipla`, `arquivo`, `imagem` and field constraints
  (`min`, `max`, `opcoes`, `max_bytes`);
- entities `lead`, `conversa`, `compromisso`, `usuario` — the same allowlist as ADR-0005 D3.
**`comanda` does not enter:** since 0619 (09/10) it is the optional module `financeiro`, and an FK for
`sales` would fail where it is not installed. If one day it enters, only subject to the installation of the
module, in the pattern of `financial_entries.sale_id`. `produto` also stays out until there is demand
  measured;
- `ao_apagar: "anula"` — needs `on delete set null (coluna)`; cancel the entire composite FK
would try to null `organization_id`, which is NOT NULL;
- reference **between objects of the module itself** (e.g.: installment → contract) — see §7.3.

`privacidade` is not decoration: it is what connects the object to the cascade of LGPD and to export (§5). Field marked
`pessoal` enters into contact anonymization; `sensivel` adds prohibition on leaving the facility
quando a classe `connected` existir.

### 2.2 Screens

**There is (1a):** a panel on the contact card (`components/modules/FichasDoModulo.tsx`, mounted on
`app/app/contacts/[id]/_client.tsx`), which lists the module records for that contact. He is just
designed where there is data from the company itself — panel without any form does not appear. The module does not
declares no screen for this: it's the host who decides.

**Missing (1b):** declared screens, rendered by the host with the product's own components — the
module **describes**, not draws:

```jsonc
"telas": [{
  "slug": "odontogramas",
  "rotulo": { "pt-BR": "Odontograma" },
  "objeto": "odontograma",
  "vista": "lista",                        // lista | ficha | calendario | quadro | galeria
  "colunas": ["paciente", "dente", "feito-em"],
  "filtros": ["feito-em"],
  "ordem": [["feito-em", "desc"]],
  "acoes": ["criar", "editar", "remover"]
}],
"paineis": [{ "slot": "contato.lateral", "objeto": "odontograma", "vista": "lista", "colunas": ["dente"] }]
```

Slots: `contato.lateral`, `lead.lateral`, `conversa.lateral`. A slot is a place where the host **already**
shows entity information; it is not an arbitrary injection point. The route `/app/m/[modulo]` and the
"Modules" group in the navigation (ADR-0005 D7) are also 1b.

### 2.3 Actions, events and AI tool — missing (1b)

Nothing from this section exists yet. Everything from a closed catalogue, implemented by **host**:

- **Actions**: `criar`, `editar`, `remover`, `mudar_campo`, `lancar_no_caixa`, `criar_tarefa`,
`registrar_na_linha_do_tempo`. The module comprises; never brings logic. `lancar_no_caixa` need
guarantee **single payment** (what `fn_honorarios_parcela_pagar` does today in code), otherwise the proof
of §7.3 does not close.
- **Events issued** by the registry itself: `<objeto>.criado`, `<objeto>.alterado`,
`<objeto>.removido` — enter `event_log` like any fact, and are available as a trigger
automation.
- **AI tool**: declarative and **read-only** (`consultar <objeto> do contato atual`). THE
description the model sees is **host-generated** from the labels, never free text from the package —
third-party text in the prompt has already been rejected in ADR-0003.

### 2.4 Concessions

**There is (1a):** `dados.proprios`, on the same consent screen as the other permissions
(`grep -n 'dados.proprios' lib/extensions/capacidades.ts`).

**Missing (1b):** `contato.ler`, `lead.ler`, `lead.campos.escrever`, `linha_do_tempo.escrever`,
`tarefa.criar`, `caixa.lancar`, `ia.consultar`, with consent by organization in readable sentences
(consent may be narrower). Effective authority = declared ∩ consented ∩ role of the person clicking,
revalidated in the effect transaction (ADR-0005 D4).

---

## 3. O compilador

**There is (1a).** A fixed function, `public.fn_modulo_dados_compilar(p_artifact_id uuid)` (migration
0611 + appendix in `baseline.sql`), `security definer`, executable only by `service_role`. She **doesn't**
generates or writes new function: reads the manifest of the `extension_artifacts` line — already supported, immutable and
audited — and performs direct DDL. It is only called from within `fn_extensions_finish_install`, in the same
installation receipt transaction. Why does the parameter being an id preserve the ADR-0002 D4 is in
0611 header:

```bash
sed -n '1,24p' supabase/migrations/20261008130000_0611_modulo_de_dados_compilador.sql
grep -n 'fn_modulo_dados_compilar' supabase/baseline.sql   # definição, grants e a única chamada
```

Order of what she does today, and the reason for each step:

1. **Validate** — the closed vocabulary is checked in the service (Zod) and again in the database; what does the bank
don't know lift (`modulo_tipo_de_campo_desconhecido`, `modulo_entidade_desconhecida`,
`modulo_acao_ao_apagar_nao_suportada`).
2. **Build the name**: `m_<publicador>_<modulo>_<objeto>`, with `-` becoming `_` **in the publisher and in the module**; the **object** slug enters as is (it may have `-`, which the validator accepts: `^[a-z0-9]+(?:-[a-z0-9]+)*$`). All identifier
passes through `format(%I)`; none of the JSON enters as raw text.
3. **Create table** (`create table if not exists`) with `id`, `organization_id` with FK to
`organizations`, the declared columns, the FKs **composed by organization** — the FK check
ignores RLS, so a simple FK would accept another organization's id — and `created_at`/`updated_at`.
The unique index `(organization_id, id)` on `contacts` that the composite FK requires is created **in the path
from schema** (0611), not on installation: `create unique index` without `concurrently` would stop ingestion.
4. **Close doors**: `revoke all … from anon, authenticated` **before**
`fn_proteger_modulo_provisionado()`. Module table is server-only — reading goes through the
host, never through PostgREST directly.
5. **Protect** (`fn_proteger_modulo_provisionado()`: RLS on, organization isolation, locks
support session — ADR-0002 D5) and **notify PostgREST** (`pg_notify('pgrst', 'reload schema')`).
The reload is asynchronous: for a few seconds after installing, the read may respond that the
table is not in cache. Known and declared limitation in the function body.

**Falta (1b):**

- **name truncation with hash suffix** to fit in 63 bytes (`NAMEDATALEN`), reserved columns
refused, policy name by hash, and **checking who owns** the table before creating — a
module never writes to another's table;
- **`lock_timeout`** in compilation: the FK for `contacts` takes `SHARE ROW EXCLUSIVE`, and the intake of
WhatsApp is on the air;
- CHECK of declared choices, indices and uniques (depends on 1b vocabulary);
- **post-provisioning conference** with ADR-0005 rule (choice 2): third-party module
**suspend and warn**; only the official drops the update (ADR-0002 D6);
- registration of LGPD sections (§5).

What the compiler **never** does: accept raw package identifier, assemble SQL by concatenation of
package text, create role that package names, play core table, or create role.

### 3.1 Update and remove

**Remove exists (1a)** via the extensions path (`fn_extensions_remove_installation`, the same as
`removeExtension` in `lib/extensions/service.ts`): is logical and **preserves data** (non-negotiable 7)
— the panel leaves, the tables remain. Proved by the screen in the second case of e2e (§7.2). Deleting the data is
separate action, which does not yet exist.

**Update missing (1b).** Today the compiler only runs when the installation is complete. The data module **doesn't** go into
`modulos_instalados` (does not appear in `/admin/modulos`) nor in `fn_reaplicar_modulos_instalados`, then
a core update doesn't touch it and a new module version **doesn't recompile**.

- **Update** should recompile the new version, and only when the artifact hash has changed (so as not to lengthen the
window where the app stops). **Compatible** change (optional new field, index, screen) is
applied; **incompatible** (remove field, press type, change FK) is rejected with its own code —
whoever needs this publishes another larger version and migrates, like Core does.
- **Deleting** the data of a removed module is a separate action, with consequences written on the screen and the
LGPD rules of the domain.
- **On/off by organization**: today the cut-off is by installation, and the 0611 header explains why
that `organization_extensions.enabled` does not serve the profile `data` as it is.

---

## 4. Writing and reading

**Existe (1a):**

```
GET    /api/v1/modulos/{modulo}/{objeto}            lista (filtro opcional ?contato=, limite ≤ 200)
```

`app/api/v1/modulos/[modulo]/[objeto]/route.ts`. Organization comes from the session (`requireRole`), never from
URL; the table name is derived from what is installed (`lib/modulos/dados/tabela.ts`), and what is not
home is 404. Since the table is server-only, this route is the **only** read path — the filter by
organization exists only there, in the code.

**Falta (1b):**

```
POST   /api/v1/modulos/{modulo}/{objeto}            cria (Idempotency-Key)
PATCH  /api/v1/modulos/{modulo}/{objeto}/{id}       altera (precondição por revisão)
DELETE /api/v1/modulos/{modulo}/{objeto}/{id}       remove
```

They all resolve the organization of the **cookie or token**, never the body; confer concession and role;
validate against the declared schema; audit with the actor `module` and the named module; and apply the quota in
**bytes**, atomically on write (the free plan is 500 MB for the entire installation). Cursor
opaque in the listing is also 1b.

---

## 5. LGPD, export and scans

**The mechanism exists — and is prior to this spec.** 0485 (28/09) created `modulo_secoes_lgpd` and the
trigger `trg_lgpd_secoes_de_modulo` (`after update of is_anonymized` into `contacts`), which writes the
sections that each module declares, without rewriting the cascade function (ADR-0002 D8). The official module
`financeiro` already registers your section there.

```bash
grep -n 'create table if not exists public.modulo_secoes_lgpd' -A10 supabase/baseline.sql
grep -n 'create trigger trg_lgpd_secoes_de_modulo' -A4 supabase/baseline.sql
```

**Missing (1b), and it is an open gap in wave 1:**

- the compiler **does not register** any section in `modulo_secoes_lgpd`. The fields `pessoal` of a
data module **today is not anonymized** when the contact is. (Deleting the contact erases the chips,
by FK `cascata`; anonymize does not delete.) The fix is for the compiler to register the fields section
`pessoal` in the same step as creating the table;
- **name limit:** `modulo_secoes_lgpd.tabela` accepts a maximum of 41 characters and **does not accept `-`**
(`^[a-z][a-z0-9_]{1,40}$`), less than the 63 that `m_<pub>_<mod>_<obj>` can reach — and the object slug can read `-`. 1b solves both things together (sanitize and truncate, or extend CHECK). Or the
truncation of §3 cuts it to 41, or a migration extends the CHECK — the choice is made together with the
  truncamento;
- **export** that fails to read a module section marks the result as **partial**, never as
  completo;
- the RLS, `security definer` and cascade scans also run on a database **with modules
installed**, otherwise the compiled table will be left out of them. And the **DDL scan at `security definer`**
needs to reach `fn_modulo_dados_compilar` — the current one only reaches `fn_*_provisionar`.

---

## 6. Living system

| Invariante | Hoje (1a) | Falta (1b) |
|---|---|---|
| Entrance | install artifact `data` via extensions path (and remove, preserving data) | activate and consent by organization; create record via screen |
| Output | panel on the contact sheet; `GET` of module route | declared screens and panels, events in `event_log`, reading AI tool, actions |
| Registration | installation receipt at `extension_operations` | audit with actor `module`, timeline activity |
| Screen | panel inside the contact plug (port = the plug) | "Modules" group in the navigation, with port declared at `lib/navigation/registry.ts` |
| Anti-death | artifact that does not compile **does not install** (the compiler runs on the receipt transaction) | post-provisioning conference, module suspended with warning in Central, local switch |
| Loopback | unknown type/entity lifts and entire installation comes back | module that fails to update suspends and warns, without bringing down the core |

---

## 7. How is this proven

1. **Invariants in real Postgres.** Exists: `tests/invariants/modulo-de-dados-compilador.test.ts`
   (table with prefixed name, server-only and isolated by organization; each type becomes the column of the
   vocabulary; Composite FK refusing contact from other organization; tables created in the same
   receipt transaction; the name that the route resolves to is the table that the compiler created). Missing: 63-byte name, sabotage of service validation for the
   from bank to get, quota in bytes, idempotent recompilation, refusal of incompatible change,
   anonymization reaching the field `pessoal` and passing without error where the module does not exist.
2. **On the screen, in a cool VPS-style environment** (`baseline.sql` + `bootstrap-owner` bank). There is:
   `tests/e2e/modulo-de-dados-na-ficha-do-contato.spec.ts` — the tab shows the panel with the label of the
   author; With the module removed, the panel comes out and the plug remains intact. The module is seeded (artifact +
   installation); catalog admission is proven at `extensoes-declarativas.spec.ts`. Missing: activate
   in an organization, create a record on the screen and update the module.
3. **The hard test (1b):** the fees module ported to the declared artifact, installed in a bank
   where it doesn't exist as code, with the same data running. Fees remain as code
   (migration 0480, `fn_honorarios_provisionar`, `fn_honorarios_parcela_pagar`, routes and tools
   MCP).

### 7.3 The gaps that the hard test already has

Measure against the fee scheme
(`grep -n 'references\|constraint\|numeric' supabase/migrations/*_0480_*.sql`). Neither the vocabulary of
1b, as written in §2.1, expresses all this:

| Fees needed | Where does it come in |
|---|---|
| FK between module objects (`parcelas.contrato_id → contratos`) | vocabulary 1b: `refs` for object of the module itself |
| FK for `crm_leads` with `on delete set null` | entity `lead` + `ao_apagar: anula` (1b) |
| FK for `financial_entries` with `on delete set null` | new entity in the allowlist, or the action `lancar_no_caixa` saves the link |
| `numeric(5,2)` for percentages | type `decimal` (1b) |
| Conditional CHECK between fields ("the model has the field") | **not expressed** — either new declarative restriction, or action validation |
| Pay the installment once and post it to the cashier | host action `lancar_no_caixa` with one-time payment |

ADR-0002 D9 already said that "declarative vocabulary does not express the PL/pgSQL functions of the module". If the
step 3 requires any change to the Core beyond what is in this table, the gap it reveals enters
here before the wave is considered ready — that's what he exists for.
