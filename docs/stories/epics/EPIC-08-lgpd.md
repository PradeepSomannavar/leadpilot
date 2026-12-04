---
epic_id: EPIC-08-lgpd
epic_name: LGPD Compliance
priority: P0
estimated_waves: 8
estimated_total_points: 26
depends_on: [EPIC-01, EPIC-05, EPIC-07]
exposes_contracts:
  - "api.POST /api/v1/lgpd/data-request"
  - "api.POST /api/v1/lgpd/redact"
  - "api.GET /api/v1/lgpd/requests"
  - "api.GET /api/v1/lgpd/requests/[id]/preview"
  - "api.POST /api/v1/webhooks/nuvemshop/customer-redact"
  - "api.POST /api/v1/webhooks/nuvemshop/customer-data-request"
  - "api.POST /api/v1/webhooks/nuvemshop/store-redact"
  - "worker.lgpd-export-worker"
  - "worker.lgpd-redact-worker"
  - "cron.lgpd-sla-watcher"
  - "event.lgpd.data_request_received"
  - "event.lgpd.redact_received"
  - "event.lgpd.export_generated"
  - "event.lgpd.redact_applied"
  - "route./app/lgpd/requests"
  - "route./app/lgpd/requests/[id]"
status: pending
created_at: 2026-04-28
owner: Rafael Melgaço
---

# EPIC-08 — LGPD Compliance

> **For the epic-executor**: read in full before any wave. Stories in order of dependency. Each story = 1 wave. `Deps:` is law. This epic closes the compliance cycle: 3 webhooks Nuvemshop LGPD → workers (export D+7, redact D+15) → management UI → audit dense + SLA watcher. Without this, the product is in ANPD violation as soon as it connects a Nuvemshop store with active customers.

## 1. Objetivo

Deliver complete and auditable pipeline LGPD: receive 3 webhooks Nuvemshop (`customer/redact`, `customer/data_request`, `store/redact`), process via reactive workers (export PAdES in D+7 useful, cascade anonymization in D+15 useful), expose UI `/app/lgpd/requests` for admin to monitor SLA, alarm D+5/D+10 via Sentry, and record audit dense with cascaded counts in `api_audit_log` append-only.

## 2. Resultado esperado (Definition of Done do Epic)

- [ ] 3 webhook receivers Nuvemshop (`customer/redact`, `customer/data_request`, `store/redact`) receive POST, validate HMAC, write to `lgpd_requests` with correct `due_at` (D+7 or D+15 useful), return 200 within 5s. The anonymization ones emit `lgpd.redact_received`; data **does not** issue — request awaits approval (S-08.07, doc 134).
- [ ] Worker `lgpd-export-worker` consumes `lgpd.data_request_received`, collects structured JSON according to Spec 01 §8.3, generates a PAdES-signed PDF, uploads it to `lgpd-exports/{request_id}.pdf`, emails a signed URL to the data subject, marks `status=completed`.
- [ ] Worker `lgpd-redact-worker` consumes `lgpd.redact_received`, executes transactional SQL cascade (Spec 01 §8.2), preserves orders by historical value, writes audit dense with `cascaded_to` counts, callback Nuvemshop confirmation.
- [ ] `store/redact` covers ALL tenant contacts with flag `emergency=true` (massive operation, accelerated SLA).
- [ ] Page `/app/lgpd/requests` lists requests with status/type/SLA filters + alarm banner in D+5 (data_request) and D+10 (redact).
- [ ] Page `/app/lgpd/requests/[id]` shows visual SLA timeline (D+0/D+5/D+7 or D+0/D+10/D+15), preview of data to be anonymized/exported, "Approve export" and "Approve redact" buttons.
- [ ] Cron `lgpd-sla-watcher` (1×/day) alerts via Sentry + email to the admin when data_request reaches D+5 or redact reaches D+10 without `status=completed`.
- [ ] L-01 to L-10 (rules catalog) enforced: anonymization preferred over delete, SLA D+7/D+15, irreversibility, audit append-only with 5 year retention, CPF never in logs.
- [ ] `api_audit_log` receives entries `lgpd.data_request_received`, `lgpd.export_generated`, `lgpd.export_delivered`, `lgpd.redact_received`, `lgpd.redact_executed`, `lgpd.redact_failed` with a complete payload.
- [ ] Regression suite covers: webhook idempotency, SLA computation (BR business days), cascade SQL transactional rollback, PDF signature verification, RLS isolation between tenants on `/app/lgpd/requests`.

## 3. Prerequisites

- EPIC-01 completo: auth, RLS, `useAuth`, layout `/app/`, `lgpd:execute` permission.
- EPIC-05 completo: `contacts.is_anonymized`, `cpf_encrypted`, RLS de contacts, timeline.
- EPIC-07 completo: `tenant_integrations` Nuvemshop, OAuth, `webhook_events_log`, callback adapter.
- Migrations aplicadas: `0011_lgpd_requests.sql` (Spec 01 §13).
- Env variables: `LGPD_SIGNING_KEY` (PAdES private key), `LGPD_DPO_EMAIL`, `LGPD_EXPORT_EXPIRES_HOURS=72`, `LGPD_STORAGE_BUCKET=lgpd-exports`, `RESEND_API_KEY` (delivery), `SENTRY_DSN`.
- Inngest / pg_boss queue running with namespace `lgpd.*`.
- Storage bucket `lgpd-exports` created with RLS: read via signed URL only, write only service_role.
- Dev server running on `localhost:3001`.
- Playwright MCP connected for QA.

## 4. Architecture Contracts

### 4.1 Contracts consumidos (de epics anteriores)

| Contract ID | Type | Origin | How to use |
|---|---|---|---|
| `auth.user-session` | session | EPIC-01 | `useAuth()` + middleware |
| `auth.permission lgpd:execute` | permission | EPIC-01 | Gate at `/app/lgpd/*` and Approve button |
| `db.contacts` | db_table | EPIC-05 | Cascade SQL update + `is_anonymized=true` (L-04) |
| `db.crm_leads`, `db.crm_lead_activities` | db_table | EPIC-04/05 | Cascade SQL metadata strip |
| `db.conversations`, `db.messages` | db_table | EPIC-03 | Cascade SQL body/media anonymization |
| `db.orders`, `db.nuvemshop_products` | db_table | EPIC-07 | Preserve orders (historical value); strip personal metadata |
| `db.tenant_integrations` | db_table | EPIC-07 | Resolve integration for callback Nuvemshop |
| `db.webhook_events_log` | db_table | EPIC-07 (Spec 06 §3.4) | Idempotency of the 3 webhooks LGPD |
| `db.api_audit_log` | db_table | EPIC-01 | Audit dense append-only (L-06, L-10) |
| `adapter.NuvemshopAdapter.redactCustomer` | function | EPIC-07 | Confirmation callback after cascade |
| `infra.queue` | queue | EPIC-00 | Inngest/pg_boss `lgpd.*` jobs |
| `infra.storage` | storage | EPIC-00 | Bucket `lgpd-exports` |
| `lib.audit` | function | EPIC-01 | `audit({ action, resourceType, resourceId, metadata })` |
| `ui.<DataTable>`, `<Banner>`, `<Timeline>` | react_component | EPIC-00/01 | Reuse in requests UI |

