---
impacto: capacidade_nova
secao: adicionado
titulo: Automatic agent handoffs can notify customers with a message from the router
---

When the router's classifier switches agents because the customer's message matches another agent's intent, that agent sends the next response. The customer can now receive a message announcing the handoff. Write the message on the router screen in the "Mensagem de passagem ao cliente" field. It is sent once, before the new agent responds, in the language you use for customer service.

This is **off** by default: when the field is empty, the handoff stays silent and the new agent introduces itself in its own words. When enabled, the new agent is instructed not to repeat the announcement so the customer does not see two notices for one handoff.

The notice goes through the same guardrails as all outbound messages (opt-out, messaging window, and limits for the number). If a guardrail blocks it, the conversation still switches agents and the new agent introduces itself as before.

An explicit handoff, where the agent chooses to pass on the conversation, does not use this message. The agent itself notifies the customer in its response, exactly as before.

Credit: @webtecnica.
