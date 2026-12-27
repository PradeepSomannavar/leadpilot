# tests/e2e/

Playwright tests. Smoke + critical journeys.

## Suites to be created

- `auth.spec.ts` — login com MFA, refresh, logout
- `tenant-isolation.spec.ts` — **MANDATORY GATE**: creates 2 tenants and validates that A does not see data from B on any endpoint
- `lgpd.spec.ts` — data_request E2E (request → export delivered)
- `whatsapp-inbox.spec.ts` — receives simulated webhook, checks in inbox in <2s via Realtime
- `kanban.spec.ts` — drag-drop entre stages (fractional indexing)
- `super-admin.spec.ts` — tenant switch + audit log with `acting_as_platform_admin`

## Comandos

```bash
npx playwright install
npm run test:e2e
```
