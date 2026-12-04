# Native social networks

## Scope

`Conexões → Redes sociais` connects a Zernio profile to the organization. Accounts and
networks are read from the API; authorization uses the provider's hosted flow and returns
to the same tab. Instagram and Facebook receive DMs in your existing inbox.
Other networks may be authorized and verified, but are not displayed as
service channels. Publication, advertisements and comments are not part of this
delivery. Ad accounts are filtered from the list.

## Security and data

- `channel_integrations` stores the encrypted credential and profile per organization.
  Only `service_role` accesses the table; API requires administrator and MFA when registered.
- External calls use timeout, uncached response and refusal of redirects.
- Service sessions use `zernio_social`, without changing the transport WhatsApp.
- `contacts.social_identity` is network/account/participant; never turns into a phone or LID.
- Webhook requires signature before archiving or ingesting. Account and network need
  match the session. Message IDs include the account for deduplication.
- The API does not return the key; audit only records the operation, without credentials.
- Each session receives its own webhook. An uncertain attempt is reconciled
  by URL before creating another signature. Failure leaves the channel visible for retry.

## Input and output

`webhooks/channel/[token] → social/ingest → zernio/ingest → pos-entrada` reuses
messages, lead, opt-out, agent queue and pause for external service.
`socialAdapter → inbox/conversations/{id}/messages` requires the provider thread;
confirmation without `messageId` is failed, never a submission declared as completed.

Instagram/Facebook respect the existing 24-hour window. No templates
WhatsApp. Provider attachments receive Bearer only in the API domain and path;
CDNs never receive this key and media redirects are refused.

## Operation

New channels have AI paused (`pre_go_live`, empty list). The administrator
can release or pause on the screen, after linking an agent and evaluating whether another
automation already answers the bill. No external webhooks are disabled by the connection.
Previous history is not automatically imported or reprocessed.

### The two keys (spec 22, D1)

The profile key (`channel_integrations`) is to manage; each social channel keeps
a copy (`channel_sessions.zernio_token_encrypted`) to the back, with the env
as a fallback. Saving the credential on screen rewrites the copy on ALL channels
profile — including archived ones, which may return. When the key changes in
provider, reconfiguring with the right key resynchronizes everything; no session
old woman holds the band. Account removed and recreated on the provider gains `accountId`
new one: the old row appears in `orphaned_channels` in the GET and the screen offers
Delete. Changing profiles requires unlinking the old one, and unlinking requires zero
canais ativos.

## Live system

Entrada: authorized accounts and signed webhook. Output: Inbox, messages and engine
existing service. Port: tab in Connections. Registration: change audit,
webhook file, message ledger. Recovery: visible failure and retry
with reconciliation. Return: provider error prevents declaring shipping; messages
External pauses the AI, opt-out prevents new responses. Health passes through the existing guard.

## Fontes verificadas

- https://docs.zernio.com/accounts/list-accounts
- https://docs.zernio.com/connect/get-connect-url
- https://docs.zernio.com/webhooks/create-webhook-settings
- https://docs.zernio.com/messages/list-inbox-conversations

## Validation 2026-09-15

- Complete unitary suite: 858 files, 8,807 tests passed and one failure expected.
- Database: installation and updating of the baseline; 55 approved directed invariants
(including RLS and new table isolation), after full scan.
- QA with Postgres/Supabase and local HTTP: configure profile, activate account, verify
health, ingest signed message, repeat event, reject invalid signature and
ignore another account before archiving. Human response passed by real handler
and arrived at the test transport server with the correct thread.
- Real browser: Social networks tab, connection diagnostics, AI permissions and
conversation with input/output in Inbox. Numerical identifier remained without telephone.
- Publishing and actual delivery to the provider are separate checks from local QA.
