# Prospecting: choose when exit ("respond STOP") is offered

> Design spec + implementation plan. Measured at `origin/main` = `e593c58b0` (10/19/2026).
> Destination: **core** (it's a native prospecting mode, which is core; without anyone moving, nothing changes).

> **Screening note (20/10/2026).** This spec is from the author and is as he wrote it; two parts
> dela did NOT become code, and is marked instead:
>
> - **Mode of the 3rd message (`third_message`)** — **[removed by decision of the maintainer (doc 170 = B, 20/10): only 1st and 2nd]**. Reason: no
>  3rd mode, up to two messages to a stranger are sent without output (including a follow-up to someone
>  did not respond), and the only thing that holds the offer in them is the instruction to the model (§12). Marked
>  in §1, §3, §4.2, §4.3, §6, §8, and §10–§11.
> - **Off mode (`off`, "never offer", with risk acceptance)** — **[not implemented in this PR; depends on the maintainer's decision]**.
>  The author advertised it for a separate order. Marked in §1, §2.3, §3, §4.1, §4.2, §4.3, §5, §6, §7, §8, §10 and §11.

## 1. O problema

Today every first prospecting message comes out with the output pasted at the end, with no option:

```
Oi, tudo bem? Aqui é da Padaria Central?

Se não quiser mais receber mensagens, responda PARAR.
```

The person who assembles this is `comSaida()` (`lib/prospecting/rodape-de-saida.ts`), called in one place,
`lib/prospecting/worker.ts:291` (`body: comSaida(generated.texto, locale)`), and watched by
`tests/unit/prospeccao-oferece-saida-e-a-saida-funciona.test.ts`.

The right phrase at the right time depends on the **approach strategy** of the prospect, and the
product today only knows one. Three real strategies:

1. **Direct opening with offer** — the first message already presents the service. The exit has to go
in her. This is today's behavior, and the pattern continues.
2. **Stepped opening** — the first just greets and confirms the contact ("hi, how are you? it's from
[company]?"); the second (or the third — **[removed by decision of the maintainer (doc 170 = B, 20/10): only 1st and 2nd]**) presents the speaker and asks for permission; the offer comes
after. For those who prospect via unofficial WhatsApp (WAHA), the first message is the most
   risco: a "reply STOP" in the first line makes the message **look like a mass shooting**, and the
operating experience (report of actual use, not measured on the product) is that human openness and
short receives a response — and the person's response is what protects the number the most.
3. **[not implemented in this PR; depends on the maintainer's decision]** **No exit phrase** — the operator conducts the conversation in such a way that asking to stop is natural
(or serves an audience where the phrase gets in the way) and takes the risk. Today this is impossible without
edit code.

## 2. What doesn't change in any way

1. **Blocking by "STOP" is valid from the first message, in all three modes — including
off.** It does not depend on the footer: intake (`lib/channels/pos-entrada.ts`,
`ehPedidoDeOptOut` of `lib/opt-out/deteccao.ts`) runs on **every** message received. Who
Replying "STOP" or "stop messaging me" is blocked just like today. What is chosen is
**if and when the product offers the word**, never if it works.
2. **Default is output in the first message.** Configuration written before this key exists
remains the same, without anyone editing anything (`.default()` on Zod).
3. **[not implemented in this PR; depends on the maintainer's decision]** **Shutting down requires a person to accept the risk in writing, and it is recorded.** Start
campaign is now only from `admin` and only through the screen — by token it is refused
(`app/api/v1/prospecting/route.ts:120-125`). The acceptance records who and when, enters into
`api_audit_log` and appears on the campaign panel for as long as it exists.
4. **Before exit, no offer.** In delayed modes, the worker adds to the fixed instruction of the
opening that she **does not present service, price or proposal** — she only greets and confirms if
spoke to the right company; and the agent's context says the same for the messages before the one
leads to the exit. This is what makes delay defensible: dead-end messages are non-commercial; the
first commercial leads to exit. **Declared limit:** in the agent's responses this is instruction
prompt, not mechanical lock (see §12).

## 3. Comportamento

New campaign configuration: `exit_offer`.

| value | on screen | where is the exit |
|---|---|---|
| `first_message` (**default**) | "In the first message (recommended)" | at opening — **same as today** |
| `second_message` | "Delay for 2nd message" | in the 2nd automatic message to that person |
| `third_message` | "Delay for 3rd message" | in the 3rd automatic message to that person — **[removed by decision of the maintainer (doc 170 = B, 20/10): only 1st and 2nd]** |
| `off` | "Do not offer (I assume the risk)" | in none; requires acceptance of §6 — **[not implemented in this PR; depends on maintainer's decision]** |

**How do you count "message".** The opening is the 1st. Each outgoing message counts as an automatic message
by one of two paths — **a send, not a bubble** (a response sliced into three bubbles is
a message):

- **the agent responding to the person** (`send_message` at `lib/agent-engine/agent/inbound-turn.ts`);
- **an automatic follow-up** (`lib/agent-engine/agent/followup-turn.ts`) — the case in which the person
  **no** responded and the operator called a follow-up at the stage. Without counting it, the 2nd message to whom
  never responded would leave with no way out, which is the case with the greatest risk.

The output goes to the message whose number **reaches or passes** the target and has not yet taken it (`>=`, not `=`):
if the target's message couldn't take it (see edge cases), the next one takes it. Just once.

Rule that summarizes delayed modes: **no automatic message after the target leaves without the exit
already been offered.**

The output is the same as today (`rodapeDeSaida(locale)`: PARAR / BAJA / STOP by the language of
organization), pasted at the end of the text by the same `comSaida()` — deterministic, never written by the
model (the two reasons are in the header of `rodape-de-saida.ts` and are still valid).

### Edge cases (decided)

| case | what happens |
|---|---|
| the person responds "STOP" to any message, in any mode | blocked by ingestion, as today; nothing else comes out |
| the agent sends 2 messages in the same shift | each one counts; the output goes to the one that hits the target, only once (atomic reserve, §4.2) |
| the answer comes out in several bubbles | the output is pasted before slicing (`sendInBubbles`): it goes at the end of the text, in the last bubble |
| the guardrail vetoes the agent's message | does not count or reserve: counting only happens within `send`, after the chain approves |
| sending fails after counting | count and reserve are undone |
| an attendant responds via Inbox | **does not count** and the product does not write to the human's message. The screen shows "Exit not yet offered" for those who took over (§6) |
| escalation notice to lead (`aviso-de-escalacao.ts`) | does not count or take (operational warning, not approach) |
| follow-up by Meta official model (`template`) | does not count or take: the body of the approved model does not change. Prospecting today goes out by text (`type: "text"` on worker) |
| agent in assisted mode (`approved-reply.ts`) | does not count or count: the approved text cannot change after approval (`reply_body_changed_reapproval_required`). The worker already requires `operation_mode='automatic'` to approach |
| the model already wrote "answer STOP" at the end | `comSaida()` is idempotent: it does not duplicate |
| mode `off` **[not implemented in this PR; depends on maintainer's decision]** | nothing is counted towards the output; the agent context does not get the system phrase, but continues with "respect refusal and opt-out" (`context.ts`, today) |
| old campaign, without the key | `first_message` — nothing changes |

## 4. Data

### 4.1 Campaign configuration (without migration)

> Only `z.enum(["first_message", "second_message"])` entered the code: `third_message` **[removed by decision of the maintainer (doc 170 = B, 20/10): only 1st and 2nd]**; `off`,
> `exit_offer_risk_accepted` and the fields `_by`/`_at` **[not implemented in this PR; depends on the maintainer's decision]**.

`prospecting_campaigns.config` is `jsonb` validated by `campaignConfigSchema`
(`lib/prospecting/schema.ts`). Added:

```ts
// QUANDO a saída ("responda PARAR") é oferecida — depende da estratégia de abordagem.
// `first_message`: na abertura (o padrão, o de sempre). `second_message`/`third_message`: as
// mensagens antes dela não fazem oferta. `off`: nunca — só com o aceite de risco abaixo.
// Em TODOS os modos a palavra continua bloqueando (lib/channels/pos-entrada.ts).
exit_offer: z.enum(["first_message", "second_message", "third_message", "off"]).default("first_message"),
// Obrigatório e `true` quando `exit_offer = "off"`; proibido nos outros (refine).
exit_offer_risk_accepted: z.literal(true).optional(),
```

And, recorded **by the server** at `start` (never accepted from the body — `.strict()` refuses):
`exit_offer_risk_accepted_by` (`auth.actor.id`, always a user, because `start` per token is
refused) and `exit_offer_risk_accepted_at`. The body only says "I accept"; whoever accepted leaves the session.

The configuration is not edited once started (only `adjust_pace` exists), so the mode is fixed by
campaign — changing in the middle would leave part of the queue with one promise and part with another.

### 4.2 Counting and reservation (migration)

Two new columns in `prospecting_candidates`:

```sql
alter table public.prospecting_candidates
  add column if not exists automatic_sends smallint not null default 0,
  add column if not exists exit_offered_at timestamptz;
```

Why columns and not inference by messages: count outbound in table `messages` bubble count
as message and mix the human of Inbox; Searching for footer text depends on wording. To the
columns are the **reserve** that makes "once only" safe against two turns or two calls
competitors. Counting and reservation happen in a single atomic `update`:

```sql
-- contar este envio e, se for a vez, reservar a saída (devolve se ESTE envio leva a saída)
update public.prospecting_candidates p
   set automatic_sends = p.automatic_sends + 1,
       exit_offered_at = case
         when p.exit_offered_at is null
          and p.automatic_sends + 1 >= (case c.config->>'exit_offer'
                                          when 'second_message' then 2
                                          when 'third_message'  then 3 end)
         then now() else p.exit_offered_at end,
       updated_at = now()
  from public.prospecting_campaigns c
 where p.organization_id = $1 and p.conversation_id = $2
   and p.status in ('sending','sent')
   and c.organization_id = p.organization_id and c.id = p.campaign_id
   and c.config->>'exit_offer' in ('second_message','third_message')
returning p.id, p.campaign_id, p.exit_offered_at,
          (p.exit_offered_at = now()) as leva_a_saida;

-- desfazer (envio falhou): devolve a contagem e, se ESTE envio tinha reservado, a reserva
update public.prospecting_candidates
   set automatic_sends = greatest(automatic_sends - 1, 0),
       exit_offered_at = case when exit_offered_at = $3 then null else exit_offered_at end
 where organization_id = $1 and id = $2;
```

> `when 'third_message' then 3` and `'third_message'` of the filter **[removed by decision of the maintainer (doc 170 = B, 20/10): only 1st and 2nd]**:
> in the code the filter is `c.config->>'exit_offer' = 'second_message'`.

(`now()` is the same instant within the transaction, so `exit_offered_at = now()` identifies the
reservation made by this `update`; the implementation may return a boolean computed beforehand, if the
screening would prefer not to rely on it.)

In `first_message` mode, the worker writes `automatic_sends = 1` and `exit_offered_at = now()` next to the
`status='sent'`; in late ones and `off` (**[not implemented in this PR; depends on the maintainer's decision]**), only `automatic_sends = 1`. The screen says the same thing on
all. **No backfill:** old lines become `0`/`null` because the product doesn't know if they took
the footer; to say that they took it would be to invent a signal that the database does not keep. The `update` count
filters by campaign mode, so old line is never played (old campaign is
`first_message`).

The filter `status in ('sending','sent')` is the same as `prospectingConversationContext`
(`lib/prospecting/context.ts`). The index used for the search already exists
(`prospecting_conversation (organization_id, conversation_id)`).

**Isolation:** queries filter `organization_id` coming from the job / campaign line (source
trustworthy), never from the request body. No new policy: the columns enter a table that already
has RLS.

### 4.3 Migration triple

- `supabase/migrations/<timestamp>_<NNNN>_prospeccao_saida_configuravel.sql` with
`-- manifest: prospecting_candidates.automatic_sends + exit_offered_at — saída da prospecção na 1ª, 2ª, 3ª mensagem ou desligada`.
(In the code: "in the 1st or 2nd message" — 3rd **[removed by maintainer's decision (doc 170 = B, 20/10): only 1st and 2nd]**; off **[not implemented in this PR; depends on maintainer's decision]**.)
**Number:** the largest `NNNN` of `main` measured today is `0703`; the real number is taken immediately with
`pnpm checar:colisao-de-migration` (there is PRs of schema in flight).
- Idempotent appendix at the end of `supabase/baseline.sql`:
`-- ---- prospecção: saída configurável (migration NNNN) ----` + the same `add column if not exists`.
`not null default 0` in `add column` fills existing rows without data step.
- No new functions in `public` (queries are SQL parameterized in the code), so rule 9
to revoke `EXECUTE` does not apply.

## 5. Code — measured points

| file | change |
|---|---|
| `lib/prospecting/schema.ts` | `exit_offer` + `exit_offer_risk_accepted` with `superRefine` (§4.1) — the accepted and the `superRefine` **[not implemented in this PR; depends on maintainer's decision]** |
| `lib/prospecting/rodape-de-saida.ts` | equal functions; the header gets a paragraph about the modes and why turning off requires registered acceptance |
| `lib/prospecting/saida-configuravel.ts` (new) | `contarEnvioAutomatico(db, org, conversationId)` → `{ candidatoId, campanhaId, levaASaida, reservadaEm, locale } \| null` and `desfazerContagem(db, org, candidatoId, reservadaEm)`. Reads `organizations.locale` (same font as worker) |
| `lib/prospecting/worker.ts` | `body`: `comSaida(...)` only in `first_message`; in late cases, the fixed instruction gains the sentence from §2.4; writes `automatic_sends`/`exit_offered_at` (§4.2) |
| `lib/prospecting/store.ts` **[not implemented in this PR; depends on maintainer's decision]** | at `start`: with `exit_offer = "off"`, record `exit_offer_risk_accepted_by/_at` from the actor and issue the audit `prospecting.exit_offer_disabled` |
| `lib/prospecting/context.ts` | delayed modes with pending exit: "Before the message carrying the exit instruction, do not present service, price or proposal: introduce yourself and ask for permission. The system adds the exit instruction itself; do not write it." |
| `lib/agent-engine/agent/inbound-turn.ts` | in `send: (finalBody) => …` of `send_message` (today ~line 3660): out of preview, `contarEnvioAutomatico` → if `levaASaida`, `finalBody = comSaida(finalBody, locale)` before `corposEnviados.push` and `enviarComFotos`; if the send launches or fails to confirm, `desfazerContagem` |
| `lib/agent-engine/agent/followup-turn.ts` | at `send: (finalBody) => channel.send(…)` (~line 1221), the same, **skipping** when `modelo !== undefined` (template) |
| `app/api/v1/prospecting/route.ts` | the candidate `select` includes `p.automatic_sends`, `p.exit_offered_at` and `ct.is_blocked` (join to `contacts` via `contact_id`, with `organization_id`) |
| `app/app/prospecting/_client.tsx` | §6 |
| `lib/audit/actions.ts` | `prospecting.exit_offered` and `prospecting.exit_offer_disabled` (this **[not implemented in this PR; depends on maintainer's decision]**) |
| `lib/i18n/dicionario.ts` | the new strings from the screen, with `es` |

**Cost within the number lock:** `send` of `inbound-turn` runs with the
`pg_advisory_xact_lock` of the channel in hand (issue #654). The count adds **one** `update`
indexed there — in prospecting conversation in delayed mode he finds the line; in others, don't you think
nothing. Alternative, if screening prefers: count at `esperaForaDoLock` and undo at veto. The spec
keep `send` because it's the only point where "it's going to come out" is true.

**Relationship with PR #2680** (@webtecnica, open, touches `worker.ts` and in the same fence-test: o
body of the opening starts to come out in bubbles, `const corpo = comSaida(generated.texto, locale)`). To the
two changes are compatible — the one in this PR becomes
`const corpo = cfg.exit_offer === "first_message" ? comSaida(…) : generated.texto`. Quem entrar
then resolve the conflict by reading both sides; Don't rewrite his work.

## 6. Screen

In **Prospecting › 2. Prepare the approach**, just below "When the company enters the pipeline", a
`fieldset` "When offering the option to stop receiving", with the same design (radios), born
marked in **In the first message**:

- **In the first message (recommended)** — "The opening already tells you how to stop: If you don't want to stop
receive messages, reply STOP." The phrase after the colon is `rodapeDeSaida()` in
language of the ORGANIZATION (`organizations.locale`, the same as the sending language), never that of the interface.
- **Delay for the 2nd message** — "The opening only greets and confirms that it is the right company, without
offer. The instruction to stop is in the next message."
- **[removed by maintainer's decision (doc 170 = B, 20/10): only 1st and 2nd]** **Delay for 3rd message** — "The first two messages do not make an offer: greet,
then introduce yourself and ask permission. The instruction to stop comes in the third."
- **[not implemented in this PR; depends on the maintainer's decision]** **Do not offer** — when checked, a warning box opens (alert color, not error color):

  > **You are turning off the instruction to stop receiving.** Without it, who doesn't want your
  > messages usually use **Report spam** on WhatsApp — the system doesn't know, and reports
  > lead to the number of this connection being blocked. Replying STOP continues blocking contact, but the
  > person won't know this. This choice is registered in your name.
  >
  > ☐ I understand the risk and want to start without offering the option to stop.

The start button is disabled until the box is checked; the server refuses `off` without
`exit_offer_risk_accepted: true` (422), so the rule is not screen dependent.

In both delayed modes, an example appears below the instruction field (help text, not
filled in alone), p. ex. to the 2nd: "In the first message, just say hello and ask if it's from
company. When the person responds, introduce yourself and ask permission to show you the service."

From the campaign dashboard:

- next to "Replied", a new number **"Asked to stop"** (`is_blocked` from the company's contacts
  campaign);
- the chosen mode, in full; at `off` (**[not implemented in this PR; depends on maintainer's decision]**), "No option to stop — risk accepted by <nome> at
  <data>";
- in the line of each company addressed in delayed modes: "Exit offered" / "Exit not yet
  offered."

## 7. Living System Checklist

1. **Who feeds me?** The administrator, over the radio at `/app/prospecting` → `config.exit_offer`;
   the count is fed by the two autosend paths (`inbound-turn`,
   `followup-turn`).
2. **Who do I feed?** `comSaida()` → the body that goes to the canal; `exit_offered_at` → the screen
   campaign and the agent context (`context.ts`).
3. **What record do I issue?** In `api_audit_log`: `prospecting.exit_offered` (metadata `campaign_id`,
   `candidate_id`, `conversation_id`, `message_number`, `via: inbound_turn | followup`; no text
   nor telephone, like `prospecting.approach_sent`) and `prospecting.exit_offer_disabled` at the beginning
   of the campaign at `off` (actor = who accepted) — this **[not implemented in this PR; depends on the maintainer's decision]**.
4. **Where do I appear on the screen?** In the Inbox conversation (the message with the output), in the panel and in the lines
   from `/app/prospecting` (§6).
5. **By which door?** `/app/prospecting`, already in the navigation catalog. No new screens.
6. **Anti-death?** In late cases, the pending output does not die: the reserve is only consumed when the
   message goes out, comes back if sending fails, and `>=` makes the next delivery if the target's one couldn't. No
   `off` (**[not implemented in this PR; depends on maintainer decision]**), none — by registered administrator choice.
7. **Where is it configured?** The §6 radio, by campaign. No configuration = today's default.
8. **AI↔human continuity?** Whoever takes over sees in the company line whether the exit has already been offered and, in the
   panel, if the campaign is `off`; the agent sees in the context that he should not make an offer before the
   output or write it.
9. **Loopback?** "Asked to stop" next to "Responded", by campaign: o
   Administrator compares campaigns in four modes and sees the effect of the strategy. **Debt
   declarada:** spam reports and bans do not reach the system (WhatsApp does not notify you), so the
   tie measures what can be measured, not the entire risk.
10. **Map:** `docs/architecture/native-prospecting.architecture.json` wins the piece
    `saida-configuravel` with edges `inbound-turn → saida-configuravel`,
    `followup-turn → saida-configuravel`, `saida-configuravel → prospecting_candidates`.

## 8. Tests (and the sabotage of each one)

| test | what proves | sabotage that has to turn red |
|---|---|---|
| `tests/unit/prospeccao-oferece-saida-e-a-saida-funciona.test.ts` (updated) | `first_message` keeps sending `comSaida`; old config looks like `first_message` | change Zod's pattern |
| `lib/prospecting/schema` (new cases) **[not implemented in this PR; depends on maintainer's decision]** | `off` no acceptance → rejected; accepted in non-`off` mode → rejected; `exit_offer_risk_accepted_by` in the body → rejected (`.strict()`) | remove the `superRefine` |
| `tests/unit/prospecting-worker.test.ts` (new cases) | late: body is the raw text **and** the instruction has the phrase "no offer"; `off`: raw text without the phrase; default: `exit_offered_at` recorded | remove the phrase from the instruction; remove `comSaida` from the default branch |
| `lib/prospecting/saida-configuravel.test.ts` | 2nd: the 1st automatic sending after opening takes it, the next one does not; 3rd: only the 2nd after opening (**[removed by decision of the maintainer (doc 170 = B, 20/10): only the 1st and 2nd]**); `>=` covers the target that could not be taken; undo returns count and reservation; `first_message` and `off` do not count | exchange `>=` for `=`; remove `exit_offered_at is null` |
| `inbound-turn` (new case) | in a prospecting conversation on the 2nd, the 1st `send_message` leaves with the exit and the 2nd on the same shift does not; preview does not count | **remove the call** at `inbound-turn.ts` (sabotage the call, not just the helper) |
| `followup-turn` (new case) | text follow-up counts and leads; of template no | remove call on `followup-turn.ts` |
| `store`/route (new case) **[not implemented in this PR; depends on maintainer's decision]** | `start` in `off` writes `_by` = session actor and outputs `prospecting.exit_offer_disabled` | record `_by` from the body |
| `tests/invariants/` (new, `pnpm test:db`) | the columns exist after installing and updating the baseline; the `update` count with `organization_id` from org B does not touch the line from org A | exchange `p.organization_id = $1` for nothing |
| `tests/e2e/` (case in the prospecting spec, if any, or new spec in `SPECS_PARTE_N`) | the radio is born in "In the first message"; "Do not offer" without checking the box leaves the button disabled; checked, the campaign starts and the panel shows "risk accepted by" | — |

**Pair test (the path goes through an agent):** through the screen, a campaign in the 2nd with test connection —
the opening comes out without "STOP", the person responds "yes", the agent's response comes out with "STOP" at the end;
**and** `contarEnvioAutomatico` direct call to the same conversation returns `levaASaida: false` (already
offered). Repeat for the 3rd (**[removed by decision of the maintainer (doc 170 = B, 20/10): only 1st and 2nd]**). Both sides have to agree.

## 9. Out of scope

- Write the output in a human message in Inbox, or count it.
- Mechanical guardrail against offer before exit — today it is a prompt instruction (§12).
- Change the opening fixed phrase in standard mode ("the data came from public research…").
- Batch sending campaigns (`lib/campaigns/`), which have their own opt-out rule.

## 10. Delivery

- Fragment `.changes/prospeccao-saida-configuravel.md`: `impacto: capacidade_nova`,
  `secao: adicionado`, title "Prospecting lets you choose when to offer the option to stop
  receber: in the 1st, 2nd or 3rd message, or don't offer." `pnpm release:conferir`.
  (Entered: "… in the 1st or 2nd message" — 3rd **[removed by maintainer's decision (doc 170 = B, 20/10): only 1st and 2nd]**; not offering **[not implemented in this PR; depends on maintainer's decision]**.)
- `docs/features/native-prospecting.md`: paragraph of modes, acceptance and edge cases.
- Destination declared in the PR: **core** — without anyone touching the radio, the common operation continues
  identical.
- **Commits separated by mode**, so that screening can accept one part and discuss another: (1)
  triple + counting + delayed modes; (2) `off` mode with acceptance and audit — **[not implemented in this PR; depends on the maintainer's decision]**. The `off` is the point at
  that the maintainer can disagree, and shouldn't drag the rest.

## 11. Implementation plan (order)

1. **Branch** of `origin/main` (this: `spec/prospeccao-saida-depois-da-resposta`); `git fetch` and
   `pnpm checar:colisao-de-migration` to get the number.
2. **Triple migration** (§4.3) in a single commit (pre-commit charges).
3. **Schema + helper** (`schema.ts`, `saida-configuravel.ts` + test) — test first, red,
   then the code.
4. **Worker** (branches per mode, statement, columns) + updated test-fence. If #2680 already has
   entered, depart from his form.
5. **Connections**: `inbound-turn.ts`, `followup-turn.ts` and `context.ts`, with connection tests.
   Commit, then sabotage each call point and write down "Red N(s) of M, predicted".
6. **Audit** (`actions.ts` + `prospecting.exit_offered`, fire-and-forget).
7. **API + screen + i18n** of delayed modes (`route.ts`, `_client.tsx`, `dicionario.ts`).
8. **[not implemented in this PR; depends on maintainer's decision]** **Commit separate from mode `off`**: refine, `store.ts` (accepted by actor),
   `prospecting.exit_offer_disabled`, warning box on screen, tests.
9. **Docs + mapa + fragmento.**
10. **Pre-flight** (`bash .agents/skills/deskcomm-contribute/scripts/pre-voo.sh`) and the CI gates at
Internal PR of the fork (this machine does not run Docker test).
11. **On-screen test** in a test installation — non-STOP opening; response; 2nd (or 3rd — **[removed by decision of the maintainer (doc 170 = B, 20/10): only 1st and 2nd]**) with
TO STOP; "STOP" responded to opening blocking; "Do not offer" requiring acceptance (**[not implemented in this PR; depends on maintainer's decision]**) — with
evidence at `evidence/prospeccao-saida/`; only then the PR for the product.

## 12. Limites declarados

- **The real effect on banning and reporting is not measurable by the product:** it is an operation report, and
WhatsApp does not notify a report. The PR presents this as the trader's strategy, and the accountant
"They asked to stop" is what the product can observe.
- **"No offer before departure" is a prompt instruction in the agent's responses**, does not crash: a
model may disobey. At opening, the fixed instruction is from the worker; in the following, the context.
A mechanical lock would ask for a "this is offering" classifier, which is another deliverable (§9).

Measured and closed: no test fixes opening instruction text
(`git grep "primeira abordagem curta"` only thinks `worker.ts`), then add the modes phrase
Delays do not break existing fences.
