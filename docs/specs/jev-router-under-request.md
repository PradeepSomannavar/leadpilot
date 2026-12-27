# O Jev on the router, on demand

Autor: @vitorlacerdadigital (PR #2061). Cutoff and R2 rule applied by screening, for
maintainer's decision (doc 89, response B).

## What changes

`organizations.settings.jev.modo_roteador` chooses how the router queries both IAs
when the "Choose which agent picks up" task is deciding:

- `comparacao` (default, and that of every previous installation): the usual AI and Jev respond
  to the same message; the choice of Jev only applies if the AI has always responded (R2).
- `sob_demanda`: Jev chooses first, and the usual AI is only called when he fails, no
  finds intent, falls below minimum confidence, or chooses an intent that the router does not
  has.

## Rule R2 continues to apply where it protects most (decision B)

On-demand mode **only connects where the company has the usual AI**. Without it, the rule of
hoje: the shift runs in comparison, and the choice of Jev is not valid without the AI always having
answered. The question “does it have the usual AI?” is the same as the AI call always makes
before leaving (`resolveOrgLlmConfig`), and is done in three places:

1. in turn (`resolve-turn-agent.ts`), per router, with its provider — it's the fence that
   worth it, because the key can be removed after the mode is chosen;
2. no `PATCH /api/v1/ai/jev`, which refuses `modo_roteador: "sob_demanda"` with
   `jev_sem_ia_de_sempre` (422);
3. on Jev's card, which doesn't offer the option and says why (`roteador_tem_ia_de_sempre` on
   `GET`).

The **Test Classification** preview follows the same rule.

## What is NOT included in this PR: the conversation history for Jev

Jev continues to receive only the current message (R4). Send previous messages to TypeSafe
wait for her response about LGPD (DEC-012, choice 2: wave 4 is held until the response).
The author's work in this part is preserved, with his commits, in the branch
`resgate/2061-com-historico-do-jev`.

## The usual AI window

`ai_routers.config.context_message_count` (0 to 16) is the window of previous messages that the
**AI as always** receives to classify. Existing routers follow with 4; routers
new ones start with 8. She doesn't go to Jev.

## The record of each decision

Each routed turn writes a line of no text to `jev_router_decisions` (migration 0547):
effective mode, origin of decision, reason for booking, usual AI window, known cost
and total time. In AI › Executions › Routing, the sample of up to 500 cases shows cost and
latency by mode, the comparison between intentions when there are both opinions, and the review
correct human. Agreement between models is not accuracy; human review is metric
separate. Retention: for Jev observations, 90 days with a floor of 30.

## Living System Checklist

1. Input: the message from the customer in turn (`resolveConversationTurn`).
2. Output: `consultarJevNoRoteador` → `destinoDoVeredito` → shift agent.
3. Registration: mode change and revisions in `api_audit_log`; cost in `llm_calls`, comparison
at `jev_observacoes`, decision at `jev_router_decisions`.
4. Screen: `CartaoDoJev`, router and AI editor › Executions › Routing.
5. Porta: IA › Providers, already in the navigation catalog.
6. Continuity: without the usual AI, the mode won't turn on; with it, the reservation covers Jev.
7. Return: human review, costs and booking reasons guide you back to comparison or
pause the task.
8. Map: `docs/architecture/agent-turn.workflow.json`, we `jevRoteador` and
   `jevDecisoesRoteador`.
