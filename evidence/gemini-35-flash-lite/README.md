# Gemini 3.5 Flash-Lite no seletor Google

On 10/06/2026, the Acquarela pilot installation displayed `Gemini 3.5 Flash-Lite` in the provider list Google of the IA › Agents › Model screen. The capture was made on an unsaved form; no agents have been altered or published.

![Provider selector Google with Gemini 3.5 Flash-Lite](seletor.png)

The list is provided by `GET /api/v1/ai/providers/google/models`, which reads `ai_models` and only offers active models with tools. The catalog was populated with the identifier `gemini-3.5-flash-lite`, confirmed by [Google documentation](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite) and an HTTP 200 metadata query with the organization credential, without showing the key.

The capture proves the selection. Eligibility for publication was checked by reading the `fn_publish_ai_agent_version` predicate and the credential/channel status; no publication was carried out.
