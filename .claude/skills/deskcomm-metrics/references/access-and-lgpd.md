# How to reach the data — and what may leave it

## Where the data lives

- **There is no Postgres on the VPS.** `docker-compose.prod.yml` brings up app, worker, WAHA, Redis, the Redis
  proxy, scheduler, and Caddy. The database is the client's **Supabase**, reached through the
  `SUPABASE_DB_URL` connection string in the installation's `.env` — the **Session pooler** one (port 5432).
- **There is no read-only role** in the product: the app's string is the application role and sees
  all organizations in the installation. That is why **every query filters `organization_id`**, and
  none runs `SELECT *` on a table with personal data.
- One installation may have several organizations (`organizations`): ask for the **name**, discover the id,
  confirm with the person.

## How to obtain access (ask for one thing at a time)

1. **Inside the VPS** (over SSH), in the clone folder: `grep '^SUPABASE_DB_URL=' .env` — use the string
   **without** echoing it into chat. Run queries with `psql "$SUPABASE_DB_URL" -c "…"` or through a
   disposable container: `docker run --rm -i postgres:17-alpine psql "$URL" < consulta.sql`.
2. **Outside the VPS** (agency computer): the person creates a read-only role for you in the Supabase
   SQL editor — it is the least-privilege option, and they must do it:

   ```sql
   create role crm_leitura login password '<senha forte>';
   grant usage on schema public to crm_leitura;
   grant select on all tables in schema public to crm_leitura;
   alter role crm_leitura set default_transaction_read_only = on;
   ```

   Without `bypassrls`, that role sees **zero rows** in tables with RLS (the policy depends on the
   logged-in user). So either the person grants `bypassrls` (`alter role crm_leitura bypassrls;` —
   a high privilege; explain it) or you run from inside the VPS with the app's string. There is no third
   path today without a product change.
3. **MCP alternative** (no SQL): a `dsk_…` token created under Configurações › Tokens de API with
   only the `mcp:read` scope (no `role:*`) gives access to ready-made lists — service queue,
   at-risk leads, cases, follow-ups, improvement proposals. It serves for a snapshot, not for pipeline
   and cost analyses. Warning: the MCP's contact and conversation read actions **return
   personal data** — do not use them for analysis.

Never ask for `SUPABASE_SERVICE_ROLE_KEY` or the Supabase personal token just to analyze: they are not
needed and they widen the blast radius.

## What may go to the model (the boundary of native LGPD)

The product's anonymization erases name, phone, e-mail, CPF, message body, notes, lead title,
custom fields, media — and **preserves** ids, dates, states, values, and counts. That
is the line: **what anonymization preserves may be aggregated and analyzed; what it erases does not leave
the database**.

| allowed | not allowed |
|---|---|
| counts, medians, percentiles, rates | `messages.body`, `lead_checkpoints.*`, notes, reply drafts |
| `direction`, `sent_via`, `status`, `stage`, `outcome`, `purpose`, `vetoed_gate` | `contacts.*` (name, phone, e-mail, raw consent) |
| `value_cents`, `cost_cents`, tokens, latency | `crm_leads.title`, free-text `lost_reason` (treat it as a category: match it against the pipeline's reason list; the rest becomes "other") |
| `crm_leads.source`, pipeline/stage/agent/flow names | the activity query's `contact_phone` (the activity report returns phone numbers in items — use only the totals) |

Anonymized contacts **still count** (counting is acceptable; naming is not). There is no consent
scope for "analysis by an external model" in the product — therefore aggregate is the only defensible path. If the
person asks "read the conversations and tell me what is wrong", that is the `deskcomm-prompt`
guide, with a minimal sample and their awareness.

## Session hygiene

- Queries in `.sql` files in the folder the person indicates; aggregated results in the report;
  no dumps.
- The connection string goes into none of your files, nor into chat; if you need to repeat
  commands, `export URL=…` in the session shell.
- When finishing on a machine outside the VPS: `unset URL`, delete temporary files.