### 4.2 Exposed Contracts (consumable by future epics)

| Contract ID | Type | Wave exposing | Description for consumers |
|---|---|---|---|
| `api.POST /api/v1/webhooks/nuvemshop/customer-redact` | webhook | S-08.01 | Receiver LGPD; validates HMAC, returns 200 within 5s |
| `api.POST /api/v1/webhooks/nuvemshop/customer-data-request` | webhook | S-08.02 | Ditto, type=data_request |
| `api.POST /api/v1/webhooks/nuvemshop/store-redact` | webhook | S-08.03 | Ditto, emergency=true |
| `event.lgpd.data_request_received` | domain_event | S-08.01 | Payload `{ request_id, organization_id, contact_id?, customer_external_id, due_at }` |
| `event.lgpd.redact_received` | domain_event | S-08.01/03 | Payload `{ request_id, organization_id, scope: 'contact'\|'tenant', emergency }` |
| `event.lgpd.export_generated` | domain_event | S-08.04 | Payload `{ request_id, pdf_url, json_url, sha256, generated_at }` |
| `event.lgpd.redact_applied` | domain_event | S-08.05 | Payload `{ request_id, cascaded_to: { conversations, messages, activities, leads }, executed_at }` |
| `worker.lgpd-export-worker` | worker | S-08.04 | Consumes `lgpd.data_request_received`; output: PDF+JSON in Storage + email |
| `worker.lgpd-redact-worker` | worker | S-08.05 | Consumes `lgpd.redact_received`; output: cascade SQL + callback |
| `cron.lgpd-sla-watcher` | cron | S-08.08 | 1×/day 09:00 BRT; alarm D+5/D+10 |
| `api.GET /api/v1/lgpd/requests` | api_route | S-08.06 | Paginated list + filters |
| `api.GET /api/v1/lgpd/requests/[id]/preview` | api_route | S-08.07 | Preview JSON dry-run of affected data |
| `api.POST /api/v1/lgpd/requests/[id]/approve` | api_route | S-08.07 | Approve export/redact (idempotency-key) |
| `route./app/lgpd/requests` | route | S-08.06 | List with SLA banner |
| `route./app/lgpd/requests/[id]` | route | S-08.07 | Detail + timeline + preview |
| `hook.useLgpdRequests`, `useLgpdRequest` | react_hook | S-08.06/07 | TanStack Query bindings |

## 5. Stories (in order of dependence)

> Each story = one wave. Wave 1 = S-08.01.

---

### S-08.01 — Webhook receiver `customer/redact` + table `lgpd_requests`

**Points**: 4 | **Priority**: P0 | **Deps**: (none) | **FR refs**: Spec 06 §5.6, Spec 01 §8.1, BR L-01, L-03, L-06

#### Context
First story of the epic. Creates the canonical table `lgpd_requests` (already provided for in migration 0011 — confirm application) and the first receiver. Locked decision: SLA `due_at` is calculated in **Brazilian business days** (BMF&Bovespa calendar) — not calendar days. Lib: `date-fns-tz` + `date-fns-business-days` with list of national holidays. `webhook_events_log` (Spec 06 §3.4) already exists — reuse for idempotency with partial index `where event_type in ('customer/redact', 'customer/data_request', 'store/redact')`.

Receiver returns 200 within 5s **before** processing — pipeline is fully reactive via event. HMAC validated according to Spec 06 §5.0.

#### Files to create
- `app/api/v1/webhooks/nuvemshop/customer-redact/route.ts` — POST receiver
- `lib/lgpd/sla.ts` — `computeDueAt(receivedAt, slaDays, holidays)` (BR business days)
- `lib/lgpd/holidays-br.ts` — national holidays calculated per year (2000-2100; Easter at `lib/lgpd/pascoa.ts`)
- `lib/lgpd/repository.ts` — `createLgpdRequest()`, `findLgpdRequest()`, helpers
- `lib/lgpd/types.ts` — canonical types (`LgpdRequest`, `LgpdRequestType`, `LgpdRequestStatus`)
- `tests/unit/lgpd-sla.test.ts` — vitest for SLA computation

