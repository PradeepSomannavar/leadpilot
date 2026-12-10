# Inbox: who is in charge of this conversation

Base `origin/main` @927dfa51 · worktree `/Users/rafaelmelgaco/wt/inbox-comando` · branch `feat/inbox-quem-manda`.

This file is the **second** version. The first was submitted to five critics who measured it at Postgres
real; the regression lens returned **TO** and two decisions died. What follows already incorporates the
repairs — dead decisions are at an end, with the measurement that killed them, so that no one can resurrect them.

## The 4 complaints and the measured cause

| # | Complaint | Root cause MEASURE |
|---|---|---|
| 1 | It is not known who is in control | Nobody is. `fn_conversation_assign` never plays `bot_silenced_until`, and the modern engine never reads `assignee_kind` (`grep -rn "assignee_kind\|assigned_to_user_id" lib/agent-engine/` → rc=1). A human gives "Take over" and the AI continues responding; it only stops for 5 sliding minutes when the attendant **sends** (`extendBotSilence`, `app/api/v1/messages/_handler.ts:248`). |
| 2 | It is not known if the AI is active, nor is it on/off | There is only the ON button (`reactivate-bot`). There is no route or OFF button. |
| 3 | There is no attendant badge | The payload returns `assigned_to_user_id` raw. The tool MCP resolves `assigned_to_user_name` by the SAME handler (`lib/mcp/tools/conversations.ts:74`): **the AI knows the name of the person answering; the screen doesn't.** `components/kanban/OwnerBadge.tsx` (human vs. AI by geometry, with testing) never left `components/kanban/`. |
| 4 | Activities do not show transfers | `claim`/`transfer`/`release` do not emit any activity (grep on all three routes: zero). The AI↔human round trip **already** emits (`handoff_triggered`/`handoff_resolved`) and **already** appears on the panel — only the exchange between humans is silent. |

## The unique concept: `comandoDaConversa()`

`lib/inbox/command-of-the-conversation.ts` — pure function, no I/O, three real consumers (list line,
header, panel). Answer both questions with ONE truth, reading only columns that the line already carries:

```
Comando = { quem: "humano", userId, nome } | { quem: "automatico" } | { quem: "aguardando" } | { quem: "encerrada" }
MotivoDoSilencio = "atendente_no_comando" | "contato_travado" | "pausado" | "resposta_humana_recente"
```

Four reasons, not six: `janela_fechada` left because the primary channel (WAHA) **doesn't have** a 24-hour window
(`lib/channels/capabilities.ts:15` `freeformOutsideWindow: true`) and the person who already responds to this on the screen is
o `JanelaSelo`, provider-aware; `encerrada` left because `STATUS_LABEL` already shows it. Reason that doesn't change
no one's action is telemetry, not information (invariant 5).

## Decisions

**R1 — "Take over"/"Transfer" silences the automatic; "Release"/"Close" returns it.**
`fn_conversation_assign` (`create or replace`, **same 6-arg signature** — new signature would create
overload and the 5 calls by name would fail with *is not unique*, measured) starts recording
`bot_silenced_until`. Three arms:
- `p_reason = 'routing'` → **don't move**. The rotation distributes, does not take command. Without this caveat, a
org at `round_robin` (worker every 1 min on a trigger that fires on EVERY new conversation) would have the
AI silent on the first message of each customer's life — measured — and the screen that turns on the rotation doesn't say
a word about AI.
- destino humano (`claim`/`transfer`) → `'infinity'`.
- destino nulo (`release`) → `null`.
And `close` cleans it together: without this the silence leaks into the NEXT episode, because the intake reuses the SAME
chat line (`on conflict do update`) and `Fechar` doesn't let go of the owner, on purpose.

Uses the gate that the engine **already reads** — no engine lines change. That's why we don't mess with
`assignee_kind`: it is never cleared by close/release, so it would become permanent muteness for the person.

