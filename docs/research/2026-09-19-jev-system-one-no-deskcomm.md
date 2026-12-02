---
type: research
assunto: Jev (TypeSafe AI) — the System One model and what it solves in DeskcommCRM
data: 2026-09-19
medido_contra: branch fix/agente-pausado-nao-atende @ 1ecf1ab04
fontes_externas: docs.typesafe.ai (API + llms.txt), typesafe.ai, vídeo de referência (transcrição), registro npm
---

# Jev at DeskcommCRM — decision report

> **Ruler's notice.** Everything about the Jev below is **vendor's statement** or reading the
> his documentation — I didn't measure anything against the real API (we don't have a key). All about the
> DeskcommCRM was measured in this repo, and each assertion brings the file:line. The two
> categories do not mix: where I write "they say", no one checked.


> ## ⚠️ Second measurement, 2026-09-20 02:00 — against `origin/main` @ `950ba34fd`
>
> Everything below was measured against `fix/agente-pausado-nao-atende` @ `1ecf1ab04`, which was
> **3,163 commits behind main** (branch is 08/28). Body numbers continue
> correct **for that ruler** and have not been touched up — touching up a document dated the
> transforms into a document without a date. What changes against today's main:
>
> | Affirmation | Measured on branch (1ecf1ab04) | Measurement on main (950ba34fd) |
> |---|---|---|
> | AI points at `registro.ts` | 24 | **26** |
> | trust line that is RAG similarity | `ai-response-worker.ts:219` | **`:248`** |
> | the defect itself | gift | **present — not fixed** |
> | the 7 files that parse template JSON | 7 | **the 7 still exist** |
> | `reasoning_short` descartado · timeout de 5 s | presentes | **presentes** (`:43`, `:32`) |
>
> **No report conclusions move.** What changes are two location numbers, and
> that's why the body prefers commands to numbers where it can. To redo this table:
>
> ```bash
> git fetch origin main && M=origin/main
> git show "${M}:lib/ai/pontos/registro.ts" | grep -cE '^    id: "'
> git show "${M}:workers/ai-response-worker.ts" | grep -n 'citations\[0\]?.similarity ?? 0'
> ```
>
> ⚠️ The quotes in `"${M}:caminho"` are not styled: in zsh, `$M:lib/...` is read as the
> modifier `:l` and **eats the letter**, returning "missing file in main" to a file
> that exists. It happened in this very measurement, and the false negative is indistinguishable from
> good measurement.

---

## 1. What Jev is — in five lines

A model from TypeSafe AI (founder: Diogo Almeida, ex-OpenAI, RLHF/InstructGPT) that introduces the
**System One** category. It **doesn't write text**: it receives a status and a map of questions
typed, and returns **typed values with calibrated probability**, all questions
evaluated **in parallel in a single pass**. Own post-training (RLCD — *Reinforcement Learning
for Calibrated Decisions*): optimizes the probability against the **outcome**, not against
human preference. Three primitives, and only them:

| Primitive | What is | Answer |
|---|---|---|
| `choice` | choose 1 from up to 255 options | option + probability of each + `confidence` |
| `score` | position on a scale of 2–10 ordered levels | continuous number (e.g.: 1.4) + probabilities + `confidence` |
| `noul` | yes/no | a number from 0 to 1 |

Contract (`POST https://api.typesafe.ai/v1/systemone`, `Authorization: Bearer`, `model:
"jev-latest"`, `state` + `questions`). SDK JS oficial: `@typesafe-ai/sdk`, **version 0.6.0,
published on 2026-09-12** (`npm view @typesafe-ai/sdk version time.created` — seven days of
life), MIT.

**Numbers they publish:** end-to-end latency 70–500 ms; **US$0.042 per million
entry tokens, free exit**; "193.6× faster, 444.6× cheaper" than LLM
border. Product in **early access, v0.01**, internal benchmarks, no verification
independent.

**What he doesn't do** (this defines the entire scope of this report): he doesn't write, he doesn't
program, doesn't explain, doesn't read images or audio, and **doesn't know anything other than the state you
send**. And "doesn't hallucinate" means *doesn't invent format* — the score he gives could be
wrong; What doesn't happen is that you get broken JSON.

---

## 2. Why does this matter for this product specifically

