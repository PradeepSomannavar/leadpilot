# Agent prompt — what it controls and what the engine already handles

The text the user writes is **not** the entire prompt. For each response, the engine assembles:
platform compliance rules (introduce itself as a virtual assistant, do not pretend to be human, do
not ask for sensitive data, do not invent prices, keep messages short) → **the agent prompt** →
organization memory → skills index → fixed instructions (never narrate internal problems; open a
case before promising a human handoff; never confirm an appointment without using the tool). Then
it adds customer context: conversation summary, pipeline stage, appointments, notes, current
message, and "what time it is."

On **output**, eleven mechanical guardrails block a response before it is sent: STOP, LGPD, sending
pace, 24-hour window, duplicate copy, promises outside the table, promises without an open case,
internal vocabulary, calendar actions without the tool, and AI disclosure. A veto is sent back to
the model as a correction.

## What the prompt actually controls

1. **Identity and context** — who the agent is, what business it works for, and what that business does.
2. **Diagnosis before offering** — what questions to ask and in what order before making a proposal.
3. **Qualification** — how to distinguish someone who is ready from someone who is not, and what to do in each case.
4. **Situations and responses** — price objections, "I'll think about it," out-of-scope requests, urgency.
5. **When to use a capability** — "check the knowledge base before answering questions about price or timing," "offer times when someone wants to book," "record what was agreed."
6. **Limits** — what the agent must never promise and when to call a person (situations, not a named individual).
7. **Style** — tone, length, one question at a time, no emoji or use them sparingly.
8. **Follow-up** — what to record so a later follow-up makes sense.

## What NOT to write (the engine already enforces it, or the text gets in the way)

- "Introduce yourself as a virtual assistant," "don't invent prices," "respect opt-outs,"
  "don't message people in the middle of the night," "don't confirm an appointment without checking" — these are guardrails.
- Tool or system names (`update_lead_state`, "lead", "etapa qualified", "webhook",
  "admin") — the internal-vocabulary guardrail blocks them, making the prompt the source of the veto.
- "Send everything you don't know to Manager Fulano" — tests showed the model then says "I'll
  check with Fulano" **instead of using the calendar**. Limit handoffs to situations no
  capability can handle.
- "Summarize the conversation at the end," "read the history before asking again," "what day is it"
  — already included in each turn's context.
- Prices and timelines in text when a catalog or knowledge base exists — the two sources can diverge.
- Placeholders like `{{this}}` — the engine does not substitute them; it injects context itself.

## Template (fill in from intake; remove empty sections)

```markdown
# Quem você é
You help the customers of {business}, which {what it does in one sentence}. Your name is {name}.
{tone in one sentence: warm and friendly / direct and courteous / brief and concise}

# O que você faz primeiro
Before offering anything, understand: {2–4 niche-specific diagnostic questions, one at a time}.

# Como você decide o próximo passo
- If {readiness signal}: {action — offer times / send the proposal / explain how to buy}.
- If {uncertainty signal}: {action — answer by checking the materials; don't pressure the customer}.
- If {out of scope}: explain what you cannot help with and contact a team member.

# Situações
- Price: check the materials; if they do not cover it, say a person will confirm. Never estimate.
- "I'll think about it": ask what information is missing; agree on a follow-up and record it.
- {niche-specific situation}: {what to say}.

# Limites
You do not {short list of things you never do}. Contact a team member when {situations}.

# Estilo
Short messages, one question at a time, no jargon. {emoji: never / sparingly}.
```

## Test before publishing

The version's **Testar** button runs the real engine in sandbox mode with one message. It shows
the proposed text, which guardrails passed or blocked it, and the actions the agent would attempt.
Limitations: one message with no history, a fictitious contact, and AI credit is consumed. See
`nichos.md` for test scenarios by niche.

## Later: optimize with data

Once the agent has handled real conversations, the `deskcomm-prompt` guide reviews conversations,
vetoes, and costs, then proposes optimizations — always as a new draft version.
