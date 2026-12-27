---
impacto: capacidade_nova
secao: adicionado
titulo: An agent version can have a fallback model from any configured provider
---

Previously, only the subscription provider had a fallback. With a custom provider, OpenRouter, or DeepSeek, a quota error, server outage, or timeout would interrupt the response and leave the customer without a reply. An agent version can now store a fallback provider and model, both unset by default. If the primary call fails for one of those three reasons, the fallback is tried ONCE. A request error, rejected credential, or model outside the company's allowlist does not trigger fallback. The fallback uses its own provider's endpoint. The Runs tab shows when a response came from the fallback. Without configuration, nothing changes. The screen for setting a fallback will come in a later release.

Contributed by @webtecnica (#4617).
