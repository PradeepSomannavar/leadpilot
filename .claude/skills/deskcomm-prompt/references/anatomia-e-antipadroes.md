# Anatomy of the final prompt — and anti-patterns measured in code

## What the engine assembles for each response (v1.17.0)

**System (stable, cached):** platform compliance rules (identify as a virtual assistant, do not
pretend to be human, do not ask for sensitive data, do not invent prices, keep messages short, use
emoji sparingly) → **the agent prompt** (published version) → organization memory (document +
active learnings) → skill index → fixed blocks (never narrate internal problems; open a case before
promising a human; never confirm an appointment without using the tool).

**User (per customer, volatile):** previous checkpoint (commitments, objections, next action),
accumulated summary, pipeline state, notes index, appointments, lead context, current message,
"agora é…", bodies of skills matched by keyword, stage-classifier hint, and message-splitting hint.

**Output — eleven guardrails, in this order:** STOP, LGPD, sending pace, 24-hour window, repeated
copy, promise outside the table, semantic promise, promise without an open case, internal
vocabulary, calendar without tool use, AI notice. A veto returns to the model as a teaching error;
it retries, and every attempt has a cost.

**Calls per turn:** at least two (the turn and the checkpoint) using the **same** system. A large
prompt doubles the cost. Temperature, length, and language are **not** per-agent controls—they are
text.

## What the prompt controls

Persona and business context; diagnosis before an offer; qualification; what to say in each
situation; when to use a capability (by what it does, never by name); situation-specific limits;
tone, length, one question at a time; what to record for follow-up.

## Measured anti-patterns (each has a real defect behind it)

| Anti-pattern | What happens | Fix |
|---|---|---|
| "Encaminhe ao gerente Fulano tudo que não souber" | the model says "vou confirmar com o Fulano" **instead of using the calendar**; measured on a real agent | limit this to situations no capability covers; name situations, not people |
| "USE as ferramentas", "chame `update_lead_state`", "mantenha a casa em ordem" | operator-style prompts leaked jargon in 30% of turns; customer-service-style prompts leaked 0%, using the same tools | describe what the capability does ("ofereça horários", "consulte os materiais") |
| "lead", "etapa qualified", "webhook", "admin", "uuid" | internal-vocabulary veto; the prompt is the source | use the customer's vocabulary (patient, appointment, order) |
| "não invente preço", "apresente-se como assistente", "respeite STOP", "não mande de madrugada" | already enforced by a guardrail; only wastes context | remove it |
| "a equipe vai verificar e retorna" without opening a case | promise-without-case veto | "se precisar de uma pessoa, abra um caso e diga que alguém retorna" (the engine requires the case) |
| discount or deadline in the prompt that exceeds the promise table | promise veto | align with the table; if there is no table, the guardrail cannot act—create one |
| prices and deadlines in text when a catalog/materials exist | two sources of truth; the model chooses one | "consulte os materiais antes de responder preço, prazo, política" |
| `{{nome}}`, `{{empresa}}` | the engine does not replace placeholders; it injects context itself | use direct text |
| "resuma no fim", "leia o histórico antes de repetir a pergunta", "que dia é hoje" | already included in each turn's context | remove it |
| one 3,000-word block | doubled cost per turn and diluted attention | move situational content into product skills (the body is included only when relevant) |
| instructing the agent to "mover o lead" when its version has no pipeline | the agent lacks that capability for the turn | check `pipeline_ids` and the version's capabilities before giving the instruction |

## Review checklist (mark each item with the relevant prompt excerpt)

1. Identity in one sentence: who you are, who you serve, what the business does.
2. Diagnosis: 2–4 questions, one at a time, before any offer.
3. Decision: "if X, do Y" for the 3–5 most common paths.
4. Niche-specific situations: price objection, "vou pensar", out of scope, urgency.
5. Capabilities described by function, never by name.
6. Situation-specific limits; hand off based on the situation, not a named person.
7. Style: length, one question, emoji.
8. Nothing already enforced by the engine; no jargon; no placeholders.
9. Length: does it fit on one screen? If not, what belongs in a product skill?

## Product skills — where conditional content belongs

A situational script (price objection, reactivation after 30 days, appointment booking) becomes an
organization skill: its index is always present, while its body is included only when the keyword
appears or, if the skill has `any_tags`, when the conversation or contact has one of those tags.
Keep the body short and imperative, use unaccented Portuguese keywords (normalization removes
accents), and stay within 200 lines. Platform skills `agendamento` and `objecao-preco` already
apply to everyone.
