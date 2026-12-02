# Routing by sender

Destination: core. Agent identification and selection are common infrastructure; with zero rules the previous behavior remains intact.

CONFIRMED by code: `ai_routers.config.sender_routes` accepts up to 100 pairs of `phone` (DDI, normalized to E.164) and `agent_id`. The router editor allows you to add, remove and change the association. PATCH requires admin and validates agents from the same organization. There is no schema change.

With one or more rules, the router operates exclusively by identity: it resolves to the chat number that the channel recorded in the last message received from the conversation (the message id of WAHA), filtering organization, channel and session. The telephone number in the contact form does not participate: it can be edited on the screen and by data proposal. Chat without number (`@lid`) uses public fallback. A message claiming to be a secretary does not participate in the choice. A ruleless number uses mandatory public fallback, unlike reserved agents. Intentions, campaigns and sticky do not change this choice. Rules are re-read every turn, including follow-up. Identification by number does not replace additional authentication for sensitive actions. If the router cannot be read, the turn is stopped rather than continued by the session agent.

The text classification test does not simulate the source. To validate, send messages from authorized test numbers and examine the effective execution agent. Do not release to the public without also testing a sender without a rule. Before deactivating the router or removing all rules, review the channel publications: normal behavior returns.

Living System Checklist:
1. Input: `loadActiveRouter` and the last message received from the conversation (`messages.external_id` recorded by WAHA ingestion), tenant-aware.
2. Output: `resolveTurnAgent` chooses the configuration published by ID and company.
3. Audit: Existing PATCH `ai.router_updated`; actual decision at `ai_router_decisions` by inbound-turn, intention `remetente_autorizado`.
4. Screen: editor Routers and agent executions. Failures maintain the worker engine.
5. Port: AI Agent → Routers, existing.
6. Anti-death: retry/failure of the shift job, without generic fallback on identity error.
7. Configuration: list in editor and public fallback.
8. Continuity: existing operational/handoff policy after selection; no tool permissions are extended.
9. Return: operator reviews the chosen agent and corrects the association in the editor for the next shifts.
10. Mapa: `docs/architecture/roteamento-remetente.architecture.json`.
