# Organization email account and domain diagnostics

Work by @webtecnica at #3443 and #3464, brought by #3560. Refs #3287 and #3441.

## Contract

In Settings › Brand, whoever manages the company connects their Resend account, with a verified From for sending. The line in Settings › Optional features takes you there. The connection uses `fromAddress`, the same ruler as the sending, and requires a key with permission to query domains (Full Access). The server resolves tenant, role, read-only support, and MFA; the browser does not choose the organization or the queried domain. The key is encrypted in its own table, without policies or browser privileges, and the screen only receives From and last4. Bank error on connection or disconnection does not return in raw text.

Only the ABSENCE of a line allows the automation to be sent during installation transport. Read, cipher or data failure interrupts the output with the reason `conta_de_email_indisponivel`, without changing the sender. System email (invitation, password, LGPD) remains on the installation router.

The diagnosis starts from the connected From and the official records of the same account, with personalized Return-Path and TXT/MX/CNAME, and separates missing record from inconclusive query. The verified status in Resend and the observed DNS appear separately. Neither promises delivery to your inbox.

## What was measured, and on which tree

**Merge with main `4d5305a8d` (07/11/2026), in vps-teste:**

- `pnpm test:db`: install and update the combined baseline, 609 files, 4,893 cases passing, 1 expected failure and 1 skipped. Includes `conta-resend-da-organizacao-e-server-side` and the record at `PROVA_PROPRIA` of `rls-completude-varredura`.
- `pnpm test:shell`: verde.
- Types: the CLI of Supabase 2.122.0, based on the combined baseline, generates for `organization_resend_accounts` exactly the block that is in `lib/database.types.ts`. The file was not regenerated in its entirety: the complete generation differs from main in 44 objects that are not from this PR (the main file is behind the baseline).
- `pnpm typecheck` the whole thing died in the 6 GB heap ceiling of the VPS (exit 134), like the main one. The directed typecheck, with `tsconfig.typecheck.json` restricted to touched files, passed without error (3,516 files reached). The integer remains with the `verify` of the CI.

**Real database, source `86e09872c` (10/27/2026).** PostgreSQL 17 limited to 1 GiB and 1 CPU, with `ON_ERROR_STOP=1` in both modes: install and update gave 15 cases passing each. As a control, `GRANT ALL` to `service_role` in the template failed exactly the 2 cases of ACL and TRUNCATE, with the other 13 passing. The bench fixture uses artificial bytes: it proves opaque format, ACL and RLS, not AES. Separate unit tests encrypt and decrypt with the actual implementation.

**CI, head `d531c6ebe` (27/10/2026).** The journey of the spec `conta-resend-da-organizacao.spec.ts` passed in 53.2 s in part 2, and the invariants themselves passed in Postgres 15 and 17. The check `invariants` failed only due to the lack of registration in `PROVA_PROPRIA`, authorized in doc 223 and applied later. This IC is not valid for later heads.

**Transport.** Real SDK 6.33 sent HTTP to a local receiver with synthetic keys and recipients: From, To, Reply-To, Authorization body and hash distinct per tenant. Main today declares `resend` ^6.35.0, so the head CI is the one exercising the canonical version.

## Limites

- There is no proof of paid delivery, postal box or real Resend account. It's on purpose: no shipping paid and no production key.
- The production figure is not measured by the bench fixture.
- An illegible account does not receive its own visual alert: the screen continues to show the account as configured, because the secure projection cannot decrypt it. The reason appears in the rule's Activity tab.
- The line under Optional features does not read account status. It shows "See on his screen", like the other keys that live on the subject's screen.
- Organization's own SMTP is not part of this delivery.

## How the journey runs on CI

The spec is in part 2, which is seeded. The stuntman `scripts/duble-saas-e2e.mjs` stands at door 3997 for the entire job and serves both the platform and organization SDK; only part 2 publishes `RESEND_BASE_URL`. Part 4 continues without a key, with the same services. Receipts only store the SHA256 of Authorization. PNG and receipt are only written after all the assertions and the cleanup.

It scrolls through: menu to Brand; From invalid without HTTP; four own refusals without recording; connection and recharging without the key; Missing DNS separated from verified; `send_email` real action with bench and receiver; unreadable cipher without fallback; two tenants from the same admin; disconnection that preserves the neighbor.
