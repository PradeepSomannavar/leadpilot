# scripts/

CLI utilities for local and production operations.

## List

- `seed-tenant.ts` — Creates a tenant manually (BPO mode). Placeholder; implementation in Spec 01.

## Conventions

- Everyone at TypeScript (run via `npx tsx scripts/<nome>.ts`)
- Always validate input with Zod
- Log via `console.error` (stderr) for operational messages; `console.log` (stdout) only for structured output consumable by pipe
- Destructive operations require flag `--confirm` or interactive prompt
- Every relevant mutation generates entry into `api_audit_log` with `actor=script:<nome>`
