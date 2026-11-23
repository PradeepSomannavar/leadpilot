# Admin routes (platform super-admin)

> Placeholder. Routes live at `admin.deskcomm.com` (a dedicated subdomain).

Content to add per Spec 01 — Base Platform:

- `/admin/tenants` — cross-tenant listing and search
- `/admin/inbox` — unified inbox
- `/admin/audit` — `api_audit_log` viewer
- `/admin/health` — WAHA health per tenant and alerts
- `/admin/onboarding` — tenant creation wizard

Every route in this group requires:

1. `is_platform_admin = true` (validated server-side via `getUser()`)
2. TOTP MFA completed in the current session
3. Every action logged in `api_audit_log` with `acting_as_platform_admin = true`