**R2 — on/off on screen.** `POST /api/v1/conversations/[id]/pause-ai`: silences and, if no one is
owner, assumes it for whoever clicked — pausing without an owner would leave the conversation without any actor, which is death by
definition (invariant 4). Symmetric pair of `reactivate-bot` that already exists. **One** button in the same slot with
two labels ("Pause automatic" ⇄ "Return to automatic"): two buttons cost 85px in a bar that
I already blew the 392px box at 1280px once. And "Return to automatic" now also appears in
`closed`/`archived` — today a closed conversation with the automatic stopped has NO return door
for anyone who is not the owner.

**R3 — the name of the person answering arrives on the screen.** `assigned_to_user_name` in the payload (list + get). The lookup uses
`createAdminClient()` **only for the name** — the DATA client does not change, otherwise the service role bypasses
`conversations_select` and turns off the entire `visibility_mode`, silently. Without service role, the field comes
`null` **declared** (as `team/assignable` does), never by accident: `resolveUserNames` with the client
route returns `null` for everyone silent (GoTrue responds 403 `not_admin` and supabase-js does not launch).
Recorded decision: whoever sees the conversation knows who is answering it — including `viewer`. Expands from
purpose the spec 13 §4 matrix, for the same reason as the exception that `team/assignable` has already opened: it is not possible to
show the conversation to someone and hide who it is from.
`OwnerBadge` is reused (geometry, never color) in the header always, and in the list only when it discriminates —
`mostrarAtendente` only on tabs where there can be more than one owner, under the same rule as the channel badge.
And the **Queue now includes `pending`**: today the conversation that the automatic escalated does not appear in the tab
none that the `agent` can see.

**R4 — command exchange enters timeline that ALREADY exists.** Four new types in
`ACTIVITY_LABELS` (exhaustive `Record<ActivityType,string>`, enforced by the compiler) emitted by
claim/transfer/release/pause. **No new table, no new route, no second timeline**: the round trip and the
back AI↔human already live there and a "Who Answered" section next to it would be two places telling the same
history. The reason that the person writes when transferring becomes `reason` of the activity — today it
dies in `metadata` of the audit, which only `admin` reads.

**R5 — the RLS hole that the measurement found to be free.** `cae_select` is org-flat while
`conversations_select` is visibility-aware: a `agent` in `own` mode reads 0 colleague conversations and **1** line
from `conversation_assignment_events` of the same conversation (measured). The policy starts to inherit the scope, in the form
of `messages_select`, and wins case in `gov-5-visibility-scope.test.ts`.

## Lexicon
The status word is **"automatic"**, not "IA" — it is already a contract in 4 files and is locked by
`tests/unit/handoff-por-orcamento.test.ts`, whose NEGATIVE control literally uses "Voltar para a IA"
like sabotage that must be disapproved. New labels: "Took over the conversation", "Transferred the conversation",
"Allowed the conversation", "Paused the automatic". No bare verb, none ends in a preposition.
Every new label passed by `t()` is added to `lib/i18n/dicionario.ts` in the same commit.

## DEAD decisions (do not resurrect)
- ~~`or v.assignee_kind='user'` in `isLeadInHandoff`~~ — the gate is by CONTACT and `Fechar` does not release the owner:
measured in pg17, the normal end of a service (Assume→Close) left the AI forever muted at that point.
contact, including in a NEW conversation from another number.
- ~~`conversation_assignment_events` ganha `from_kind`/`to_kind`/`to_agent_id`/`note` + rota de leitura~~ —
the premise was false (the two transitions that matter already generate visible activity); `note` would take text
free on client from a table that only `admin` reads to one that every member reads, outside the cascade LGPD and
no retention; and the agent's FK broke agent's `DELETE` with 23514 in an append-only table.
- ~~`p_note` in `fn_conversation_assign`~~ — `create or replace` does not replace signature: becomes overload and
the 5 calls by name fail with *is not unique* (measured).

## DoD specific
Versioned migration + idempotent appendix in `baseline.sql` + line in MANIFEST · `pnpm test:db` local ·
Screen E2E on a fresh database (DoD 12) · new label at `dicionario.ts` · `revoke ... from public, anon`
on both sources in any function touched · map `escalacao-ciclo-humano.architecture.json` updated.
