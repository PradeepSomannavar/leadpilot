---
name: deskcomm-prompt
description: 'Guide to tuning an AI agent prompt using operational data, not guesswork. Use whenever someone says the agent responds incorrectly, sounds robotic, hands everything to a human, does not use the calendar, invents prices, talks too much, fails to convert, or asks to improve, optimize, review, rewrite, or compare prompt versions. Diagnose runs, vetoes, and costs; propose a new draft; test it with the Testar button; leave publishing to the user.'
metadata:
  publico: business owner, agency, implementer
  regra: the agent prompt is ONE layer; the engine injects the rest and applies output guardrails
---

# Tune an agent prompt using data

"The agent is bad" is rarely just a prompt problem. The router may be sending the conversation to
the wrong agent; an output guardrail may veto vocabulary taught by the prompt; the knowledge base
may lack relevant material; or the issue may be business hours. Optimizing the prompt without
checking the data can trade one problem for another. This guide starts with diagnosis.

## How to proceed

- **Know what the prompt controls and what it does not.** The agent text is one layer in a prompt
  assembled by the engine, and eleven output guardrails can block a response. Repeating a rule
  enforced by the engine adds noise; adding jargon or "send this to the manager" causes vetoes and
  can break calendar use. See the full list in `references/anatomia-e-antipadroes.md`.
- **Diagnose before rewriting.** Review runs, vetoes, handoffs, knowledge-base queries, and cost per
  turn in `references/diagnostico.md`. Only then open the prompt.
- **Use the smallest conversation sample, with the user's knowledge.** Reading messages means
  reading other people's personal data. If necessary, inspect only a few conversations and only the
  relevant excerpts, on the installation, with the user's knowledge. Prefer aggregates (covered by
  `deskcomm-metricas`).
- **Create a new version; never edit the published one.** Make the optimization a draft and test it
  with the same script before and after. The user clicks Publicar. Published versions are immutable
  and reversible.
- **Make one change at a time and measure it.** Changing five things and seeing conversion rise
  teaches you nothing.

## Step 0 — what the user sees

Ask one question at a time: which agent; what happens (the exact troublesome phrase, if any); when
it started; and what changed around then (published version, materials, router, new number). Find
the published version and date—metrics compare before and after that date.

## Step 1 — diagnosis

Run the queries in `references/diagnostico.md`: recent vetoes by guardrail (if the veto is
`internal_vocabulary` or `promise`, the prompt is often the source); handoffs and cases (too many
or too few handoffs); knowledge queries without hits (missing material vs. threshold); router
errors (intents, not the prompt); turn cost and size; and messages outside business hours. Each
signal points to a cause—and not every cause is the prompt.

| Signal | Likely cause | Where to change |
|---|---|---|
| internal-vocabulary vetoes | prompt mentions a tool, "lead", stage, or system | prompt |
| promise vetoes | prompt allows a discount/deadline that the price table does not (or no table exists) | prompt + promise table |
| "vou confirmar com o gerente" and calendar unused | prompt says to hand everything to a named person | prompt |
| knowledge misses with scores near the threshold | threshold is too strict | advanced setting (technical) |
| knowledge misses with low scores | material does not cover the topic | knowledge base, not prompt |
| wrong agent replied | router intents | router |
| long replies, high cost | oversized prompt (a turn costs at least two calls) | trim what the engine already handles |
| agent goes quiet at night | agent's business hours | settings, not prompt |

## Step 2 — review the prompt

After diagnosis, open the published version and review it against the checklist in
`references/anatomia-e-antipadroes.md`: remove what the engine already enforces; rewrite anything
that causes vetoes; add what is missing (diagnosis before an offer, situations, when to use
capabilities, and situation-specific limits); then review tone and length. Situational content
(price objections, reactivation) belongs in a **product skill**, not the prompt—the body is
included only when the topic comes up.

Write the complete new version in `prompt-<agente>-v<N>.md` with a "what changed and why" section,
one line per change, linked to a diagnostic signal.

## Step 3 — before/after with the Testar button

Prepare 5–8 niche-specific messages (scripts are in `deskcomm-cliente-novo`) covering the issue.
Run each through the Testar button on both the published version **and** the new draft; compare
the text, attempted actions, and guardrails. Record the results in the "antes/depois" table in
`references/diagnostico.md`. If the new version does not improve the problem, do not publish—return
to diagnosis.

## Step 4 — publish (the user) and measure (you, later)

The user clicks Publicar. Record the date and version. After 7–14 days, use `deskcomm-metricas` to
compare handoffs, vetoes, cost per turn, and conversion before and after **the publication date**—
the only evidence that the optimization helped. If results get worse, **Reverter** creates a
version from the previous one in seconds.

## What you must never do

- Do not edit the agent's database row (the engine ignores it; the route blocks it).
- Do not publish before the user reviews the before/after results.
- Do not change the model, provider, or credential "as a bonus"—that is a separate change to measure.
- Do not put engine-enforced rules, tool names, or placeholders such as `{{assim}}` in the prompt.
- Do not draw conclusions from one customer's conversation. One bad phrase is an anecdote; a
  pattern is data.
