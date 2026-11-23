---
impacto: capacidade_nova
secao: adicionado
titulo: The AI agent sends registered company materials as documents in conversations
---

The AI agent can now send material registered by the company (a PDF catalog, price table, or data sheet) when the conversation calls for it. The file is sent as a document with the name the company assigned, through the same path as other media. It appears alongside the agent's other messages, respects the sending pace for the number, and is not delivered to contacts who opted out of customer service.

The agent only sends its own company's material from its assigned list. On its own initiative, it won't send the same material twice in the same conversation within 7 days. If the customer asks again, it can resend the material up to 3 times in 24 hours. The material is sent, not read: it does not become part of the agent's knowledge base.

MCP integrations can use the `crm_send_material` tool to send an active company material in a conversation through the same path. The screen for registering materials is not part of this release.

Credit: @webtecnica, who implemented material delivery (#4145).
