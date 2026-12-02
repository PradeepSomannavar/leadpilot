# HANDOFF — the 3-hour silence of human resumption doesn't stick to the bench

> **Privacy note.** This record was anonymized before entering the
> repository, which is **public**: lead, attendant and tenant names, the
> negotiated value and the production UUIDs became labels. None of this is
> necessary for the defect — what matters are the times, the
> `sent_via='external_device'` and the call sequence, and these are
> intact. The case remains reproducible.


> ⚠️ **PERMANENT INSTRUCTION:** read at the BEGINNING of every session that investigates this
> defect and UPDATE + COMMIT with each advance. Progress only counts on PROOF
> VISIBLE (real query vs. production, real log, real replay — no
> "should work"). Commit this file together — change only in working
> tree gets lost.

## The case that exposed the defect (a production tenant, 2026-09-02)

A lead (`contacts.id = <contato-1>`,
`conversations.id = <conversa-2>`) spoke with the
agent the agent. In parallel, a human (a workshop attendant) responded to her
**direct via WhatsApp on the workshop cell phone** — three messages `fromMe=true`,
`sent_via='external_device'`, at 11:59:45, 12:09:42 and 12:18:53 (invoice,
period of 2 days, a closed amount).

`handleOutboundFromUserPhone` (`lib/waha/ingest.ts`) exists precisely to
this case: when it sees `fromMe=true` outside of composer/IA, it calls
`silenciarBotPorRetomadaHumana`, which should silence the bot for 3h
(`HUMAN_TAKEOVER_SILENCE_MS`) without needing a formal handoff. **Not muted
none of the three times.** The bot continued to respond over the human
(e.g. at 12:11:40, more than 100s after the 2nd attempt at silence), asking for
new information that the human had already resolved — and that is where the effect comes from
collateral that motivated the original investigation: the agent saying "I have already registered
your query with the attendant" without ever calling any handoff tool
(see commit from this same day at `operator-turn.ts`/`inbound-turn.ts` — prompts
reinforced so as not to describe an action that was not performed).

## What was MEASURED, without success in explaining

```
$ psql "$SUPABASE_DB_URL" -c "select bot_silenced_until, now() from conversations where id='<conversa-2>'"
 bot_silenced_until | now
---------------------+-------------------------------
                     | 2026-09-02 12:28:13.536988+00
```
(empty 100+s after the 3rd mute attempt, which should have been valid until ~15:18)

Eliminated, one by one, with evidence — **not any of these**:

1. **Code not deployed** — `faf9446ba` (fix from Aug 30, same tenant,
"the attendant") is the ancestor of `v1.11.0`, the tag running in production.
2. **RLS blocking silently** — `service_role` has `rolbypassrls=true`
   medido (`select rolbypassrls from pg_roles`), e a JWT do `.env` decodifica
   with the correct `role: service_role`.
3. **Duplicate contact/conversation** (LID vs phone) — there is only 1 contact and 1
   conversation to the lead (`wa_identity` matches, `wa_lid` matches).
4. **Queue race/timing** — the top responding job (`647cdd97`) was
created at 12:11:21 and ran at 12:11:29, **more than 100s** after silence
have been set (12:09:43). Huge gap, it's not a race.
5. **RPCs of the ingestion path by resetting the field** — `fn_upsert_wa_conversation`
and `fn_mark_conversation_message` (the two calls in every message
   inbound/outbound) were read in SQL: none touches `bot_silenced_until`.
6. **All other writing from the field in the repo** — `grep -rln bot_silenced_until`
integer (app/lib/sql) was read. There are 3 legitimate places that reset the
purpose field (close conversation without formal handoff, `fn_conversation_assign`
when releasing assignee, "return to automatic"), but **none were triggered**:
`conversation_assignment_events` is **empty** for this conversation (never
ran claim/release/transfer/routing on it) and there is no corresponding entry
at `api_audit_log` in the range.
7. **`console.error` swallowed** — tested that unstructured output REALLY
   aparece em `docker logs` (outras linhas non-JSON aparecem normalmente), e
None of the 3 silence attempts resulted in a read or update error.
8. **General mechanism broken** — other conversations from the SAME tenant, in the SAME
   window, remained correctly silenced for 27+ consecutive minutes
   (`grep "turno pulado" nos logs do worker`, lead `<uuid-producao-removido>`).

## The reproduction that WORKED (and therefore does not close the case)

I ran the real function `silenciarBotPorRetomadaHumana` against the real API of
production (same endpoint, same service role key), with a contact+conversation
synthetics created just for the test (deleted later):

```
=== 4. chamando silenciarBotPorRetomadaHumana ===
[diag] valor lido antes do update: null
[diag] resultado do update — data: [{"bot_silenced_until":"2026-09-02T15:47:48.37+00:00"}] error: null
=== 5/6. lendo depois (imediato e após 3s) ===
bot_silenced_until: 2026-09-02T15:47:48.37+00:00   ← gruda
=== 7/8. simulando um novo inbound (fn_upsert_wa_conversation de novo) ===
bot_silenced_until: 2026-09-02T15:47:48.37+00:00   ← continua gravado
```

In other words: **the same code, against the same bank, using the same path, works
perfectly when isolated.** This rules out "simple deterministic bug in the
code" as an explanation — the defect only appears in real conversation, under the
real competition (9 messages in 20 minutes, AI shifts firing almost
without intermission).

## Remaining hypothesis, unverified

No access to Supabase's internal logs (API/Postgres own logs
provider — not exposed via `docker logs` in this environment), you cannot see the
that the REST API actually responded to the 3 actual calls. The two hypotheses
that remained, none confirmed:

- The real `UPDATE` received `error: null` but affected 0 rows for some reason
specific to that request (not reproduced in isolation).
- Something in Supabase's PostgREST/pooler layer (outside our code) under
high competition for writing in the same line.

## Next step (needs access that this session didn't have)

In the Supabase panel of the project (`<ref-projeto-producao-removido>`) → **Logs → API
Logs / Postgres Logs**, filter by `PATCH /rest/v1/conversations` in
interval **2026-09-02 11:59:00–12:19:00 UTC**, and check the filtered `id` and the
response body of the 3 calls. This shows whether Supabase received and
processed the request as a `UPDATE ... 0 rows` (silent) or something else.

## What has ALREADY been corrected in this same session (does not depend on this finding)

- `lib/agent-engine/agent/operator-turn.ts` (`SYSTEM_DO_OPERADOR`) — o Operador
is now instructed not to treat a promise written in the past ("I registered
with so-and-so") as proof that something was recorded in the CRM.
- `lib/agent-engine/agent/inbound-turn.ts` (`AGENT_TOOL_DEFS.open_human_case` e
`.request_human_handoff`) — reinforced descriptions: mention someone’s name
does not replace calling the tool in the same turn.
- `typecheck` 0, `lint` 0, `tests/unit/operador-*.test.ts` +
  `tests/unit/handoff-fantasma-fiacao.test.ts` + `tests/unit/entrega-de-capacidade.test.ts`
  → 55/55 verdes.
- Card da lead (`crm_leads.id = <id-3>`) movido
manually for stage `repassado-ao-atendente`, with activity recorded in
`crm_lead_activities` explaining manual correction — the stage **doesn't**
reflects a corrected automation, it is a one-off fix for that card.
