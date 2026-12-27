---
impacto: nada_mudou
secao: corrigido
titulo: On Instagram and Facebook, agents with voice notes enabled reply in text instead of leaving failed audio messages
---

When an agent with "Enviar nota de voz" enabled handled an Instagram or Facebook conversation, it generated a voice note that the provider rejected (HTTP 400) every time. Each retry left another failed audio message in the conversation and the customer received no reply. Meta does not accept the audio formats the agent produces in direct messages. On those channels the agent now replies in text on the first attempt, without incurring speech synthesis costs. The agent screen shows a note next to the voice toggle explaining that replies on the selected channel are sent as text. WhatsApp numbers are unaffected. The same rule applies to the Telegram bot, which does not send audio yet.
