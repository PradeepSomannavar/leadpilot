---
impacto: capacidade_nova
secao: corrigido
titulo: The AI stops replying when a conversation loops back and forth, and the team is notified
---

At one installation, the contact was a bank's automated customer service system. The two bots talked to each other unattended, sending 216 replies to the same contact in an hour. No guardrail stopped them because each reply was valid on its own. Now, once a conversation has received 20 AI messages in 60 minutes, the next automatic reply is not sent. Each message bubble and photo counts. An alert also opens in the notification center, with a button that takes the team to the conversation so they can see whether they're speaking to a bot or a customer. While that alert is open, the same conversation cannot open another. The contact's timeline shows the reason in Portuguese. Follow-up messages and the agent's Testar feature do not count toward the limit. The optional `TETO_DE_RESPOSTAS_POR_CONVERSA` and `TETO_DE_RESPOSTAS_JANELA_MIN` variables let you adjust the limits. You do not need to edit `.env` to update.

Contributed by @webtecnica (#4611, #4590).
