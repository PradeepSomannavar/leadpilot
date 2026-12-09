# File-based workflow (for technical users or agencies) — what exists today and what does not

## What code confirms (September 2026, v1.17.0)

- The API key (`dsk_…`, Settings › API Tokens screen) works **only** at the MCP endpoint
  (`/api/mcp`). MCP has operational actions (leads, messages, calendar, cases, memory), but **no**
  configuration actions: it cannot create agents, versions, routers, follow-ups, knowledge sources,
  or credentials.
- All configuration routes (`/api/v1/ai/**`, `/api/v1/pipelines/**`) require an **admin session
  via cookie** — the same one used by the UI — and reject sessions without the second factor when
  two-step verification is enabled for the user.
- Publishing an agent is a database function executable only by `service_role`. It validates an
  active, validated credential from the same provider (or an installation key with an explicit
  flag), a number with WORKING status, and a model that exists in the catalog and is not deprecated.
  A published version is **immutable**.
- A knowledge source created with SQL **is never indexed**: indexing starts from an event emitted
  only by the route, and requires a running worker and an embeddings key.
- AI credentials cannot be created with SQL: they are encrypted with the installation key
  (`AI_CRED_AES_KEY`) and only become "validated" after background validation runs.

That is why this guide configures things **through the UI**. SQL is for **reading** (auditing what
was configured), not for setup.

## What you can do with files today

- **Read and verify**: with the installation's `.env` connection string (`SUPABASE_DB_URL`),
  aggregate queries show what exists — agents and published versions, routers and members, active
  flows, sources and indexing status, published memory. The `deskcomm-metricas` guide provides
  ready-to-use queries.
- **Prepare content**: the complete package (prompt, paired FAQs, documents, intents, described
  flows) lives in files that users paste into the screens. This guide generates that content.
- **Import product skills**: upload a `.zip` containing `SKILL.md` (name, description, keywords)
  via AI › Skills › Import.

## What does NOT exist (and could be a next step if the maintainer decides)

A `pnpm cliente:montar <pacote.json>` script that runs on a machine with the repository,
`node_modules`, and an `.env` pointing to the customer's installation (service role), then calls
the same internal functions as the UI — create a pipeline and stages with the agent map, upload
sources and emit the indexing event, publish memory, store a credential and wait for validation,
create an agent and version, publish through the database function with the correct flag, create
a router and members, and publish flows after semantic graph validation. The design exists (the
functions are named in the 10 Sep 2026 investigation recorded in "Decisão Implementações/DEC-003");
implementation and proof against a local Supabase were out of scope for this cycle. Until then,
the honest answer to "can this be automated?" is: **content, yes; applying it, through the UI**.