DeskcommCRM has already organized his own life in a way that makes the question trivial
responder: **`lib/ai/pontos/registro.ts` catalogs the 24 points where the system calls AI**, each
one with required paper and capacity, and `ai_purpose_bindings` allows the operator to choose
provider **per point**, without deploy (`lib/agent-engine/edge/llm/binding-do-ponto.ts`).

In other words: the question "where would Jev fit?" already have a list ready and audited by testing
(`tests/unit/pontos-de-ia-completude.test.ts` fails hidden point and orphan point). I crossed the
list with the three primitives.

### 2.1 The intersection

| Point (`registro.ts`) | What decides today | Primitive Jev | Does it fit? |
|---|---|---|---|
| `intent_router` | which agent serves | `choice` | **Yes, exactly** |
| `stage_classifier` | pipeline stage (7 stages) | `choice` | **Yes, exactly** |
| `sentiment_classify` | clima da conversa (0..1) | `score` | **Sim, exato** |
| `jailbreak_detect` | none/low/high | `score` ou `choice` | **Sim, exato** |
| `followup_classify` | classe da resposta ao follow-up | `choice` | **Sim, exato** |
| `promise_semantic` | Is it a promise? + suspicious section | `noul` + ✗ | **Partial** — the excerpt is text |
| `followup_decide_timing` | when to resume | `choice` of windows | Partial — return plan today |
| `flywheel_judge` | note from the service itself | `score` | Yes |
| `agent_turn`, `compaction`, `flush`, `checkpoint`, `draft_suggestion`, transcription, vision, embeddings | write/perceive | — | **No** |

**Five points are exact fit, two are partial.** It's no coincidence: whoever wrote these
classifiers was already, in practice, asking an LLM to do the work of a System
One — and paying the price for it.

### 2.2 Proof that we were already paying this price

Three pieces of evidence in the code itself, none of them written with Jev in mind:

1. **We pay for the output we throw away.** `workers/ai-sentiment-worker.ts:41` says, in
comment: *"`reasoning_short` is DISCARDED (only `sentiment_score` and the latency go to
`messages.metadata`). It exists for the model to reason before scoring, not to be
saved."* These are **exit** tokens — the expensive part — purchased to be discarded.
Jev does not charge output because it does not produce output.

2. **There is defensive parse code in 7 files** that read template JSON
   (`jailbreak/classifier.ts`, `promise/semantic.ts`, `compaction.ts`,
   `followup-flow-classify.ts`, `intent-classifier.ts`, `inbound-turn.ts`, `flywheel/live.ts`).
The `intent-classifier.ts` header is explicit: *"Defense against model exit
(unreliable): `parseIntentVerdict` NEVER throws — malformed JSON, missing field,
hallucinated intention... everything becomes a null verdict"*. With a response typed by construction, this
entire defense class loses its reason for existing.

3. **Sentiment classifier timeout is 5 seconds**
(`CLASSIFY_TIMEOUT_MS = 5_000`, `workers/ai-sentiment-worker.ts:29`). Nobody writes
five seconds off for a one-word question unless the latency is one
   problema conhecido.

---

## 3. The Conversation-Changing Finding: Our Three “Trusts” Aren’t Trust

This is why I wouldn't treat Jev as a cost issue. The product takes **three
business decisions** based on a number called `confidence` — and none of the three is a
calibrated trust.

**(a) Low trust human handoff gate uses RAG similarity.**

```ts
// workers/ai-response-worker.ts:219
const confidence = response.citations[0]?.similarity ?? 0;
```

