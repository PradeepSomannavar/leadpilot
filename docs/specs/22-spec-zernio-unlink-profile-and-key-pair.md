# Spec 22 — Unlink social profile and double key

Account switching at the provider (Zernio) measured in production (VPS 1.74.0, 10/06/2026,
proven by API and screen): they removed the account from the provider and recreated it — `accountId`
new. The old line of `channel_sessions` was orphaned (`FAILED` eternal, key
old) and the new line `WORKING`. The top banner read old, the card read
the new one. Relief applied to the hand: DELETE the old line.

## Owner's decisions (closed, do not reopen)

| # | Theme | Decision |
|---|---|---|
| D1 | Two keys | Keep the 2 keys and synchronize. DO NOT unify the reading; shipping/media/watch untouched. |
| D2 | Unlink | REQUIRES zero active social channels (archive/delete them first); never archives them automatically. |
| D3 | Button direction | "Disconnect account" (`remove_account: true`) deletes the account AT the provider; "Remove from service" (`false`) only archives the channel. Do not change the meaning. |

## Drawing of the 2 keys (CONFIRMED by code)

- Perfil (`channel_integrations.credential_encrypted`) = gerenciar: ler contas,
authorize, webhooks, health. Read by `readSocialIntegration`
  (`lib/channels/social/store.ts`).
- Copy per channel (`channel_sessions.zernio_token_encrypted`) = funds:
session-first with fallback to env (`lib/channels/zernio/credentials.ts`,
`resolveZernioCreds`; copy of submission at `store.ts` of `connectSocialInbox`).
- `configureSocialIntegration` ALWAYS rewrites `zernio_token_encrypted` of EVERYONE
the organization's social channels — **including archived ones**. Decision: the
archived can come back (resurrection by reconnection) and an old copy in it is the
divergence that holds the band. When copies diverge from the profile key,
the watchman marks FAILED forever; reconfiguring with the right key resynchronizes.
- Regression stuck at `lib/channels/social/sincronia.test.ts`: key changed in
provider → reconfigure → no old session holds track.

## Surface

### `GET /api/v1/channels/social` — visible orphan

Returns `orphaned_channels`: Unarchived social channels whose `account_id` does not
is more between the profile accounts (account removed and recreated on the provider, or
profile changed outside). Item in snake_case:

```json
{ "channel_id": "uuid", "account_id": "hex24", "display_name": "...", "status": "FAILED" }
```

The screen shows the "Channels without profile account" section with **Delete**, which calls the
action `disconnect` (`remove_account: false`): deletes the subscription on the provider via
id or URL, as in #2412, archives and closes the notices. DO NOT use the
`DELETE /api/v1/channel-sessions/[id]`: it does not delete the signature, which is why
key and not by account — it would be alive delivering to a URL that turns 404. If the
provider has already deleted the subscription with the account, his 404 counts as
success. Without this the track is eternal and the line is unreachable.
When there is no integration configured, the list is empty (nothing to compare).

### `POST /api/v1/channels/social` — action `unlink`

```json
{ "action": "unlink" }
```

- Deletes the `channel_integrations` line from the organization. Never archive channel
  sozinho: if there is an active social channel (not archived), refuse with 409 and the
message names the output — "There are active social channels. Archive or delete the
channels before unlinking the profile." (EXACT text INFERRED; contract is
  o 409 + o verbo arquivar/excluir).
- Close health warnings from the organization's social sessions (best-effort, via
`resolverSaudeDaConexaoRemovida`, same contract as `channel-sessions/[id]`).
- RBAC `admin` + `requireSupportWrite` + MFA in debt, like sister stocks
  (`configure`, `inbox`, `disconnect`). `audit()` with
`action: "channel.social_desvinculado"`, no credential in metadata.
- Without migration: `channel_integrations` already has `organization_id` as PK
(migration 0368); delete filters by session org. RLS remains exclusive to
  `service_role` (invariante `tests/invariants/social-native.test.ts`).

### "Partner provider" tab — error guiding

`validatePartnerCredentials` (`lib/channels/connect.ts`) lista `GET /v1/accounts`
WITHOUT `profileId` (the social path uses `?profileId=` and works). Measured against the
provider with valid key: without profile the list comes `{"accounts":[]}`. Three exits,
only with what the answer proves — without guessing the form of the provider (in this order
in code: profile first, then empty list):

| Answer | Message |
|---|---|
| the id pasted is a profile (check `GET /v1/profiles`, best-effort) | "This id is from a PROFILE. Here is the ACCOUNT id." |
| empty list | "The key does not list any accounts. Check the profile and account in the provider dashboard." |
| list with accounts, without the request | "Account outside the range of this key. Check if the account belongs to the profile of this key." |

## Out of scope (product limit, not bug)

Unify key reading; inbox from Google Business and networks without `inbox: true`.

## Live system

Entrada: linked profile, channels, operator key. Output: true range,
exchangeable profile, error that tells you what to fix. Port: Social networks tab + tab
Partner provider. Registration: `unlink`/`disconnect` audit, no secret.
Recovery: Deletable orphan, reconfiguration resynchronizes, `disconnect` keeps the
channel intact if the provider refuses. Return: 409 with output when there is an active channel.

## Fontes verificadas

- `lib/channels/social/store.ts` (`configureSocialIntegration`, `socialChannels`, `disconnectSocialAccount`)
- `lib/channels/connect.ts` (`validatePartnerCredentials`)
- `lib/channels/zernio/credentials.ts` (`resolveZernioCreds`)
- `app/api/v1/channels/social/route.ts`, `app/api/v1/channel-sessions/[id]/route.ts`
- https://docs.zernio.com/accounts/list-accounts
