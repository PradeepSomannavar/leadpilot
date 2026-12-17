---
name: deskcomm-doctrine
description: 'DeskcommCRM coding doctrine — multi-tenancy with RLS, migration triple, channel restrictions, self-hosting. ALWAYS use when writing or reviewing code in this repository, and before answering questions about conventions, schema, tenancy, WhatsApp/WAHA, the installer, or the Definition of Done. This points to the living repository doctrine; it does not replace reading CLAUDE.md.'
---

# DeskcommCRM — coding doctrine

> The source of truth is the root `CLAUDE.md`, read from `origin/main`, not from a summary. This
> skill exists to make you open it at the right time and to carry the three rules that are most
> costly to forget.

## 1. Read before writing

| file | when |
|---|---|
| `CLAUDE.md` | **always**, before any code — contains the changing Definition of Done |
| `VISION.md` | before deciding scope or rejecting a feature |
| `docs/doctrine/` | when changing a channel, agent, or component connected to another |
| `ARCHITECTURE.md` | for the one-page overview |

**Do not trust a doctrine summary — including this file.** The Definition of Done has already grown
from 13 to 14 items; a frozen copy teaches yesterday's rules. Open `CLAUDE.md`.

## 2. The three most costly rules

**Multi-tenancy.** Every tenant-aware table has `organization_id uuid not null` and an RLS policy
`tenant_isolation_<tabela>_all` via `fn_user_org_ids()`. The service role bypasses RLS, so a handler
that uses it must **manually** filter by `organization_id`, resolved from a trusted source (cookie,
JWT, webhook secret, path token), **never from the body**. On the backend, always use `getUser()`,
never `getSession()`.

**Schema changes ship as a triple.** A file in `supabase/migrations/`, an **idempotent** appendix
in `supabase/baseline.sql`, and a `-- manifest: <what and why>` line in the `.sql` header
(`MANIFEST.md` is historical; do not add a new line). The self-host kit applies **only the
baseline**. If a change is not included there, it never reaches the customer installing on a VPS.
A new constraint requires fixing the data **first**, or the clone's `update.sh` will fail.

**No feature may name a provider.** Providers belong in `lib/channels/`. `pnpm lint:channels` is a
gate with a debt list: a new offending file fails, and a file that is now clean but remains on the
list **also** fails.

## 3. The non-technical axis

Monetization is **self-hosted on a VPS**, not subscription-based: the installer is the customer.
A change can be technically flawless and still be rejected: a new env var without a default breaks
fresh installations, a required paid service breaks the business model, and the worst failure is a
**green failure** — a probe reports success while measuring a different path from the one users take.
With a product people install themselves, they may never discover it is broken.

## 4. Before saying "done"

Passing tests do not prove behavior. Sabotage the line you fixed and confirm the suite turns
**red** — a test that does not fail protects nothing. Also state what you **did not** measure; this
is what separates measurement from anecdote.

If the user journey you tested passes through an **AI agent**, a passing agent test does not prove
the underlying layer works. Every acceptance case that passes through the agent **must be paired**
with a direct measurement of the tool, using the **same raw text**. The pair is the unit, and both
measurements count only when they agree. If they disagree, you measured the model. The rule is in
[`docs/doctrine/paired-verification.md`](../../../docs/doctrine/paired-verification.md).

## Non-goals

This file does not list workflow commands — there are no `/fix-bug` or `/add-module` commands in
this repository. It does not describe the folder structure or file-naming conventions: the previous
version was generated automatically and taught `snake_case` with relative imports, while the
repository uses kebab-case with the `@/` alias. The accurate details are in the up-to-date
`CLAUDE.md`; this file cannot promise otherwise.
