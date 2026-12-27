# Runbook — activate packaging doctrine (one time)

> **COMPLETED on 2026-08-14. This runbook is historic** — saved because it describes the
> procedure and the pitfalls of each step, not because there is anything to do.
>
> | Step | Status | Proof |
> |---|---|---|
> | 1–2. Public packages | done | `docker pull` anonymous solves all three |
> | 3. `imagens-ok` required | done | `protection` → `verify, build-and-size, invariants, e2e, imagens-ok` |
> | 4. First complete release | done | v1.3.0; `1.3.0` and `stable` in the three packages |
> | 5. Test tag deleted | done | `docs-doutrina-packaging` → 404 in all three |
>
> Check the source before trusting this table — it was because you trusted a status note
> that the doctrine spent an entire day stating that `imagens-ok` did not block, then
> he already blocks it.

This document exists because the delivery of the [packaging doctrine](../doctrine/packaging.md)
there are three steps that **cannot be within the PR**: two depend on the administration of the
repository and one depends on whether the images exist. As long as they are not given, part of the
doctrine is advice, not gate — and the text says this wherever this is the case.

Do it in order. Each step has verification that proves it worked.

---

## Before you start: the probe

Paste it into the shell. `curl` raw in GHCR responds `401`, and an error body does not contain the version
wanted — which makes any naive check approve everything.

```bash
ghcr_status() {   # $1=imagem  $2=tag  → 200 existe | 404 não existe | 403 privado
  local t
  t=$(curl -s "https://ghcr.io/token?scope=repository:melgarafael/$1:pull&service=ghcr.io" \
      | sed -n 's/.*"token":"\([^"]*\)".*/\1/p')
  curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $t" \
    -H 'Accept: application/vnd.oci.image.index.v1+json' \
    "https://ghcr.io/v2/melgarafael/$1/manifests/$2"
}
```

Status at the time of writing this runbook (2026-08-13):

```console
$ ghcr_status deskcommcrm 1.2.1        → 200
$ ghcr_status deskcommcrm stable       → 404   (o canal ainda não existe)
$ ghcr_status deskcomm-worker latest   → 403   (o pacote ainda não existe)
```

---

## 1. PR Merge at `main`

The push to `main` triggers `publish-image.yml`, which **creates** the two new packages
(`deskcomm-worker`, `deskcomm-scheduler`) publicando `main` e `latest` neles.

**Verification:**

```bash
gh run list --workflow=publish-image.yml --limit 3    # o run da main ficou verde?
ghcr_status deskcomm-worker latest                    # esperado agora: 403 (existe, privado)
```

`403` this is **progress**, not error: it means the package came into existence. `404` means
that the run did not publish — investigate the run before following.

## 2. Make both new packages PUBLIC

**This is the step that causes the most problems when launching an image, and it is manual.** Every newly created package
GHCR is born private, and the public repository doesn't change that. As long as it is private, the
`docker compose pull` of **all VPS** is denied — and how `pull` of a service with `image:` fails
the entire operation, the update of a client dies after `git checkout` and the bank.

For each of `deskcomm-worker` and `deskcomm-scheduler`:

> github.com/users/melgarafael/packages/container/`<pacote>`/settings → Danger Zone →
> Change visibility → **Public**

While you're here, also call **Inherit access from repository**, so the package follows the
repository permission instead of a list of its own.

**Verification:**

```bash
for i in deskcommcrm deskcomm-worker deskcomm-scheduler; do
  echo "$i: $(ghcr_status $i latest)"
done
# esperado: 200 nos três
```

## 3. `imagens-ok` becomes mandatory status check

Only now, and the order matters: a required check that does not exist in the base of PRs already opened
blocks **all** of them until each one rebases. After the merge, `imagens-ok` exists in the
`main` and every new PR is born with it.

```bash
gh api -X PATCH repos/melgarafael/DeskcommCRM/branches/main/protection/required_status_checks \
  -f 'checks[][context]=verify' \
  -f 'checks[][context]=build-and-size' \
  -f 'checks[][context]=invariants' \
  -f 'checks[][context]=e2e' \
  -f 'checks[][context]=imagens-ok'
```

> Use **`imagens-ok`**, not `build-and-push`. The build job became a matrix of three images, and the
> check name became `build-and-push (deskcommcrm, …)` — requiring each person by name would
> a fourth image, one day, slipping out of the gate in silence. `imagens-ok` is the facade job that
> exists exactly to give a stable name.

**Verification:**

```bash
gh api repos/melgarafael/DeskcommCRM/branches/main/protection \
  --jq '.required_status_checks.contexts|join(", ")'
# esperado: verify, build-and-size, invariants, e2e, imagens-ok
```

Once this is done, **remove the "Activation Pending"** from invariant 2 in
[`../doctrine/packaging.md`](../doctrine/packaging.md) and the corresponding caveats in
`CLAUDE.md` and `CONTRIBUTING.md`. Leave the reservation standing after the pending issue has been
resolved transforms the doctrine into a document that underestimates itself — the mirrored defect
than she came to fix.

## 4. Primeira release completa

Only a tag `v*` publishes the version numbers and the channel `stable`. Until it exists, the default
Compose's `:stable` doesn't resolve, and the evaluation path (clone and run `up -d` without `.env`)
it doesn't go up. Follow the Doctrine Release Checklist.

**Verification:**

```bash
for i in deskcommcrm deskcomm-worker deskcomm-scheduler; do
  echo "$i X.Y.Z: $(ghcr_status $i X.Y.Z)  stable: $(ghcr_status $i stable)"
done
# esperado: 200 em todos

docker run --rm ghcr.io/melgarafael/deskcommcrm:X.Y.Z \
  node -e 'console.log(process.env.APP_VERSION)'
# esperado: X.Y.Z   (antes desta release, `undefined` — nenhuma imagem publicada a carrega)
```

## 5. Testing on a real VPS

Item 11 of the release checklist, and the only one that the CI does not exercise. In an installation **no
fresh**, from the previous version:

```bash
bash hostgator-setup-kit/update.sh
curl -s https://<DOMAIN>/api/v1/health | jq -r '.data.version'   # esperado: X.Y.Z
curl -s -o /dev/null -w '%{http_code}\n' https://<DOMAIN>/       # esperado: 200 (página inicial pública)
curl -s -o /dev/null -w '%{http_code}\n' https://<DOMAIN>/app    # esperado: 307 (para /login)
grep -E '^(APP|WORKER|SCHEDULER)_IMAGE=' .env                    # esperado: as três em X.Y.Z
docker compose -f docker-compose.prod.yml ps                     # esperado: tudo healthy
```

What this test proves and no IC test proves: that a VPS ** left state A and arrived at
state B**. CI proves that scripts do what they say — not that someone's machine has changed.
This is the U6 case of [`../testing/user-journey-map.md`](../testing/user-journey-map.md), declared
as not covered on purpose.

---

## While steps 1–4 do not happen

Nothing breaks, and this is by construction:

| Who | What happens |
|---|---|
| Park installed | remains the same — the new compose only reaches a VPS through the `git checkout` of a new `v*` tag |
| New installation | `install.sh` probes the registry, sees that the trio is not published, **warns** and builds worker/scheduler locally (slow, works) |
| Rating (`up -d` without `.env`) | the app doesn't go up until `stable` exists — step 4 resolves |
| Contributor PR | `imagens-ok` runs and reports; does not block until step 3 |
