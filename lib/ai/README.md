# lib/ai/

> This README was a placeholder from Spec 05 until 2026-10. He points to the sources; does not list
> models or counts, which become stale.

## Where the system uses AI

The single list is [`pontos/registro.ts`](pontos/registro.ts): each template call is a **dot**
(`agent_turn`, `intent_router`, `sentiment_classify`, `transcricao_de_audio`…), grouped by role
to the screen (attend, understand, protect, remember, perceive, improve). He feeds
`/app/ai/providers` and `/app/ai/runs`, and `tests/unit/pontos-de-ia-completude.test.ts` fails both
sentidos: call outside the register and registered point that no code calls. To see the points:

```bash
grep -nE '^\s*id: "' lib/ai/pontos/registro.ts
```

## Which model and which key

- The choice of model is **per organization and per point**, at the database (`ai_purpose_bindings`), validated
  contra o registro.
- Key is BYOK by organization (`ai_provider_credentials`, encrypted). Without it, fallback is key
env platform — see `lib/agent-engine/edge/llm/credentials.ts` header.
- The spending ceiling is at `ai_budgets`.

## Where everything lives

| Path | What |
|---|---|
| `lib/agent-engine/` + `workers/agent-worker` | Agent canonical runtime (inbound turn, follow-up, router) |
| `runtime/` | Old runtime, `@deprecated` — don't add features |
| `decisao/` | The Jev (System One): parallel decision tasks — weather, orders, handling, router |
| `rag/`, `knowledge/`, `embeddings/` | Ingestion, indexing and search in the knowledge base by organization |
| `workers/media-derive-worker.ts` | Transcript, view and PDF → text to template |
| `workers/ai-sentiment-worker.ts` | Conversation sentiment → handoff to a human |
| `workers/voice-agent/` | Voice Agent (AudioSocket/Asterisk) |
| `lib/mcp/` | CRM exposed via MCP to external agents |