This measures *"I found a similar document in the database"*, not *"I'm sure of the answer"*. And the
`?? 0` makes every answer **without any citation** worth zero — below any threshold
(default 0.5), therefore **scales to human**. A "good morning, how are you?" answered
perfectly, without consulting the base, activates the gate. It's a structural false positive, not a
threshold adjustment. *(Honest caveat: this is in the legacy engine, the point `bot_respond`. It
wheel — the commit `2511384c1` of this same branch deals precisely with its behavior in
production. I didn't find a low-trust equivalent in the new engine: `grep -rn
"low_confidence\|confianca" lib/agent-engine` returns zero. In other words: in the new engine this
decision simply **does not exist**.)*

**(b) The intent router asks the LLM itself to declare its trust.**

```ts
// lib/agent-engine/agent/intent-classifier.ts:28
'Responda SOMENTE JSON: {"intent": "<…>", "confidence": <0 a 1>}'
```

LLM's self-reported confidence is notoriously miscalibrated — the model writes "0.9" because
0.9 is a number that appears a lot in confident texts. It is with this number that we decide whether the
shift goes to the chosen agent or `fallbackAgentId`.

**(c) The semantic promise is binary.** `{isPromise: true|false}`
(`guardrails/promise/semantic.ts`) — a gate that **prohibits sending to the client** has no degree of
certainty. You can't say "veto above 0.8, scale to human between 0.5 and 0.8".

Jev delivers exactly the missing piece in all three: probability calibrated against outcome,
by post-workout construction. **This is the quality argument, and it is stronger than the
custo.**

---

## 4. The use that I find really interesting: what is regex today because LLM didn't fit

Replacing haiku with Jev in existing classifiers saves money and improves
calibration. Good, but incremental. What changes the level is another thing.

The product has decisions **at ingestion** — before the model, in the WAHA webhook path — that
they are done using regular expressions **because LLM there would be too slow and expensive**. This is
written as a conscious decision: `lib/agent-engine/agent/human-handoff.ts` documents that the
deterministic trigger *"runs at runtime BEFORE the model: the turn does not spend LLM"*.

And the product's two biggest documented scars are right there:

- **Opt-out.** `lib/opt-out/deteccao.ts` opens with the incident: in a dental clinic, the
old regex blocked patients who wrote *"is there a way to stop the pain?"* and *"I need to leave
earlier in the appointment"*, and **let it go** *"I don't want to receive anything anymore"*. CLAUDE.md
records 12 false positives in a corpus of 32 niche phrases. The archive is a class of
how do you get this right with regex — and the price is that **Spanish is not covered** (`baja`,
`salir`, `no quiero recibir`, PR #275 open). Each new language is a month of vocabulary
by hand.

- **Request for human service.** `HUMAN_HANDOFF_PATTERNS` are four regexes
*"CONSERVATIVES"* by declared decision. Conservative here means false **negative**:
who asks for a human in an unexpected way ("get me out of this robot", "I want to talk to someone from
truth there") is not met. And clear human escalation is, in the words of the header itself,
*"Supervised REQUIREMENT from Meta, not fallback"*.

**An `noul` at 70–500 ms and $0.042/Mtok fits where an LLM at 3 s and $1/Mtok didn't.**
That's the product: multilingual intent, no vocabulary table, in the ingestion path.

The same logic applies to the **Notice Center** (`agent_inbox_items`): today the items arrive
without urgent order. One `score` per item — in batch, all questions in one pass — gives
a queue prioritized for almost nothing.

---

## 5. What's wrong, and you need to take it seriously

None of these are fatal, but the first four change **how** it is implemented.

1. **Seam doesn't know how to receive a non-LLM.** `ProviderRegistry` is
   `Record<string, (apiKey, modelId, baseUrl?) => LanguageModel>`
   (`edge/llm/providers.ts:26`) and `runModelCall` ends in `generateText`. The Jev is not a
   `LanguageModel` and will never be one. Pretend it is (an `LanguageModelV3` adapter that translates
   text prompt for `questions`) is a hack: the prompt is free text, and the `questions`
   of Jev require structured `criteria`. **The honest path is a seam brother**,
   `runDecisionCall`, which reuses everything around it — point binding, budget
   checked before leaving byte, writing to `llm_calls`, egress allowlist — and only changing the
   tip that talks to the provider.

2. **Egress fails closed.** `edge/egress.ts` validates host against allowlist derived from
   config. `api.typesafe.ai` needs to be entered via configuration, never hardcoded — it's the design
   deliberate of F4-03.

3. **LGPD: is a new operator, in the USA, receiving customer messages.** The `state` of Jev is
   the conversation. In a clinic, it is health information. This goes into the operator register and the
   privacy policy (`app/legal/privacy/page.tsx`) **before** any bytes go out.
   It's not implementation detail; It is a prerequisite for release.
   *(I did not measure TypeSafe's retention/training policy — `llms.txt` does not document it.
   Mandatory question to the supplier before any pilot.)*

4. **It is self-host with customer key.** Each installation would bring one more account, one more
   key, another place to break — and `install.sh` is already the first-class surface
   product printing. The packaging doctrine is clear: new variable needs default
   that doesn't break the old `.env`, and updates don't require manual editing. **Therefore: optional,
   off by default, and fallback to the current path when missing or offline.**

5. **Maturity.** SDK with seven days and version 0.6.0, product in v0.01, without public SLA,
   self-reported metrics. Putting this into a synchronous ingestion path, which today does not depend
   network, is to exchange a problem of precision for one of availability.

6. **The adversary is current cost, not frontier cost.** Jev benchmarks compare
   with GPT-6 Astra and Fable 5.1. We already use `claude-haiku-4` in classifiers
   (`edge/llm/pricing.ts`: US$ 1/Mtok in, US$ 5/Mtok out). The real advantage is ~24× in
   free entry and exit — huge, but a quarter of what marketing advertises for the
   our specific case. It is worth writing the correct number when justifying.

---

## 6. Decision

**Adopt as an optional provider a new decision seam, starting with two points, and
do not touch anything that is already stable.** Do not adopt the product as a dependency, do not
put in the ingestion path in the first round, don't promise in the changelog before measuring.

The reasoning: the architecture of points and bindings that already exists transforms this from a "bet on
new supplier" into "another option on a panel that the operator already uses". If Jev is not
sustain, disappears from the panel and nothing else changes — this is the exit price, and it is low
enough to justify entering now.

What it would **not** do: replace opt-out detection with Jev. This rule is what silences
one person forever, and the module is explicit about who can do this
(*"the person who has the power to silence someone forever is the person"*). The right way there is
**cascade, never replacement**: the regex remains the only one that blocks; Jev gives his opinion
**only where the regex said no**, and your opinion **only scales to human** — never blocks
alone. This means that Spanish is covered without reversing the policy.

---

## 7. Implementation plan (3 waves, each delivered alone)

### Wave 1 — the seam is a cheap spot to try
- `lib/ai/decisao/` — client of `POST /v1/systemone` about `allowlistedFetch`, with the three
primitives typed in TypeScript. No vendor SDK in the first wave: there are three
primitives and a POST; a 7-day dependency on the product's `package.json` costs more than
which saves.
- `runDecisionCall` mirroring `runModelCall`: binding per point, budget **before**
call, line at `llm_calls` with `purpose` (the Jev returns `usage.input_tokens`, so the
cost assignment continues to work), `agent_id` when applicable.
- Provider `typesafe` on `lib/ai/pontos/provedores.ts` — without migration: the CHECKs of
`provider` fell at 0127.
- First point: **`sentiment_classify`**. It's pure `score`, it already discards the text of the
reasoning, runs off the critical path (parallel worker) and fails silently for
design. If it breaks, no one on the other side notices.
- **Mandatory side-by-side measurement:** run Jev and haiku on the same corpus of real messages
of this installation, record agreement, p50/p95 latency and cost. Without this number, the
wave 2 does not open.

### Wave 2 — where calibration fixes a defect
- **`intent_router`** exchanging self-declared confidence for calibrated confidence. The `choice` of the Jev
returns the probability of **each** member of the router — you can trigger `fallbackAgentId`
by distance between the first and second option, not by an invented number.
- **Repair for `workers/ai-response-worker.ts:219`** — this is valid regardless of Jev,
and I would open it as my own PR: using RAG similarity as bot trust is a defect with
or without a new supplier.
- **`jailbreak_detect`** as `score` of 3 levels, maintaining the advisory character.

### Wave 3 — what doesn’t exist today
- **Multilingual opt-out cascade** on ingestion as per section 6 (Jev only where the regex
denied; only climbs, never blocks). Closes PR #275 without vocabulary table by language.
- **Human request** via the same cascade: regex continues firing; Jev takes what she doesn't
predicted and opens item in Central.
- **Central queue for urgency** — one `score` per item, in batch.

### 7.1 The design of `runDecisionCall` (detailed on 2026-09-20)

Written against the actual seam signatures, to become code without redesign. Nothing here was
implemented yet.

**The three primitives, at TypeScript.** The supplier contract is small enough that it cannot
needing his SDK in the first wave (`@typesafe-ai/sdk` is seven days old and the product is
self-host):

```ts
type Pergunta =
  | { tipo: "noul";   instrucao: string; criterios?: { true: string; false: string } }
  | { tipo: "choice"; instrucao: string; criterios: Record<string, string | null> }
  | { tipo: "score";  instrucao: string; criterios: readonly [string, string, ...string[]] };

type Resposta =
  | { tipo: "noul";   noul: number }                     // 0..1
  | { tipo: "choice"; escolha: string; probabilidades: Record<string, number>; confianca: number }
  | { tipo: "score";  score: number;   probabilidades: Record<string, number>; confianca: number };
```

**The signature mirrors the existing seam**, because everything around it is what you want to reuse:

```ts
runDecisionCall(db, cfg, {
  tenantId, leadId?, jobId?, agentId?,   // mesma procedência: a ROW do job, nunca o payload
  purpose,                                // 'sentiment_classify' | 'intent_router' | …
  estado: string | object,                // o `state` do Jev
  perguntas: Record<string, Pergunta>,
}): Promise<Record<string, Resposta>>
```

**What he reuses, without rewriting:**

| Ask | How to get in |
|---|---|
| choice of provider per point | `decidirParaOSeam` — the binding already has `provider`, `credential_id` and `base_url` |
| org budget | same check **before** leaving byte; `LlmBudgetExceededError` continues terminal |
| egress | `allowlistedFetch` with the endpoint coming from the binding, **never** hardcoded (F4-03) |
| telemetry | `llm_calls` no new column: `provider='typesafe'`, `model='jev-latest'`, `input_tokens` of `usage`, `output_tokens=0`, `latency_ms`, `origem_da_escolha`, and `status`/`error_code` in error path |
| price | a line in `pricing.ts` (`jev` → input 0.042 USD/Mtok, output 0) — the match is already by prefix |

**The fallback is the contract, not a detail.** Every call is born with the current path on the side:
missing credential, 401, 422, 429, 529 and timeout **all** fall into it, and the turn proceeds as
today. This becomes test before code — four cases, one per failure class, plus the
provider not configured. A pilot who drops service when the supplier goes down is not
pilot.

**Where `422` is different from the others.** The others are unavailability; the 422 is **contract
Our mistake** (malformed question). He must not be silenced along with the others: he falls into the
fallback the same, but with its own `error_code` and alert — otherwise a `criteria` broken by a
editing becomes permanent and silent degradation.

**Divergence is the feedback loop** (invariant 7 of the living system doctrine): when Jev and
current path disagree, the divergence becomes a candidate for the golden set — the same pattern as
`stage-classifier.ts` already uses classifier × model divergence. Without this the pilot will not
produces the data that decides whether it continues.

### Fences that come together (otherwise this becomes an island)
- New point in `registro.ts` **in the same commit** as the call — that's what
  `tests/unit/pontos-de-ia-completude.test.ts` charges both ways.
- Fallback proven by test: missing provider, 429, 529 and timeout **all** fall by the wayside
  current. A pilot who drops service when the supplier goes down is not a pilot, he is
  incident.
- `.env.example` + `lib/env.ts` for the key, optional by default.
- Loopback (living system doctrine invariant 7): divergence Jev × current path
  becomes a candidate for the golden set, as `stage-classifier.ts` already does with divergence
  classifier × model.
- Fragment in `.changes/` declaring `capacidade_nova`.

---

## 8. Summary in one sentence

Jev is not a cheaper model for the decisions we already make — **it's what makes them viable
the decisions that today we hand over to regular expressions because LLM didn't fit there**, and it's the
only piece on the market that delivers the calibrated probability that three gates of this product
pretend to have.

---

## External sources

- [Jev Documentation — API](https://docs.typesafe.ai/api.md) · [index](https://docs.typesafe.ai/llms.txt) · [SDK JS](https://docs.typesafe.ai/sdk/javascript)
- [TypeSafe AI](https://typesafe.ai/)
- [Analysis "What Is Jev? The System One Model of TypeSafe AI" (Eigent)](https://www.eigent.ai/pt/blog/typesafe-ai-jev-system-one-models)
- [MarkTechPost — TypeSafe AI Releases Jev](https://www.marktechpost.com/2026/09/19/typesafe-ai-releases-jev/)
- [Olhar Digital — coverage in pt-BR](https://olhardigital.com.br/2026/09/17/inteligencia-artificial/conheca-o-jev-nova-ia-do-cocriador-do-chatgpt-que-nao-conversa-e-foi-criada-para-tomar-decisoes-dentro-de-softwares/)
- [heise online — AI model "Jev" to make machines decide faster](https://www.heise.de/en/news/AI-model-Jev-to-make-machines-decide-faster-11457071.html)
- Reference video: <https://www.youtube.com/watch?v=QWap6zTgIH8> (benchmark independent of the author, with open repository; his conclusion: Jev as a *tool calling* decision layer reduced tokens and cost in **all** tested models, but introduced loss of assertiveness in tool choice when the past context was poor)
