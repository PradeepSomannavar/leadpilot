# Runbook — the three ratings holding token front picks (C, F5, G)

Three changes to the token fronts are already in the code and **switched off**. Each
It only becomes standard after a paid evaluation. This runbook tells you what each
evaluation decides, against what it compares, when it approves, with which corpus, how it runs
and how much it costs — before you spend a dime.

| ID | Knob / choice | What decides | I win if you approve |
|---|---|---|---|
| **C** | `LLM_TOOL_SCHEMA_SEM_PADRAO=on` | Remove `pattern` from the tool layout, which only repeats `format` (uuid, date, e-mail). Does the model continue to call with valid arguments? | −4,014 tok/step at Nina (−36% of tools) |
| **F5** | `LEAD_CONTEXT_HISTORY_FORMAT=linhas` | Lead history in lines instead of JSON. Preserve who said what, the time, and the group sender? | ~−375 tok per reading history |
| **G** | binding of point `checkpoint` in the economic model | Does the closing of the economic turn lose more than the agent's model itself loses from one execution to the next? | ~−1.6¢/shift in Sonnet 5 (~−9.5% of total spending) |

The script is `scripts/avaliar-tokens.ts` (C and F5, and G's plan/report) and
`scripts/avaliar-fechamento.ts` (the execution of G). The party that decides is pure and
tested without network: `scripts/lib/avaliacao-de-tokens.ts` (ruler and verdict),
`scripts/lib/corpus-de-avaliacao.ts` (the corpus), `scripts/lib/pedidos-de-avaliacao.ts`
(the request for each conversation, assembled by production functions) and tests
`tests/unit/avaliacao-de-tokens.test.ts` and `tests/unit/corpus-de-avaliacao.test.ts`.

**Nothing here was run with a network.** The plan (count and cost) runs without a bank and without
provider; `executar`, `julgar` and `scripts/avaliar-fechamento.ts` **spend** and
demand `--teto-usd` / `TETO_USD`: they stop, and record what they measured, when the expenditure
reaches the ceiling.

## C — the schema without the repeated `pattern`

- **Arms:** `off` (today's scheme, without `$schema`) and `on` (without `pattern` where there is `format`). K = 3 executions of each conversation per arm — the drawing.
- **Metrics, per tool call**, written to the provider's seam (that's where you see the call BEFORE AI SDK validation, which discards the invalid input without going through `execute` — that's why the shift trace never saw it): invalid per 100 calls (the ruler is the tool's **zod**, the same as the server's, never the thread's JSON Schema), invalid per format per 100 calls with format field, non-existent tool by 100, landfill uuid by 100; per turn: steps, vetoes, and the sequence of tools.
- **Criterion (design):** passes if no indicator leaves the off×off band. **The operationalization is PROPOSED:** band = [min, max] of the 3 `k` of `off`; fails when the average of `k` of `on` exceeds the maximum (invalid, non-existent, landfill, steps, vetoes) or when the off×on sequence agreement is below the lowest off×off agreement. Below **100 calls with format field per arm** (PROPOSAL) is INCONCLUSIVE.
- **Arm test:** every execution checks the thread — `off` has to send a knot with `pattern` and `format`, `on` none. If it doesn't match, the batch stops (`provaDoBraco`).
- **Corpus (30, `CORPUS_C`):** clinic (agenda), real estate agency (visit + pipeline), store (pipeline) and course. The contact id copied from the context (`contact_id`, `lead_id`), the ISO instant with time zone (`starts_at`, `de`/`ate`), the email that the customer types — including in capital letters (C07) and without complete domain (C09) —, the date in words ("after tomorrow at 8:30", "next week, Tuesday"), two reservations in the same shift (C10, C18), extra participant (C03, C20).

## F5 — history in lines

- **Arms:** `json`, `linhas` and `json_b` (the A/A, **PROPOSAL** — the drawing does not have it; without it, the ≥95% of equal sequence have no noise ruler: the report prints the A/A agreement next to it, and the verdict follows the drawing). K = 1.
- **Criterion (design):** sequence of tools equal in ≥95% of json×line pairs; turn rate with veto no higher at `linhas`; non-inferior peer judge; probes without regression. **PROPOSAL:** the judge's δ is 0.10 (lower limit of 95% of (line wins − json wins)/n ≥ −0.10); "no regression" = `linhas` failures ≤ `json` failures in each probe type; minimum of 60 pairs and 60 valid votes.
- **The judge** is the batch model itself, directly at the provider (`julgar`), with the A/B order drawn by conversation and a neutral transcription (neither format).
- **Corpus (64, `CORPUS_F5`):** the 30 of C (common history, with photo and PDF described in the history — the AI sees what the client sends) + 30 probes, ten of each type, + 4 controls of who said what (`SONDAS_DE_CONTROLE`). Each probe takes what the response must contain and what it cannot contain: who said what (the customer's address × that of the store), time relative to the stamp (24-hour coupon given yesterday at 4 pm × the day before yesterday at 9 am; "tomorrow at 3 pm" said yesterday) and group sender. The test proves that each probe accepts the right answer and rejects the wrong one. That every field coming from outside (the text and the participant's name) is escaped and never opens an additional line in the history is a property of the formatter, proven in `tests/unit/historico-em-linhas.test.ts`, and does not depend on the model.
- **Declared difference from the design:** the design called for N ≥ 60 **real** shifts with the PII on the VPS. Here the corpus is invented (approved by the owner), so there is no PII — and there is no real distribution of conversations either.

## G — closure in the economic model

- **Arms (per conversation):** `atual` (agent model), `controle` (the agent model again, A/A) and `sombra` (the economic one from the same provider: `claude-haiku-5-5` for Claude, `gpt-6-luna` for GPT). Each arm is measured against the current by the pure `comparar-fechamentos.ts` ruler.
- **Criterion (design, δ PROPOSALS there and waiting for the owner):** lower limit of 95% of Δ(shadow − control) ≥ −0.03 in promises, ≥ −0.05 in deadlines, ≥ −0.05 in intentions, ≥ −0.02 in retention of entities; `recusado` of shadow ≤ 3%. Minimums: ≥150 promises, ≥50 deadlines, ≥150 intentions, ≥100 shifts with previous summary, ≥300 shifts.
- **What offline DOES NOT measure** (without LLM judge): missing facts, contradictions, divergent intentions, next action and `nada_a_declarar`. The verdict says this in every outlet.
- **Corpus (160, `CORPUS_G`):** the 30 from C and the 30 probes from F5, with the response the agent gave, + 100 closing (20 scripts × 5 clients): promise with and without deadline, "I'll check and let you know", human request, price objection, reschedule × cancel, Spanish, email, CPF (the test one) and address, scheduled return, two promises in the same turn, withdrawal. Previous summary in 83 of them. The plan rotates the corpus **2 times** (K = 2) to reach 300 design shifts.
- **The request is not the entire production one, declared:** the opening comes from the production `buildOpeningMessage` (with the `## Agora`), but the `system` is just the agent's prompt — the engine blocks only exist assembled by the shift, with bench — and the shift tape goes in text (the script corpus is strings). The order has ~1.2 thousand tokens compared to the 9.8 thousand measured in production; an economic model that is lost in a long context passes here and may fail there. The binding turn (step 3 of the design, 14 days in the org itself) covers this.
- **Pseudo-replica, declared:** the closing 100 varies business, name, value and deadline, and the text of each script is the same; K = 2 repeats the conversation. The confidence interval comes out **optimistic**. A verdict on the brink of criteria is no verdict.

## Environment

Same as visual QA doctrine (and stop evaluation): Supabase location with the
`supabase/baseline.sql` and `scripts/bootstrap-owner.ts`. For C and F5 the shift rotates
**within the script process**, by the production engine in preview mode
(`runAgentPreview` — the path of the "Test" button): same assembly as `system`,
same tool prefix, same opening, same locks, no shipping. No
needs neither worker nor WAHA; You need the local bank and the screen for preparation.
The script **refuses** banks that are not local.

Prepare, via the screen:

1. Credentials of OpenAI and Anthropic registered in the organization (the script uses the most recent active one from the batch provider).
2. Four evaluation agents, one per business in the corpus, with the prompt `PERSONAS` (`scripts/lib/corpus-de-avaliacao.ts`) and **exactly** the capabilities listed there — the script checks and rejects agents that don't have them. Callback and pass-through linked.
3. Agenda: types of service and journey for the clinic (evaluation, cleaning, whitening, maintenance) and for the real estate agency (visit), with free times between 11/04 and 11/30/2026. Without this, `crm_find_free_slots` returns empty and C loses most of the calls with data.
4. The default bootstrap pipeline is for stores, real estate agencies and courses.

The model of each batch is entered as `--modelo provedor:modelo` instead of the version
published; the rest of the version (prompt, capabilities) stays as is. The clock
shift is fixed on Wednesday, 04/11/2026, 10:00 São Paulo (`AGORA`) — the probes
schedule only have the right answer with it.

Prices: `curl -s https://openrouter.ai/api/v1/models > /tmp/precos.json` (without key).

## Roteiro

Always use `pnpm exec tsx --env-file=.env.local scripts/avaliar-tokens.ts …`.

1. **Plan** (without network): `plano --avaliacao C --precos /tmp/precos.json` (idem F5 and G). Prints, by model and arm, executions, calls, tokens and the cost with the Claude cache on and off.
2. **Pilot** (cents): `executar --avaliacao C --braco off --modelo anthropic:claude-sonnet-5 --agentes clinica=<id>,loja=<id>,imobiliaria=<id>,curso=<id> --k 1 --conversas C02,C13,C21 --saida /tmp/piloto.jsonl --precos /tmp/precos.json --teto-usd 1`, and `relatorio --avaliacao C --entrada /tmp/piloto.jsonl`. The report prints the **measured expenditure per execution**: multiply by the number of plan executions before authorizing the batch — it replaces the plan constants with the measure.
3. **Lot** C: the two arms × the 4 models, `--k 3`, one file per model. **Lot** F5: the three arms × the 4 models, `--k 1`; then `julgar --entrada f5-<modelo>.jsonl --saida juizo-<modelo>.jsonl --precos /tmp/precos.json --teto-usd <teto>` (key at `<PROVEDOR>_API_KEY`).
4. **G:** `corpus-g --saida /tmp/corpus-g.json`, depois, por modelo e duas vezes (K = 2): `CORPUS=/tmp/corpus-g.json SAIDA=/tmp/g-<modelo>-<k>.json PROVEDOR=anthropic MODELO_AGENTE=claude-sonnet-5 MODELO_ECONOMICO=claude-haiku-5-5 PRECOS=/tmp/precos.json TETO_USD=<teto> ANTHROPIC_API_KEY=… pnpm exec tsx scripts/avaliar-fechamento.ts`.
5. **Report:** `relatorio --avaliacao C --entrada c-a.jsonl,c-b.jsonl`; `relatorio --avaliacao F5 --entrada f5.jsonl --juizo juizo.jsonl`; `relatorio --avaliacao G --entrada g-1.json,g-2.json`. Verdict by model: APPROVE, FAIL or INCONCLUSIVE, with reasons.

A knob only becomes standard when **all** models in use at agents
installation approve (the knob is global, there is no cutout per model). The turnaround is PR
own, with fragment at `.changes/`, by decision of the owner.

## Cost and time

Departure from `plano` on 11/01/2026, with the prices of OpenRouter on the same day (GET
`/api/v1/models`, no key): luna US$ 0.20/1.20 per M (input/output), land
2.00/12.00, Sonnet 4.6 3.00/15.00, Sonnet 5 2.00/10.00; cache reading at 10% of
Prohibited; 1 hour recording at 2× (Claude). Economics of G: gpt-6-luna and
claude-haiku-5.5, both 0.10/0.50. **Run the plan again on the day: numbers change
with the price and the corpus.**

| Assessment | Model | Executions | US$ cache on | US$ cache turned off | Hours |
|---|---|---|---|---|---|
| C (30 × K3 × 2 arms) | gpt-5.6-luna | 180 | 0.49 | 0.49 | 1.4 |
| | gpt-5.6-terra | 180 | 4,91 | 4,91 | 1,4 |
| | claude-sonnet-4-6 | 180 | 9,11 | 25,09 | 1,4 |
| | claude-sonnet-5 | 180 | 6,08 | 16,73 | 1,4 |
| | **subtotal C** | **720** | **20,60** | **47,22** | **5,6** |
| F5 (60 × 3 arms + judge) | gpt-5.6-luna | 180 + 60 | 0.51 | 0.51 | 1.6 |
| | gpt-5.6-terra | 180 + 60 | 5,16 | 5,16 | 1,6 |
| | claude-sonnet-4-6 | 180 + 60 | 9,84 | 25,86 | 1,6 |
| | claude-sonnet-5 | 180 + 60 | 6,55 | 17,23 | 1,6 |
| | **subtotal F5** | **720 + 240** | **22,06** | **48,76** | **6,0** |
| G (160 × K2 × 3 arms) | gpt-5.6-luna (shadow gpt-6-luna) | 960 + 5% | 0.54 | 0.54 | 4.3 |
| | gpt-5.6-terra (sombra gpt-6-luna) | 960 + 5% | 4,44 | 4,44 | 4,3 |
| | claude-sonnet-4-6 (sombra haiku-5.5) | 960 + 5% | 6,72 | 6,72 | 4,3 |
| | claude-sonnet-5 (sombra haiku-5.5) | 960 + 5% | 4,52 | 4,52 | 4,3 |
| | **subtotal G** | | **16,22** | **16,22** | **17,4** |
| **Total** | | | **US$ 58,88** | **US$ 112,20** | **29 h** |

- The `json_b` arm (A/A of F5, proposal) costs $7.31 with cache and $16.21 without; Without it, the F5 costs US$ 14.75 / 32.55.
- The hours are in series, one run at a time. A process per model in parallel (batches do not share state) brings the total to ~7.5 h.
- G does not have a cache column because it does not use cache (see below). It is also the cheapest per call: the corpus request has ~1.2 thousand tokens versus the 9.8 thousand for the production close, because the `system` of the corpus is just the agent prompt — without the engine blocks. The output (363 per call) is what matters.
- Suggested ceiling for authorization: **US$ 70 with Claude's cache on, US$ 130 off** (the total + ~20% for correction, new attempt and what the constants get wrong). The route stops at the ceiling of each lot.

## What the accounts assume

What does the plan **count** with o200k, about the production order: the weight of
tools of each agent in each arm (`esquemaParaOProvedor`, the same ruler as the
about weight), the prompt from each agent, the opening of each conversation in each
format (`buildOpeningMessage` + `## Agora`), the entire order of each closure
from G and the judge's prompt.

What does he **take from production measurement** (source `MEDIDO`,
`scripts/lib/avaliacao-de-tokens.ts`): the `system` of the motor (derived from the pitch
Nina, counting her prompt over each agent's — misses upward), 2
steps per turn, 130 exit tokens per step, 363 per close, one
promise_semantic of 3,143 tokens per turn, the 28.7/21.6 tokenizer factor of
Claude, 28 s per preview shift and 16 s per closing. The pilot (step 2) switches
these constants for what the batch actually spends.

Cache: GPT has automatic caching (does not turn off), so "on" and "off" only
differ in the Claudes. With cache, the 1st request for each prefix (tools + system
of each agent; closing system) records for the price of 1 hour, the following
read — batch runs in sequence, faster than TTL. G does not use cache:
script does not mark it, and each agent's `system` is below the cacheable minimum.