#### Files to modify
- `lib/events/registry.ts` — register `lgpd.data_request_received`, `lgpd.redact_received`
- `supabase/migrations/0011_lgpd_requests.sql` — commit schema (create if doesn't exist): `id uuid pk`, `organization_id`, `type text check`, `subject jsonb`, `customer_external_id text`, `delivery jsonb`, `status text`, `due_at timestamptz`, `received_at timestamptz`, `completed_at timestamptz`, `emergency boolean default false`, `webhook_event_id uuid fk`, `external_reference text`, `metadata jsonb`. RLS by `organization_id`.

#### Implementation steps
1. Confirm/apply migration 0011_lgpd_requests with schema above + index `(organization_id, status, due_at)`.
2. Implement `computeDueAt(now, 15, holidaysBR)` — skip Saturday/Sunday/holidays.
3. Receiver: validate HMAC (reuse middleware Spec 06 §5.0) → resolve `organization_id` via `tenant_integrations.store_id` → INSERT into `webhook_events_log` (idempotent) → resolve local contact via `customer_external_id` (could be `null` — L-03 still registers) → INSERT into `lgpd_requests` with `type='customer_redact'`, `due_at = now + 15d úteis`, `status='received'` → emit `lgpd.redact_received` → audit `lgpd.redact_received` → return 200.
4. If duplicate webhook (`webhook_events_log` collision), return 200 without reprocessing.
5. SLA unit tests: D+15 from 2026-04-29 (Wed) → 2026-05-21 (Thu, skipping Tiradentes 04/21? no, it's already passed; skipping the end of weeks).

#### Acceptance Criteria

```gherkin
Given Nuvemshop envia POST customer/redact com HMAC válido pra tenant T1
When receiver recebe payload com customer { id, email }
Then INSERT em lgpd_requests com type='customer_redact', due_at = now + 15d úteis BR, status='received'
And event lgpd.redact_received emitido com { request_id, organization_id, customer_external_id }
And audit_log contém lgpd.redact_received
And response 200 retorna em <5s
```

```gherkin
Given mesmo webhook reenviado 3× em 1min (Nuvemshop retry)
When receiver processa
Then só 1 row em lgpd_requests (idempotency via webhook_events_log)
And response 200 em todos os 3 calls
```

```gherkin
Given HMAC inválido
When receiver processa
Then response 401
And nenhum INSERT em lgpd_requests
And audit_log contém webhook.hmac_invalid
```

```gherkin
Given customer_external_id não tem contact local correspondente
When receiver processa
Then INSERT em lgpd_requests com subject={ customer_external_id, contact_id: null }
And audit_log contém lgpd.redact_no_local_footprint
And event lgpd.redact_received ainda é emitido (worker decide o que fazer)
```

```gherkin
Given hoje é sexta 2026-05-01 (feriado dia trabalho)
When computeDueAt(now, 15, holidaysBR)
Then due_at é 2026-05-25 (segunda) — pulando 02/05 sab, 03/05 dom, 01/05 feriado
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | POST with valid HMAC returns 200 | curl with correct signature |
| t2 | api | POST with invalid HMAC returns 401 | wrong curl signature |
| t3 | db | `lgpd_requests` row created with the correct due_at | SQL: `select due_at from lgpd_requests where id=$1` |
| t4 | db | Idempotency: 3× the same webhook → 1 row | webhook_events_log conflict |
| t5 | rls | Tenant T2 does not see requests from T1 | session T2 query → empty |
| t6 | unit | SLA skips BR holidays + weekends | vitest with 10 edge cases |
| t7 | event | event.lgpd.redact_received presente em event_log | SQL select |
| t8 | audit | Audit dense gravado | `select metadata from api_audit_log where action='lgpd.redact_received'` |

#### Architecture contracts emitted

```yaml
exposes:
  - type: db_table
    id: "lgpd_requests"
    schema: "id, organization_id, type, subject jsonb, customer_external_id, delivery jsonb, status, due_at, received_at, completed_at, emergency, webhook_event_id, external_reference, metadata jsonb"
    rls: "organization_id via fn_user_org_ids()"
  - type: webhook
    id: "POST /api/v1/webhooks/nuvemshop/customer-redact"
    auth: "HMAC SHA256 header x-linkedstore-hmac-sha256"
    response_p99: "<5s"
  - type: domain_event
    id: "lgpd.redact_received"
    payload: "{ request_id, organization_id, scope: 'contact', emergency: false, customer_external_id, contact_id?: string|null }"
  - type: lib
    id: "lib/lgpd/sla.ts:computeDueAt"
    signature: "(receivedAt: Date, slaDays: number, holidays: Date[]) => Date"
```

#### Decisions to record
- SLA is on **BR working days**, not calendar days. List of holidays in `lib/lgpd/holidays-br.ts` revised annually.
- Receiver returns 200 before processing — reactive pipeline via mandatory event.
- `subject.contact_id` can be null if there is no local footprint (L-03 still creates a request for audit).

#### Definition of Done
- [ ] All ACs pass
- [ ] Typecheck/lint zero erros
- [ ] Migration 0011 applied and RLS verified
- [ ] Vitest SLA: 10/10 cases ok
- [ ] Commit `feat(EPIC-08): customer-redact webhook receiver [wave 1]`

---

### S-08.02 — Webhook receiver `customer/data_request`

**Points**: 3 | **Priority**: P0 | **Deps**: S-08.01 | **FR refs**: Spec 06 §5.7, Spec 01 §8.1, BR L-02

#### Contexto
Same pattern as S-08.01, but with an SLA of D+7 business days. Reuses 100% of the infrastructure (sla.ts, repository, holidays). Decision (doc 134, option A, revises the original decision): the receiver **does not** trigger the export — it only creates the request at `received`. Admin approval (S-08.07) emits `lgpd.data_request_received`, and the worker `lgpd-export-worker` (S-08.04) only exports events bearing that approval marker.

#### Files to create
- `app/api/v1/webhooks/nuvemshop/customer-data-request/route.ts`

#### Files to modify
- `lib/lgpd/repository.ts` — add the `type='customer_data_request'` branch (slaDays=7)
- `lib/events/registry.ts` — `lgpd.data_request_received`

#### Implementation steps
1. Receiver basically clone of S-08.01: HMAC → idempotency → INSERT lgpd_requests (`type='customer_data_request'`, `due_at = now + 7d úteis`, `delivery` extracted from payload Nuvemshop) → audit. (No event: Export awaiting approval, S-08.07.)
2. Delivery: Nuvemshop manda `customer.email` — usar como default `delivery.address`, `delivery.method='email'`.

#### Acceptance Criteria

```gherkin
Given Nuvemshop envia customer/data_request com customer.email="cliente@x.com"
When receiver processa
Then lgpd_requests row criada com type='customer_data_request', status='received', due_at = now + 7d úteis, delivery={method:'email', address:'cliente@x.com'}
And NENHUM event lgpd.data_request_received emitido (nada é montado nem enviado antes da aprovação)
And response 200 em <5s
```

```gherkin
Given hoje é seg 2026-04-27
When computeDueAt(now, 7, holidaysBR)
Then due_at é 2026-05-06 (qua) — pula 1° de Maio (feriado) + 02/05 sab + 03/05 dom
```

```gherkin
Given duplicado por retry Nuvemshop
When receiver processa
Then idempotent (1 row apenas)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | POST customer/data_request → 200 + row criada | curl + SQL check |
| t2 | db | due_at = now + 7d useful | SQL diff |
| t3 | event | NONE lgpd.data_request_received in event_log until approval | SQL |
| t4 | audit | Audit records the action | SQL |
| t5 | rls | Cross-tenant isolado | session swap |

#### Architecture contracts emitted

```yaml
exposes:
  - type: webhook
    id: "POST /api/v1/webhooks/nuvemshop/customer-data-request"
```

#### Decisions to record
- The receiver does not emit `lgpd.data_request_received`: the event is approval (S-08.07), and is only generated by the server (migration 0672).
- Delivery defaults to the customer's email in payload Nuvemshop. If absent, request enters `delivery=null` and operator resolves via UI.

#### Definition of Done
- [ ] ACs ok, typecheck/lint ok, regression S-08.01 mantida
- [ ] Commit `feat(EPIC-08): customer-data-request webhook [wave 2]`

---

### S-08.03 — Webhook receiver `store/redact` (massivo + emergency)

**Points**: 3 | **Priority**: P0 | **Deps**: S-08.01 | **FR refs**: Spec 06 §5.8, BR L-01, L-03

#### Contexto
`store/redact` is the nuclear webhook: Nuvemshop warns that the **entire** tenant has uninstalled the app — we have 30 days to delete everything. Create request with `emergency=true`, `scope='tenant'`, and worker S-08.05 will iterate over **all** tenant contacts. SLA continues D+15 useful but with priority flag for early alarm. Important: also updates `organizations.status='redacted'` at the end (Spec 01 §59 comment).

#### Files to create
- `app/api/v1/webhooks/nuvemshop/store-redact/route.ts`

#### Files to modify
- `lib/lgpd/types.ts` — add `scope: 'contact' | 'tenant'`
- `lib/lgpd/repository.ts` — branch `type='store_redact'`

#### Implementation steps
1. Receiver: HMAC → resolve org via `store_id` → INSERT lgpd_requests (`type='store_redact'`, `emergency=true`, `due_at=now+15d úteis`, `subject={scope:'tenant'}`).
2. Emit `lgpd.redact_received` with `scope='tenant', emergency=true`.
3. Audit `lgpd.store_redact_received` with `expected_contacts_count` (tenant contact count).

#### Acceptance Criteria

```gherkin
Given Nuvemshop envia store/redact pro tenant T1 com 1500 contacts ativos
When receiver processa
Then lgpd_requests row criada com type='store_redact', emergency=true, scope='tenant'
And event lgpd.redact_received com payload { scope:'tenant', emergency:true }
And audit lgpd.store_redact_received com metadata { expected_contacts_count: 1500 }
```

```gherkin
Given retry Nuvemshop
When duplicado
Then idempotent (1 row apenas)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | api | Receiver 200 + row criada | curl |
| t2 | db | emergency=true, scope='tenant' | SQL |
| t3 | audit | expected_contacts_count populado | SQL count |
| t4 | event | event emitted with emergency flag | event_log |

#### Architecture contracts emitted

```yaml
exposes:
  - type: webhook
    id: "POST /api/v1/webhooks/nuvemshop/store-redact"
  - type: domain_event
    id: "lgpd.redact_received (scope=tenant)"
    payload: "{ request_id, organization_id, scope: 'tenant', emergency: true }"
```

#### Decisions to record
- `store/redact` forces `organizations.status='redacted'` only AFTER worker S-08.05 confirms cascade — not in the receiver.

#### Definition of Done
- [ ] ACs ok, typecheck/lint, regression S-08.01/02
- [ ] Commit `feat(EPIC-08): store-redact webhook [wave 3]`

---

### S-08.04 — Worker `lgpd-export-worker` (PDF PAdES + email)

**Points**: 5 | **Priority**: P0 | **Deps**: S-08.02 | **FR refs**: Spec 01 §8.1, §8.3, Spec 06 §7.2, BR L-02, L-06, L-07, L-08

#### Contexto
Export heart: given a `lgpd.data_request_received`, collects **all** contact data in all tenant-aware tables (contacts, leads, activities, conversations, messages, orders, consents, audit_log_extract), generates JSON structured according to Spec 01 §8.3, generates PDF via `@react-pdf/renderer`, **signs PAdES** (PDF Advanced Electronic Signature) with `LGPD_SIGNING_KEY`, uploads to Storage `lgpd-exports/{request_id}.pdf` + `data.json`, generates signed URL with 72h expiration, sends email to holder via Resend.

Locked decision: PAdES via lib `node-signpdf` + `@signpdf/signer-p12` (P12 cert). Hash SHA256 of the final PDF inserted in the footer of the PDF itself (verifiable). CPF and sensitive data appear in the PDF (that's the point of export!) — but **never** in logs (L-08).

#### Files to create
- `workers/lgpd-export-worker.ts` — Inngest function
- `lib/lgpd/export-collector.ts` — aggregates contact data (8 tables)
- `lib/lgpd/pdf-renderer.tsx` — `@react-pdf/renderer` template
- `lib/lgpd/pades-signer.ts` — wrapper `signPdfPades(buffer, p12Path, passphrase)`
- `lib/lgpd/email-delivery.ts` — Resend wrapper with a PT-BR template
- `tests/integration/lgpd-export.test.ts` — happy path completo

#### Files to modify
- `lib/events/registry.ts` — `lgpd.export_generated`, `lgpd.export_delivered`

#### Implementation steps
1. Worker subscribe em `lgpd.data_request_received`.
2. `collectExportData(request_id)` → resolves contact, makes 8 SELECTs (filter by org_id+contact_id), returns canonical shape Spec 01 §8.3.
3. `JSON.stringify(data, null, 2)` → upload `lgpd-exports/{request_id}/data.json`.
4. `renderLgpdPdf(data)` → buffer → `signPdfPades(buffer)` → upload `lgpd-exports/{request_id}/report.pdf`.
5. Gera signed URLs (expira em 72h via `LGPD_EXPORT_EXPIRES_HOURS`).
6. Resend email to `req.delivery.address` with PT-BR template (subject: "Your request LGPD #{short_id}").
7. UPDATE lgpd_requests SET status='completed', completed_at=now(), metadata=metadata || {pdf_url, json_url, sha256}.
8. Emit `lgpd.export_generated` + `lgpd.export_delivered`.
9. Audit dense in both.
10. Error handling: 3 retries with backoff exp; after 3, mark status='failed' and Sentry alarm; **never** logs CPF/email/phone into Sentry (sanitize).

#### Acceptance Criteria

```gherkin
Given lgpd_requests row com type='customer_data_request', status='received'
When worker consome lgpd.data_request_received
Then JSON estruturado com 8 categorias (contact, consents, conversations, messages, leads, orders, activities, audit_log_extract) é gerado
And PDF assinado PAdES é uploaded em lgpd-exports/{id}/report.pdf
And signed URL expira em 72h
And email enviado pra delivery.address com link
And status='completed', completed_at preenchido
And event lgpd.export_delivered emitido
And audit lgpd.export_generated + lgpd.export_delivered registrados
```

```gherkin
Given PDF gerado
When abro o PDF e verifico assinatura
Then assinatura PAdES é válida (verifyPdfSignature retorna true)
And SHA256 no rodapé bate com hash do arquivo
```

```gherkin
Given worker falha 3× (ex: Resend down)
When 3 retries esgotados
Then status='failed', metadata.error_reason populado
And Sentry capture com tags { request_id, organization_id }
And NENHUM email/cpf/phone aparece no Sentry payload (L-08)
```

```gherkin
Given contact tem 50k mensagens
When worker processa
Then PDF gerado em <60s (resumo + 100 mensagens mais recentes; JSON tem todas)
```

```gherkin
Given titular abre signed URL após 72h
When acessa
Then 403 expirado
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | integration | E2E happy path completo | seed contact + 5 conversations + run worker + verify storage + email |
| t2 | unit | PDF signature verifiable | `verifyPdfSignature(buffer)` |
| t3 | unit | JSON shape matches Spec 01 §8.3 | snapshot test |
| t4 | observability | Sentry payload without PII | mock Sentry, force fail, inspect calls |
| t5 | api | Signed URL expira em 72h | parse URL exp param |
| t6 | db | status='completed' + completed_at | SQL |
| t7 | event | lgpd.export_delivered | event_log |
| t8 | perf | PDF generation <60s for 50k messages | bench |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "lgpd-export-worker"
    consumes: "lgpd.data_request_received"
    output: "PDF PAdES + JSON em Storage; email; status=completed"
    p99_runtime: "<60s"
  - type: domain_event
    id: "lgpd.export_generated"
    payload: "{ request_id, pdf_url, json_url, sha256, generated_at }"
  - type: domain_event
    id: "lgpd.export_delivered"
    payload: "{ request_id, delivery_method, delivery_address_hash, delivered_at }"
  - type: lib
    id: "lib/lgpd/pades-signer.ts:signPdfPades"
```

#### Decisions to record
- PAdES via `node-signpdf` + P12 cert. Cert annual renewal responsibility Oops.
- Signed URL expires at `LGPD_EXPORT_EXPIRES_HOURS=72` — after that, the holder needs to request re-export.
- Sanitize Sentry payload: `delivery.address` will come as `sha256(email)` in logs (L-08).

#### Definition of Done
- [ ] ACs ok, integration test verde
- [ ] PDF opens + valid signature in Adobe Reader manually
- [ ] Sentry test confirma zero PII
- [ ] Commit `feat(EPIC-08): lgpd-export-worker [wave 4]`

---

### S-08.05 — Worker `lgpd-redact-worker` (cascade SQL + callback Nuvemshop)

**Points**: 5 | **Priority**: P0 | **Deps**: S-08.01, S-08.03 | **FR refs**: Spec 01 §8.2, Spec 06 §7.1, §7.3, BR L-01, L-04, L-06

#### Contexto
Worker that runs the transactional SQL cascade Spec 01 §8.2: anonymizes `contacts` (irreversible, L-04), strip metadata in `conversations`/`messages`/`activities`/`leads`, **preserves orders** by fiscal historical value (Spec 06 §7.1: "preserves orders, historical value"), queues media deletion in Storage, writes audit dense with `cascaded_to` counts, and finally call `NuvemshopAdapter.redactCustomer` to confirm receipt to Nuvemshop.

Critical branch: `scope='tenant'` (S-08.03) → iterates over all contacts in batches of 100, with checkpoint at `lgpd_requests.metadata.progress`. If you interrupt, resume where you left off.

Locked decision: cascade runs as `service_role` with flag `bypassed_rls=true` in audit (Spec 01 §1235). BEGIN/COMMIT transaction per contact — failure of 1 contact does not drop the entire batch in scope=tenant.

#### Files to create
- `workers/lgpd-redact-worker.ts` — Inngest function
- `lib/lgpd/redact-cascade.ts` — function `cascadeRedactContact(orgId, contactId, requestId, tx)` returning counts
- `lib/lgpd/storage-redaction-queue.ts` — enqueue media URLs for async deletion
- `tests/integration/lgpd-redact.test.ts` — cascade + idempotency

#### Files to modify
- `lib/events/registry.ts` — `lgpd.redact_applied`, `lgpd.redact_failed`
- `workers/storage-cleanup-worker.ts` (if already exists; otherwise create) — consumes queue
- `lib/nuvemshop/adapter.ts` — confirmar `redactCustomer` callback funciona

#### Implementation steps
1. Worker subscribe em `lgpd.redact_received`.
2. Branch by scope:
   - `scope='contact'`: 1 contact_id → cascade single transaction.
   - `scope='tenant'` (`emergency=true`): SELECT contacts WHERE org_id batch 100 → loop cascade per contact with a progress checkpoint.
3. `cascadeRedactContact()`:
   - BEGIN
   - UPDATE contacts SET full_name='Cliente Anonimizado #...', email=null, phone_number=null, cpf_encrypted=null, is_anonymized=true, anonymized_at=now(), consent='{}'::jsonb (L-04)
   - UPDATE conversations metadata strip (count)
   - UPDATE messages SET body_text='[mensagem anonimizada]' WHERE type='text', media_url=null, media_thumb=null (count)
   - UPDATE crm_lead_activities metadata strip (count)
   - UPDATE crm_leads SET title=anonymized title (preserve linkage; count)
   - **DOES NOT touch orders** (preserves historical value; only strip personal metadata)
   - INSERT api_audit_log action='lgpd.redact_executed' with cascaded_to counts + bypassed_rls=true
   - INSERT into storage_redaction_queue with media_urls for asynchronous worker deletion
   - COMMIT
4. After cascade: call `NuvemshopAdapter.redactCustomer(ctx, { customerExternalId })` for confirmation callback.
5. UPDATE lgpd_requests SET status='completed', completed_at=now(), metadata=metadata || { cascaded_to, callback_status }.
6. Emit `lgpd.redact_applied`.
7. Branch tenant: ao final do loop, UPDATE organizations SET status='redacted'.
8. Error: status='failed', emit `lgpd.redact_failed`, Sentry alarm (no PII).

#### Acceptance Criteria

```gherkin
Given lgpd_requests row scope='contact' com contact C1 que tem 3 conversations, 50 messages, 5 activities, 2 leads, 4 orders
When worker processa
Then contacts.is_anonymized=true, full_name='Cliente Anonimizado #...', cpf_encrypted=null
And conversations metadata sem contact_full_name/contact_phone (3 rows updated)
And messages com type='text' tem body_text='[mensagem anonimizada]', media_url=null (50 rows)
And crm_lead_activities metadata strip (5 rows)
And crm_leads metadata strip (2 rows)
And orders permanecem com order_total, items, status (preserva valor histórico) — apenas metadata pessoal stripped (4 rows)
And api_audit_log tem entry lgpd.redact_executed com cascaded_to={conversations:3, messages:50, activities:5, leads:2, orders:4}
And NuvemshopAdapter.redactCustomer chamado
And lgpd_requests.status='completed'
And event lgpd.redact_applied emitido
```

```gherkin
Given contact já anonimizado (is_anonymized=true)
When worker tenta cascade novamente
Then idempotent: detecta e marca request status='completed' sem reaplicar
And audit lgpd.redact_skipped_already_anonymized
```

```gherkin
Given scope='tenant' com 1500 contacts
When worker processa em batches 100
Then progress checkpoint em metadata.progress {processed: N, total: 1500} updated a cada batch
And ao final organizations.status='redacted'
And event lgpd.redact_applied uma vez (resumo)
And se interrompido em batch 7, resume processa do contact 700+
```

```gherkin
Given worker falha em 1 contact dentro de batch tenant
When transação rollback nesse contact
Then outros 99 contacts do batch são commitados
And contact falho fica em metadata.failed_contacts[]
And status='partial_failure' se >0 falhas após retries
```

```gherkin
Given titular tenta UPDATE em contact anonimizado
When API recebe
Then 403 lgpd_anonymization_irreversible (L-04, Spec 01 §1203)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | integration | Cascade completo scope=contact | seed + worker + assert all counts |
| t2 | integration | Cascade scope=tenant 1500 contacts | seed bulk + worker + verify all anonymized |
| t3 | db | Orders preserved (historical value) | SQL: order_total, items intact |
| t4 | db | Idempotency: contact already anonymized | run 2× → 1 audit entry |
| t5 | api | UPDATE em anonymized → 403 | API call |
| t6 | callback | NuvemshopAdapter.redactCustomer chamado | mock adapter, assert call |
| t7 | observability | Sentry without PII on the failure path | force fail, inspect |
| t8 | event | lgpd.redact_applied with cascaded_to | event_log SQL |
| t9 | resume | Interrupt + restart resume from checkpoint | kill worker mid-batch, restart |

#### Architecture contracts emitted

```yaml
exposes:
  - type: worker
    id: "lgpd-redact-worker"
    consumes: "lgpd.redact_received"
    output: "cascade SQL transactional + Nuvemshop callback + status=completed"
  - type: domain_event
    id: "lgpd.redact_applied"
    payload: "{ request_id, scope, cascaded_to: { contacts, conversations, messages, activities, leads, orders }, executed_at, callback_status }"
  - type: domain_event
    id: "lgpd.redact_failed"
    payload: "{ request_id, error_code, retry_count, partial: bool }"
  - type: lib
    id: "lib/lgpd/redact-cascade.ts:cascadeRedactContact"
```

#### Decisions to record
- Orders are **preserved** (fiscal historical value) — only personal metadata is stripped. Backed by Spec 06 §7.1.
- Cascade tenant is summable via `metadata.progress`. Failing 1 contact does not drop the batch.
- `organizations.status='redacted'` only at the end of scope=tenant.
- Storage media redaction is async via `storage_redaction_queue` (not blocking cascade).

#### Definition of Done
- [ ] ACs ok, integration tests verdes
- [ ] Tenant scope tested with 1500 seeded contacts
- [ ] Sentry without PII confirmed
- [ ] Commit `feat(EPIC-08): lgpd-redact-worker [wave 5]`

---

### S-08.06 — Page `/app/lgpd/requests` (lista + filtros + SLA banner)

**Points**: 3 | **Priority**: P0 | **Deps**: S-08.01..05 | **FR refs**: Spec 01 §8, BR L-02, L-03, L-06

#### Contexto
UI for admin/super-admin to track all tenant requests. Paginated list with filters (status, type, SLA bucket: ok/warning/critical), top banner when there is a request in D+5 (data_request) or D+10 (redact) without completion. Only roles with permission `lgpd:execute` (Spec 01 §807) access — admin + super-admin. Reuse `<DataTable>` (EPIC-00) and `<Banner>` (EPIC-01).

#### Files to create
- `app/(app)/lgpd/requests/page.tsx`
- `app/(app)/lgpd/requests/RequestsTable.tsx`
- `app/(app)/lgpd/requests/SlaBanner.tsx`
- `app/api/v1/lgpd/requests/route.ts` — GET list
- `hooks/useLgpdRequests.ts` — TanStack Query

#### Files to modify
- `app/(app)/layout.tsx` — add the "LGPD" sidebar item (permission-gated)

#### Implementation steps
1. API GET `/api/v1/lgpd/requests`: pagination, filters `?status&type&sla_bucket`, returns `{ data, meta: { total, page } }`. Automatic RLS per org.
2. `useLgpdRequests({ filters, page })` — TanStack Query.
3. Page render: Banner (red if any request is critical; yellow if warning) + DataTable columns: Short ID, Type, Subject (email/cpf partial), Received At, Due At, SLA bucket (badge), Status, Actions ("View").
4. SLA bucket compute client-side via `due_at - now`: <0=overdue (red), <2d=critical (red), <50%=warning (yellow), else ok (green).
5. Permission gate: 403 se `!hasPermission('lgpd:execute')`.

#### Acceptance Criteria

```gherkin
Given user admin acessa /app/lgpd/requests
When há 2 requests data_request em D+5 (warning) e 1 redact em D+11 (overdue)
Then banner mostra "1 request crítica + 2 em warning" em vermelho
And tabela lista 3 rows ordenadas por due_at asc
```

```gherkin
Given user agente (sem permission lgpd:execute)
When acessa /app/lgpd/requests
Then 403 com mensagem "Permissão necessária: lgpd:execute"
```

```gherkin
Given filtro ?status=completed
When aplicado
Then só requests completed aparecem
```

```gherkin
Given user T1 acessa
When query
Then só vê requests de T1 (RLS)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Banner appears with the correct color | seed + Playwright |
| t2 | ui | List table with columns and SLA badges | Playwright |
| t3 | api | GET /api/v1/lgpd/requests paginado | curl |
| t4 | rls | Cross-tenant isolado | session swap |
| t5 | permission | Agent receives 403 | role swap |
| t6 | filter | Filtros combinam | URL params |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/lgpd/requests"
  - type: api_route
    id: "GET /api/v1/lgpd/requests"
    query: "?status&type&sla_bucket&page&limit"
  - type: react_hook
    id: "useLgpdRequests"
```

#### Definition of Done
- [ ] ACs ok, Playwright suite verde
- [ ] Commit `feat(EPIC-08): /app/lgpd/requests page [wave 6]`

---

### S-08.07 — Page `/app/lgpd/requests/[id]` (timeline + preview + approve)

**Points**: 4 | **Priority**: P0 | **Deps**: S-08.06 | **FR refs**: Spec 01 §8, BR L-01, L-02, L-03

#### Contexto
Request details with visual SLA timeline (D+0/D+5/D+7 for data_request; D+0/D+10/D+15 for redact), preview of the data that will be exported/anonymized (dry-run via API), and "Approve export" / "Approve redact" buttons (idempotency-key required). Approve triggers worker S-08.04 or S-08.05 even if the request came from a webhook (operator can choose when — useful for manual requests via API or to delay until human validation).

Decision (doc 134, option A — replaces the original automatic trigger decision): every data request, including that from Nuvemshop, **awaits approval**. The data only comes out after the admin confirms it by seeing the name of the holder and the destination email; the "Approve export" button is the only export trigger, and the worker ignores the event without the approval mark (`manually_approved` + `approved_by`). The T+7 term continues to be charged by the SLA watcher. Manual approval is also audit gate L-06.

#### Files to create
- `app/(app)/lgpd/requests/[id]/page.tsx`
- `app/(app)/lgpd/requests/[id]/SlaTimeline.tsx`
- `app/(app)/lgpd/requests/[id]/PreviewPanel.tsx`
- `app/(app)/lgpd/requests/[id]/ApproveButton.tsx`
- `app/api/v1/lgpd/requests/[id]/route.ts` — GET detail
- `app/api/v1/lgpd/requests/[id]/preview/route.ts` — GET dry-run
- `app/api/v1/lgpd/requests/[id]/approve/route.ts` — POST with idempotency-key
- `hooks/useLgpdRequest.ts`, `useLgpdPreview.ts`, `useApproveLgpdRequest.ts`

#### Implementation steps
1. GET detail: returns the lgpd_requests row + related audit_log entries + storage URLs if completed.
2. GET preview (dry-run): same logic as export-collector (S-08.04) but only returns **counts** + sample (10 rows per category). Does not generate PDF, does not touch DB.
3. POST approve: validate permission `lgpd:execute` + idempotency-key + status='received' → emit the corresponding event → audit `lgpd.manually_approved` → return 202.
4. SlaTimeline component: 3 visual milestones colored by proximity (received_at → warning_at → due_at). Uses `date-fns` to calculate linear progress.
5. PreviewPanel: table with counts by category + expandable sample.
6. ApproveButton: 2 variants (export | redact) with a "Tem certeza?" confirmation dialog + textarea for `approved_reason` (audit metadata).

#### Acceptance Criteria

```gherkin
Given request data_request received_at=2026-04-21, due_at=2026-04-30
When user abre detalhe em 2026-04-26
Then timeline mostra 3 marcos: D+0 (verde, completo), D+5 warning (amarelo, atual), D+7 due (cinza, futuro)
And progresso linear ~70%
```

```gherkin
Given request scope='contact' contact C1
When user clica preview
Then API retorna counts {contacts:1, conversations:5, messages:200, leads:2, orders:3, activities:10}
And sample com 10 rows por categoria (sem CPF; com email parcial)
And dry-run NÃO toca DB
```

```gherkin
Given user admin com permission lgpd:execute
When clica "Aprovar export" + confirma + idempotency-key X
Then 202, audit lgpd.manually_approved gravado, event lgpd.data_request_received emitido
And request.status muda pra 'processing' no realtime
```

```gherkin
Given user clica "Aprovar" 2× (double-click)
When mesma idempotency-key
Then só 1 event emitido, 2° request retorna 200 com mesmo result
```

```gherkin
Given agente sem permission acessa
When tenta approve
Then 403
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | ui | Timeline renders with 3 milestones + correct progress | Playwright snapshot |
| t2 | api | Preview returns counts + sample without CPF | curl + assert |
| t3 | api | Approval deduplication with idempotency-key | 2× curl with the same key |
| t4 | permission | Agent 403 in approve | role swap |
| t5 | event | Approval emits the correct event | event_log |
| t6 | audit | manually_approved recorded with approved_reason | SQL |
| t7 | ui | ApproveButton only appears if status='received' | Playwright |

#### Architecture contracts emitted

```yaml
exposes:
  - type: route
    id: "/app/lgpd/requests/[id]"
  - type: api_route
    id: "GET /api/v1/lgpd/requests/[id]"
  - type: api_route
    id: "GET /api/v1/lgpd/requests/[id]/preview"
    response: "{ counts: { contacts, conversations, messages, leads, orders, activities }, sample }"
  - type: api_route
    id: "POST /api/v1/lgpd/requests/[id]/approve"
    headers: "idempotency-key required"
    response: "202 + { request_id, status: 'processing' }"
  - type: react_hook
    id: "useLgpdRequest, useLgpdPreview, useApproveLgpdRequest"
```

#### Decisions to record
- Approve manual emits the event as if it were a webhook — worker is unified, does not need a branch.
- Preview NEVER shows CPF in response (L-08); partial email/phone (`a***@b.com`).

#### Definition of Done
- [ ] ACs ok, Playwright suite verde
- [ ] Preview does not leak CPF — confirmed in test
- [ ] Commit `feat(EPIC-08): /app/lgpd/requests/[id] detail [wave 7]`

---

### S-08.08 — Cron `lgpd-sla-watcher` (alarme D+5/D+10)

**Points**: 2 | **Priority**: P0 | **Deps**: S-08.01..05 | **FR refs**: BR L-02, L-03, Spec 01 §1718

#### Contexto
Daily Cron (09:00 EDT) that scans active `lgpd_requests` and:
- data_request with `now >= received_at + 5d úteis` AND `status != 'completed'` → alarm.
- redact with `now >= received_at + 10d úteis` AND `status != 'completed'` → alarm.

Alarms go to Sentry with tags `{ request_id, organization_id, sla_bucket }` + email to admin (DPO tenant email + global `LGPD_DPO_EMAIL`). Idempotency: use `lgpd_requests.metadata.last_alarm_at` to not resend within 24 hours.

#### Files to create
- `workers/cron/lgpd-sla-watcher.ts` — Inngest cron
- `lib/lgpd/sla-alarm.ts` — `triggerAlarm(request, threshold)` (Sentry + email)
- `tests/integration/lgpd-sla-watcher.test.ts`

#### Files to modify
- `vercel.json` ou `inngest.config.ts` — schedule `0 12 * * *` (UTC = 09:00 BRT)

#### Implementation steps
1. Cron 1×/day 09:00 BRT.
2. SELECT lgpd_requests WHERE status NOT IN ('completed','failed') AND ((type='customer_data_request' AND received_at + 5 business days <= now) OR (type IN ('customer_redact','store_redact') AND received_at + 10 business days <= now)).
3. For each one: if `metadata.last_alarm_at` < 24h ago, skip; otherwise, triggerAlarm + UPDATE metadata.last_alarm_at=now.
4. triggerAlarm: Sentry capture with `level='warning'` + tags + sanitized payload (no PII) + Resend email to the DPO.
5. Audit `lgpd.sla_alarm_triggered` per request.

#### Acceptance Criteria

```gherkin
Given lgpd_requests row data_request received_at=hoje-6d_uteis, status='received'
When cron roda
Then Sentry recebe warning com tags { request_id, organization_id, type:'customer_data_request', sla_bucket:'overdue_warning' }
And email enviado pro DPO email do tenant
And metadata.last_alarm_at preenchido
And audit lgpd.sla_alarm_triggered registrado
```

```gherkin
Given mesma request alarmada há 3h
When cron roda novamente
Then skip (dedup 24h)
```

```gherkin
Given request status='completed'
When cron roda
Then ignorado (não alarma)
```

```gherkin
Given redact received_at=hoje-11d_uteis, status='processing'
When cron roda
Then alarme dispara (D+10 atingido)
```

#### QA test cases

| ID | Type | Description | How to test |
|---|---|---|---|
| t1 | integration | Cron alarma D+5 data_request | seed + run cron + assert Sentry mock |
| t2 | integration | Cron alarma D+10 redact | idem |
| t3 | dedup | Skip se last_alarm_at <24h | seed + run 2× |
| t4 | observability | Sentry payload without PII | inspect mock |
| t5 | email | Resend recebe email pro DPO | mock + assert |
| t6 | audit | sla_alarm_triggered gravado | SQL |

#### Architecture contracts emitted

```yaml
exposes:
  - type: cron
    id: "lgpd-sla-watcher"
    schedule: "0 12 * * * UTC (= 09:00 BRT)"
    consumes: "lgpd_requests table"
    output: "Sentry warning + email DPO + audit + metadata.last_alarm_at"
  - type: lib
    id: "lib/lgpd/sla-alarm.ts:triggerAlarm"
```

#### Decisions to record
- Dedup 24h via `metadata.last_alarm_at`. After 24 hours it re-alarms (daily scale).
- DPO email vem de `organizations.dpo_email` (fallback `LGPD_DPO_EMAIL` global).

#### Definition of Done
- [ ] ACs ok, integration test verde
- [ ] Cron registered with Inngest and visible in /admin/inngest
- [ ] Commit `feat(EPIC-08): lgpd-sla-watcher cron [wave 8]`

---

## 6. Regression Suite Cumulative (expected at the end)

| Category | # of tests | Origin |
|---|---|---|
| Webhook receivers (HMAC, idempotency, SLA) | 12 | S-08.01/02/03 |
| Workers (export, redact, cascade SQL) | 14 | S-08.04/05 |
| UI rendering (list, detail, timeline, banner) | 8 | S-08.06/07 |
| API contracts (GET requests, preview, approve) | 7 | S-08.06/07 |
| RLS isolation cross-tenant | 4 | S-08.01/06/07 |
| Permission gate (lgpd:execute) | 3 | S-08.06/07 |
| Audit dense (all 6 actions) | 6 | all waves |
| Cron SLA watcher | 6 | S-08.08 |
| Sentry sanitization (zero PII) | 3 | S-08.04/05/08 |
| L-04 irreversibility (UPDATE 403) | 1 | S-08.05 |
| **Total** | **64** | |

## 7. Epic-Specific Risks & Mitigations

| Risk | Severity | Mitigation |
|---|---|---|
| PAdES signing fails in prod (expired certificate) | High | Cron `cert-expiry-check` 7d before; Sentry alarm; documented renewal runbook |
| Cascade SQL in scope=tenant crashes DB with 100k contacts | Average | Batch 100 + summable checkpoint; rate limit 1 batch/30s; staging test with 100k seeds |
| Email LGPD goes to spam | Average | Resend dedicated IP + DKIM/SPF; neutral subject; fallback signed URL in audit for re-fetch |
| PII leaks into Sentry/logs | Review | sanitize wrapper required; lint rule `no-pii-in-log`; review Sentry breadcrumbs |
| Webhook Nuvemshop retry after 5s Vercel timeout | Average | Receiver returns 200 BEFORE processing (already in design); idempotency via webhook_events_log |
| Operator approves wrong redact (human) | High | Confirm dialog + textarea reason + complete audit trail; redact is irreversible L-04 — there is no undo |
| Preserved orders leak personal data | Average | Strip personal metadata in orders; orders.contact_id remains (FK) but contact is anonymized |
| Wrong SLA computation due to holidays not updated | Average | List of holidays revised annually; unit test with 20+ edge cases |

## 8. New architectural decisions this epic introduces

- **ADR-LGPD-01**: SLA is in **BR working days**, not calendar days. Lib `lib/lgpd/sla.ts` is single source; annual holiday review.
- **ADR-LGPD-02**: PAdES via `node-signpdf` + P12 cert. Annual renewal responsibility Oops.
- **ADR-LGPD-03**: Webhook receiver LGPD returns 200 **before** processing — reactive pipeline via mandatory event.
- **ADR-LGPD-04**: Orders are **preserved** in redact (fiscal historical value) — only personal metadata stripped.
- **ADR-LGPD-05**: Cascade tenant is resumable via `lgpd_requests.metadata.progress`; `organizations.status='redacted'` only at the end.
- **ADR-LGPD-06**: Manual approval emits the same event as the webhook — unified worker.
- **ADR-LGPD-07**: Sanitize mandatory wrapper on all log/Sentry — CPF/email/phone hash SHA256 (L-08).
- **ADR-LGPD-08**: Signed export URL expires in 72h; After that, the holder requests re-export.
- **ADR-LGPD-09**: Cron SLA dedup 24h via `metadata.last_alarm_at`.

## 9. Anexos

- Specs refs: 01 §8 (LGPD endpoints + layout export), 06 §5.6/5.7/5.8 (3 webhooks), 06 §7 (workers cascade), 06 §3.4 (webhook_events_log)
- Business rules: L-01 (anonymization preferred), L-02 (D+7 data_request), L-03 (D+15 redact), L-04 (irreversible), L-05 (consent), L-06 (audit), L-07 (CPF encrypted), L-08 (logs without CPF), L-09 (token encrypted), L-10 (audit append-only 5y)
- Migration: `supabase/migrations/0011_lgpd_requests.sql`
- Reconciliation log: R-05 (Server Action `connectNuvemshop`)
- Screen flow refs: rotas `/app/lgpd/requests`, `/app/lgpd/requests/[id]`
- Audit canonical actions: `lgpd.data_request_received`, `lgpd.redact_received`, `lgpd.store_redact_received`, `lgpd.export_generated`, `lgpd.export_delivered`, `lgpd.redact_executed`, `lgpd.redact_failed`, `lgpd.redact_skipped_already_anonymized`, `lgpd.sla_alarm_triggered`, `lgpd.manually_approved`
