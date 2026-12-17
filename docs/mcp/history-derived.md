# Derived text in history MCP

Destination: core, existing tool contract `crm_get_conversation_history`.

In addition to `mcp:read` and the tool's minimum role, the token must be explicitly assigned `messages:derived:read` in Settings → API Tokens. The scope allows the integration to read transcripts and text extracted from media, which may contain personal data. Previous tokens remain without this scope. Revocation and expiration continue in native in-call authentication; the update does not change existing tokens.

With this scope, each message receives `media_derived_status` and `media_derived_text`. Text is only returned for status `ready`. Media marked expired does not return derived content. Without scope, additional keys are not issued. Permission does not expand the conversation set, subscribe to new links, re-transcribe, or change retention. The `body` field may remain null for audio: the consumer must read the derived fields.

Entrada: authenticated token and existing history. Output: History DTO, consumed by MCP integrations. Observability and failure control: auditing and call-native errors; status `pending`/`failed` are not empty success nor do they attempt to generate new text. There is no new route/screen/table, daemon or retry loop. Native runtime without tokenScopes does not receive this opt-in implicitly.
