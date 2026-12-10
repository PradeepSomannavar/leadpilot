# Intake — what to ask, in what order, and why the system needs it

Ask one question at a time. Each section exists because a screen or product rule requires the
answer; the reason is provided so you can explain it if the person hesitates. Record everything in
`pacote-<cliente>.md`.

## 1. The business

| question | why |
|---|---|
| What is the business called, and what does it do in one sentence? | Becomes the first line of the prompt ("Você atende os clientes de X, que é: …") and determines the niche package |
| Legal name and city/time zone | The legal name identifies the controller in LGPD documents; the time zone determines "what time it is" for the agent and the sending window |
| Who is the typical customer, and what do they usually ask for first? | This is the diagnosis the agent performs before making an offer |

## 2. The channel

| question | why |
|---|---|
| Which WhatsApp number will handle conversations (is it already connected?) | The agent requires a number with WORKING status to be published |
| When should the agent respond (days, start, end)? | Outside the window, the turn is **postponed**, not lost — but the person should know that a customer who writes at 11 p.m. receives a reply only in the morning |
| How many messages per day can this number handle? (A new number needs warm-up.) | Daily limits and warm-up help prevent WhatsApp blocks |

## 3. AI

| question | why |
|---|---|
| Which provider (OpenRouter, Anthropic, OpenAI, Google) and key? | The credential must be **validated** to publish; Google only works as an organization credential |
| Do you have an OpenAI key for audio and the knowledge base? | Without it, the agent cannot listen to audio or search documents — and the screen does not warn you |
| Monthly AI spending limit | The product pauses the agent when the limit is reached; without a limit, it does not pause |

## 4. The pipeline

| question | why |
|---|---|
| Do the niche package's stages work for you? Would you like to rename any? | There must be exactly one "won" and one "lost" stage; use 4 to 8 stages |
| What do you call the customer, deal, "won," and "lost"? (patient/appointment booked; interested party/closed) | This is the language shown on screen and used by the agent so it does not call a patient a "lead" |
| Which loss reasons are worth recording? | They are added to the list of reasons and used in later analysis |

## 5. Agents

| question | why |
|---|---|
| One agent, or separate roles (reception/sales/support/after-sales)? | More than one agent on the same number requires a router |
| What is the agent's name, and what tone does it use (warm, direct, formal)? | Tone is set in the prompt; there is no toggle |
| What **can** it do on its own: schedule, move deals through the pipeline, send a proposal, offer a discount up to X? | Capabilities and promises table |
| What should it **never** do, and when should it call a person (trigger words, situations)? | Human handoff keywords + cases |
| What should the team member receive when taking over (summary, promises already made)? | The handoff provides this; the prompt can specify what to record |

## 6. Router (only with 2+ agents on the same number)

| question | why |
|---|---|
| Which topics go to each agent? Give three example customer phrases per topic. | Intent = name + description + examples; the classifier uses them to decide |
| Who handles a conversation when the right agent is unclear? | Fallback agent |
| Does the customer stay with the same agent throughout the conversation? | "Sticky" mode |

## 7. Follow-ups

| question | why |
|---|---|
| What should happen when a customer goes quiet (after how long, how many times, and with what message)? | Silence trigger + waits + messages; never exceed the number's capacity |
| Niche-specific situations: missed an appointment, abandoned payment, did not reply to a proposal | No-show, stage-change, and case-open triggers |
| What **stops** a follow-up (reply, human request, opt-out)? | Handoff policy and cancel-on-reply setting |

## 8. Knowledge

| question | why |
|---|---|
| What questions do customers ask most often, and what are the official answers (10–30)? | FAQ — the cheapest and most-used source |
| Documents (PDF/MD/TXT, up to 20 MB each): price table, policies, catalog, manual | One source per document; store catalogs come from the integration |
| What should the agent **not** answer, even if it knows the answer? | Prompt limits + human handoff |

## 9. Organization memory (house rules)

Facts that apply to **all** agents: "we're closed on Sundays," "we only serve people over 18,"
"we offer up to 6 interest-free installments," "our address is…". Keep them short, one per line.

## 10. Commercial promises and limits

Price floor, maximum discount, maximum number of installments. The product blocks promises outside
the table — but only if the table exists.

## 11. Automations and integrations

Website form, ads (Meta), store (Nuvemshop), calendar (Google): what enters the pipeline and what
the agent does when it arrives.

## 12. The team

Who handles the conversation when AI hands it off, with which email and role (agent, manager,
admin); how conversations are assigned (manually or by rotation).

## What not to ask

Nothing technical (exact model, temperature, tokens): choose based on the package and explain in
one sentence. Do not ask anything answered in the documents the person provided — read them first.
