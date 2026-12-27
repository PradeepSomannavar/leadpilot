# Security Policy

## Supported versions

DeskcommCRM is distributed in rolling release from the `main` branch. Security fixes are only applied to the latest version — keep your installation up to date (`bash hostgator-setup-kit/update.sh` on self-host).

| Version | Supported |
| --- | --- |
| `main` (latest) | ✅ |
| Snapshots antigos | ❌ |

## Reporting a vulnerability

**Do not open public issue for vulnerabilities.**

Use [GitHub's private vulnerability report](https://github.com/melgarafael/DeskcommCRM/security/advisories/new) — the report only reaches the maintainers, and the history is auditable.

What to expect:

- **Confirmation of receipt** within 7 days.
- **Evaluation and response** within 30 days, with a correction plan when confirmed.
- **Credit** to the published advisory, if you want.

## Scope

Of particular interest are reports on:

- Leak between tenants (RLS or filter bypass `organization_id`)
- Authentication bypass/RBAC (roles `viewer`/`agent`/`manager`/`admin`, super-admin)
- Exposure of personal data (LGPD): WhatsApp contacts, conversations, media
- Injection via webhook payloads (WAHA, Nuvemshop) or API `/api/v1`
- Leak of secrets (API keys, bearer tokens, session cookies)

Self-host installations are the responsibility of the host; Server configuration issues (firewall, VPS TLS, etc.) are outside the scope of the project, but improvements to the installation kit are welcome as a normal issue.
