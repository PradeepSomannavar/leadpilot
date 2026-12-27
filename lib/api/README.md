# lib/api/

Helpers and conventions shared throughout the `/api/v1/*` route.

- `wrappers.ts` — `ok(data, opts)` / `fail(code, message, status, opts)` / `noContent()` + tipos `ApiSuccess<T>` / `ApiError`
- `errors.ts` — `ApiErrorCodes` (canonical code constant)
- `idempotency.ts` — `comIdempotencia`: reservation before effect, replay (same key and body return the recorded response) and conflict (same key with different body, for the caller to respond 409). Persists at `idempotency_keys`, with 24h receipt and 60s reserve.

## Exemplo

```ts
import { ok, fail } from "@/lib/api/wrappers";
import { ApiErrorCodes } from "@/lib/api/errors";

export async function GET(req: Request) {
  const data = await fetchSomething();
  if (!data) return fail(ApiErrorCodes.not_found, "Lead não encontrado", 404);
  return ok(data, { meta: { cursor: nextCursor, has_more: true } });
}
```

## To be added (next specs)

- `auth.ts` — extracts the user / tenant from the request (cookie OR bearer); validates MFA; returns `AuthContext`
- `rate-limit.ts` — sliding window via Upstash; injeta headers `X-RateLimit-*`
- `pagination.ts` — base64 opaque cursor encode/decode + HMAC
- `audit.ts` — fire-and-forget write em `api_audit_log`
- `cors.ts` — allowlist por tenant
