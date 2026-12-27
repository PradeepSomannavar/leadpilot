# Runbook — AES key rotation (`AI_CRED_AES_KEY`)

Applies to `ai_provider_credentials.api_key_encrypted` (AES-256-GCM encryption).
Plaintext of the BYO key **never** leaves the encrypted DB after the creation POST;
what we rotate here is the **master key** that encrypts these BYO keys.

## When to rotate
- Suspected exposure of `AI_CRED_AES_KEY` (env var leak, log leak).
- Annual rotation policy (default).
- Engineer exit with access to `.env` of the installation.

## Prerequisites
- Access to the installation `.env` and the ability to recreate CRM containers.
- `psql` direct or Supabase Studio with service role.
- Short maintenance window (≤5 min) or online strategy (described below).

## Online strategy (zero-downtime)
The migration introduces `api_key_encrypted_v2`, `api_key_iv_v2`, `api_key_tag_v2` and
an `key_version smallint` field. The runtime tries v2 first; if null it falls to
v1. Backfill is done by a job that decrypts with the old key and encrypts with the new one.

> This structure is **not yet implemented** — when we need to rotate
> we open the migration. For now, the tool below covers the emergency case.

## Offline strategy (short maintenance — use in emergency)

1. Take the app offline during the window, stopping CRM containers. **No key
   code maintenance:** the page `app/503/page.tsx` exists and is public
   (`lib/auth/public-paths.ts`), but nothing in the repository puts the install in it.
2. Generate the new local key: `openssl rand -base64 32` → `NEW_AES_KEY`.
3. Keep the old one on hand like `OLD_AES_KEY`.
4. Run the rotation script (to be implemented in
   `scripts/rotate-ai-cred-aes-key.ts` — does not exist yet; see follow-up):
   ```bash
   AI_CRED_AES_KEY_OLD=$OLD_AES_KEY \
   AI_CRED_AES_KEY=$NEW_AES_KEY \
   pnpm tsx scripts/rotate-ai-cred-aes-key.ts
   ```
   O script:
   - SELECT id, provider, label, api_key_encrypted, api_key_iv, api_key_tag
   - Decipher with `OLD`
   - Cipher with `NEW`
   - UPDATE ai_provider_credentials SET ... WHERE id = $1
5. Update `AI_CRED_AES_KEY` in `.env` of the installation and recreate the containers — env var
is read at boot, so editing the file alone does not change any key. Who recreates
everything is `bash hostgator-setup-kit/update.sh`, which runs `up -d` without naming a service;
at hand, the command (and the trap of **two** `-f` on a host with its own reverse proxy)
is at [`deploy.md`](deploy.md).
6. Upload the CRM containers back up.
7. Delete `AI_CRED_AES_KEY_OLD` from anywhere persisted.

## Smoke test post-rotation
- `GET /api/v1/ai/credentials` returns the normal list (does not touch decrypt).
- `POST /api/v1/ai/credentials/<id>/revalidate` returns 200 and a recent `validated_at`.
- Agent runtime (S-13.08) can execute 1 complete run.

## Continuous Hardening

- Sentry `beforeSend` must strip sensitive fields: `api_key`, `Authorization`,
  `x-api-key`, `AI_CRED_AES_KEY`. Verifique o init do Sentry e adicione regex se
are missing (generic removal by path in request body is already in prod).
- Code review must reject any `console.log` that could receive `api_key` or
ciphertext. `loadCredential()` returns plaintext with short scope — no
  passe o objeto inteiro adiante.
- `last4` is the only discriminator exposed in the UI; never expose `api_key_iv`,
  `api_key_tag` ou `api_key_encrypted` via API.

## Emergency: revoke a BYO key
If a customer reports that their BYO key has been leaked (not the master key):
- `DELETE /api/v1/ai/credentials/:id` ou flip `is_active=false` via DBA.
- Client runs normal creation flow with new key.
- The agent version that uses the deleted credential stops running (FK ON DELETE
RESTRICT ensures consistency — DELETE endpoint blocks if published).
