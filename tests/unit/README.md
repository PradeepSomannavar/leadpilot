# tests/unit/

Vitest. Pure unit tests (no network/DB).

## Foco

- `lib/api/wrappers.test.ts` — formato de response, status codes, X-Request-Id
- `lib/api/errors.test.ts` — non-duplicated/non-renamed codes
- `lib/env.test.ts` — Zod schema accepts valid combos, rejects invalid ones
- `lib/waha/throttle.test.ts` — rate limit anti-banimento
- `lib/waha/stop-detection.test.ts` — regex STOP/PARAR/SAIR/UNSUBSCRIBE
- `lib/waha/signature.test.ts` — HMAC SHA512 com `timingSafeEqual`
- `lib/api/pagination.test.ts` — encode/decode cursor + tampering rejected

## Comandos

```bash
npm run test:unit
npm run test:unit -- --watch
```
