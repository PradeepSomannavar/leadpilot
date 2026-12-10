# Module installed — wave 2 of ADR-0002 (D3 + D6)

Status on 19/Sep/2026: **implemented** in migration 0340 (number re-derived in push), stacked on top of #1178 (wave 1: D4, D5 and the
mold). Issue #1114. The law is [ADR-0002](../adr/0002-tables-of-module-in-a-database-only.md); this
document only transforms it into parts.

## What this wave delivers, and what it doesn't deliver

| Delivery | Does not deliver (and why) |
|---|---|
| **D3** — installing a module on the instance creates its tables instantly | The provisioner of a concrete module: no module with tables is in `main`. The first (financial/command) writes his own body afterwards |
| **D6** — reapplying on updates is explicit, and fails high | Installation screen: without a real module, it would be an empty list — what does not exist is not announced (doctrine, nº 11). The screen arrives with the first module |
| The record of which modules are installed | D7 and D8 (compile without tables; LGPD/export/scans) — wave 3 |

**The real consumer** is the financial one, with six PRs waiting. Until it enters, the mechanism
is tested end-to-end by a **test module that only exists in the battery of invariants** — never
at `baseline.sql`, never at a customer's database.

## The pieces

### 1. `public.modulos_instalados` — the instance registration

One line per installed module: name, status (`ativo` | `suspenso`), who installed it and when, the
last reapplication and the reason for a suspension. Without `organization_id`: the cut is by **installation**
(ADR-0002, D3 — owner's decision). Closed at `anon` and `authenticated`.

### 2. `public.fn_modulo_instalar(p_actor, p_operation, p_modulo)` — the installation port

`security definer`, executable only by `service_role`, fixed schema search. In order:

1. checks the database where the actor manages the installation (the same check as the extensions);
2. only accepts module names in the form of a slug, and only if their provisioner **exists** — the list of
   available modules is the set of `fn_<modulo>_provisionar()` functions delivered by the triple
   migration + baseline + MANIFEST. There is no second list to diverge from;
3. takes the lock that coordinates with the core update (the same as the extensions) and checks the
   actor again after her;
4. if the key already has a receipt, return the same receipt with `applied_now=false` — and with another module,
   `extension_idempotency_conflict`. Only then does it check that the provisioner exists
   (`extension_module_unknown`) and refuses if a core update is in progress;
5. calls the provisioner by the name created with `%I` — the name only arrives here after step 2;
6. registers the module as `ativo` and saves the receipt **in the same book as the extensions**
   (`extension_operations`, new type `module_install`, platform receipt);
7. emits `pg_notify('pgrst', 'reload schema')`. Table created at run time is invisible to
   API until PostgREST reloads the schema: without this step the module would be installed and the app
   would get 404 when querying it — "install and use, no waiting" would be false.

### 3. Reapplying updates — two commands, on purpose

The kit applies `baseline.sql` **no single transaction** (`psql -f`, measured in `_common.sh`), and handles
as every line `ERROR` that is not in the list of benign errors (`already exists` and the like) fails.
This decides the design:

- **Command A** — for each installed module, calls the provisioner within a block that
  captures the failure, marks the module `suspenso` with the original message, and **does not relaunch**. How the
  command confirms itself, the suspension mark **persists**.
- **Command B** — if there is a suspended module, raises a `ERROR` with its own text, which does not match
  no benign errors. `update.sh` already collects this type of line and notifies the operator:
  update **doesn't say it worked**.

If it were just one command, relaunching the error would undo the suspension tag along with it; and not relaunch
would let the kit say "upgraded seat". Two commands solve both things without touching the kit.

**Lock dispute does not suspend.** If the provisioner fails for `deadlock detected`,
`could not serialize access` ou `could not obtain lock` — o app no ar disputando a tabela —, o
command A relaunches instead of marking. The entire stride falls apart, and the Postgres text is
exactly what `_common.sh` recognizes as a dispute: the kit applies again. Suspend there
it would take down a module that just needed to wait.

Consequence worth noting: a provisioner that fails with `already exists` — the message
that the kit swallows — **no longer swallows**, because command B changes the text.

## Proof

Invariants in **new files** (`tests/invariants/` is frozen for editing):

At `tests/invariants/installed-module.test.ts`:

- install: refuses anyone who does not manage the installation; refuses module without provisioner; and
idempotent by key; is refused during core update; creates the module table
test with RLS, isolation by organization and without `anon`; and PostgREST receives `reload schema`
(measured by `LISTEN pgrst` on a second connection). Wave 1 template does not apply to a module
fake — it waits for the provisioner in the baseline —, so the properties are measured directly;
- reapply: module whose provisioner fails becomes `suspenso` **and** command B raises an error that
does not match the list of benign items in the kit — measured against `_common.sh`'s own expression,
read from file; lock dispute relaunches without suspending; provisioner who disappeared suspends;
fixed, next reapplication reactivates;
- surface: `fn_modulo_instalar` outside of `public`, `anon` and `authenticated`; the record closed.

In `tests/invariants/suspended-module-the-kit-reporta.test.ts`, the operator path: the two lines
footer, read from `baseline.sql`, applied with `psql -q -f` without `ON_ERROR_STOP` (like
`reaplicar_baseline` does) and filtered by the kit expression. Sane module → nothing accused; module
broken with `already exists` → an accused line, naming the module, and the suspension persists.

**Not measured:** the entire `update.sh` on a VPS with a suspended module (the update screen, the
`status` do run). What is proven is his input — the line that the filter detects.

`pnpm test:db` location before opening; sabotage with predicted count before, and commit before it.
