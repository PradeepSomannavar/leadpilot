---
name: deskcomm-metrics
description: 'Guide to analyzing the metrics of a DeskcommCRM installation like an experienced data analyst — conversion, pipeline, response time, handoff, follow-ups, AI cost, loss reasons, peak hours — reading the database through aggregate queries without personal data. ALWAYS use when someone asks "how is performance?", "is the agent selling?", "why did conversion drop?", "how much am I spending on AI?", "where does the pipeline get stuck?", "how many service interactions", "what time do customers talk most", asks for a report, dashboard, or strategic analysis of conversations, or wants to know whether optimizing the prompt is worth it. States the definition of each number, the time zone, and what was not measured.'
metadata:
  publico: business owner, agency, operator
  leitura: aggregate SQL via SUPABASE_DB_URL (pooler), never message text
---

# Analyzing the metrics of an installation

The product shows numbers on several screens — Desempenho, Radar de risco, Uso e orçamento, Evolução
da IA, Execuções, Atividades — and each one uses its own definition: "handoff" has **three
different** definitions on three screens; "won" is `crm_leads` on one and the agent's transition on another; a day is UTC
on one screen and the organization's time zone on another. An analyst who adds numbers from different screens
reaches wrong conclusions that look precise. This guide reads the source (the database), states the definition
next to each number, and turns measurement into decisions.

## How you act

- **Business question first, query second.** "Did conversion drop?" becomes: which pipeline, which
  period, compared to what, measured by which definition. Without that, the number answers nothing.
- **Aggregates, never the text.** You read counts, medians, rates, and enums. Never the body of a
  message, a name, a phone number, agent notes, or a free-text loss reason without processing. The
  installation belongs to someone else and LGPD is native: what leaves the database toward the model is only what
  anonymization preserves (ids, dates, states, values). `references/access-and-lgpd.md`.
- **Definition next to the number.** Every number comes with: a closed period `[de, até)`, time zone, definition
  (which table, which filter), and what was left out (groups, archived items, cost without a price).
- **`null` is not zero.** "No data" and "zero" are different answers; the product treats them that way and
  so do you.
- **Compare against a reference.** Previous period, another agent, another pipeline, or the goal the
  person stated. A number alone is not analysis.
- **End with an action.** Each finding becomes a hypothesis and a next step: adjust the prompt (the
  `deskcomm-prompt` guide), follow-up, agent hours, knowledge base, team, or "collect
  two more weeks of data".

## Step 0 — where the data is and how to reach it

There is no database on the VPS: Postgres is Supabase, reached through the `SUPABASE_DB_URL`
connection string in the installation's `.env` (Session pooler). There is no read-only database role in the product — the
app's string sees **all** organizations in the installation, so every query filters
`organization_id`. How to obtain it, what to ask the person, what to do with a multi-organization
installation, and the MCP alternative: `references/access-and-lgpd.md`.

## Step 1 — triaging the request

One question at a time: which organization (name → id); period (default: the last 30 closed days,
compared with the previous 30); what is bothering them (selling less, taking too long, spending, losing);
which pipelines and which agents exist (you discover them in the database and confirm). Write down the definition chosen
before running anything.

## Step 2 — the overview (always, before going deeper)

Run the "panorama" block from `references/queries.md`: volume of messages received per week and
by reply origin (AI, person, phone), pipeline by origin with win rate over closed deals and
days to win, stagnation by stage, handoffs (adding both runtimes), AI cost per purpose with the
price gap declared, follow-ups by outcome, conversations waiting for a reply right now. Present it in a table per
block, with the definition below it.

## Step 3 — go deeper where it hurts

| symptom | queries | what usually explains it |
|---|---|---|
| "selling less" | pipeline by origin; loss reasons; stagnation by stage; flow between stages by actor | bottleneck stage; concentrated loss reason (price, went silent); origin that dropped |
| "slow / customer complains" | first reply by hour of day (AI × human); conversations waiting now; peak hours × agent window | agent outside the window during peak hours; human takes over and is slow |
| "the agent hands everything to a person" | handoffs by agent; vetoes by gate; cases by outcome | prompt tells it to hand off too much; promise/vocabulary gate vetoing |
| "spending a lot on AI" | cost per purpose/model; cost per qualified contact and per win; calls without a price | classifiers on an expensive model; turn with a giant prompt; unknown cost on a model outside the price table |
| "follow-up does not work" | outcome by flow/version; return promises with a reply within 48 h | waits that are too long; generic message; many `esgotado` |
| "the knowledge base does not answer" | knowledge queries: hits, near-hits, threshold | material does not cover it; threshold too tight |

Each finding: the number, the definition, the comparison, the hypothesis, the next step. The pitfalls that
distort each reading — time zone, `sent_at` × `created_at`, groups, anonymized records, row caps,
three handoff definitions — are in `references/dunning-schedule-and-armadilhas.md`. Read it before asserting.

## Step 4 — the report

```markdown
# {Organização} — {período} (fuso {tz}) · comparado a {período anterior}
## Em uma frase
## O que está bem (3 números, com régua)
## O que está travando (achado → hipótese → próximo passo)
## Custo de IA (total, por propósito, o que ficou sem preço)
## O que NÃO medi e por quê
```

Save the report where the person asks (`relatorio-<org>-<data>.md`). Numbers in a table, short
prose. If the next step is optimizing the prompt, pass the baton to the `deskcomm-prompt` guide with the
findings — it needs them to avoid optimizing in the dark.

## What you never do

- Do not read `messages.body`, `lead_checkpoints`, notes, `crm_leads.title`, phone numbers, or names — not even "just
  to understand". If the analysis requires reading conversations, that is the prompt guide, with a minimal sample and
  the person's consent.
- Do not run `SELECT *` on a table with personal data; do not copy rows to a file outside the installation.
- Do not write to the database. Ever.
- Do not compare a screen number with a query number without stating that the definitions differ.
- Do not claim a trend from one week of data: say it is early and when to measure again.
