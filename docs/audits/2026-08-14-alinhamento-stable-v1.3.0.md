# V1.3.0 channel alignment `stable` — evidence

**Date:** 2026-08-14 · **Operation:** re-point the `stable` tag to the `1.3.0` manifest,
in all three packages. **No rebuild** — the same OCI index, under a different tag.

## Why was it necessary

The workflow reacted to `push: tags` **and** to `release: published`. `gh release create` does the
two things, so the same commit was built twice (19:53 and 19:58 of 2026-08-13).
The second run moved `1.3.0` and `1.3` to the new build and **did not** move `stable`, which stayed in the
previous build. `revision` and `version` were identical across the six manifests; just `created`
differed. Trigger removed on PR #251, with guard in
`tests/unit/packaging-artefato-do-cliente.test.ts`.

## How it was done

The Docker daemon was stopped, so instead of `docker buildx imagetools create` the
operation was done by the registry API — which is what `imagetools` does underneath: `GET`
from the index of `1.3.0` and `PUT` of the **same body** under the tag `stable`, with the same
`Content-Type: application/vnd.oci.image.index.v1+json`. No blob was copied: the index
references the child manifests by digest, and they were already in the same repository.
The three `PUT` responded **HTTP 201**.

## Before and after

The "after" measurement was done with **anonymous pull token**, not with the credential that
wrote — a writing that is only confirmed by the session that made it is not confirmed.

| package | tag | before | after | |
|---|---|---|---|---|
| `deskcommcrm` | `1.3.0` | `fc10b029e326` | `fc10b029e326` | aligned ✓ |
| `deskcommcrm` | `1.3` | `fc10b029e326` | `fc10b029e326` | aligned ✓ |
| `deskcommcrm` | `stable` | `c4bc70b606c8` | `fc10b029e326` | alinhado ✓ *(alterado)* |
| `deskcommcrm` | `latest` | `2f90346bf86d` | `2f90346bf86d` | **control** — couldn’t change ✓ |
| `deskcommcrm` | `main` | `2f90346bf86d` | `2f90346bf86d` | **control** — couldn’t change ✓ |
| `deskcomm-worker` | `1.3.0` | `81e5af567cc8` | `81e5af567cc8` | aligned ✓ |
| `deskcomm-worker` | `1.3` | `81e5af567cc8` | `81e5af567cc8` | aligned ✓ |
| `deskcomm-worker` | `stable` | `3fe292cad2bd` | `81e5af567cc8` | alinhado ✓ *(alterado)* |
| `deskcomm-worker` | `latest` | `6f7c03a5b96c` | `6f7c03a5b96c` | **control** — couldn’t change ✓ |
| `deskcomm-worker` | `main` | `6f7c03a5b96c` | `6f7c03a5b96c` | **control** — couldn’t change ✓ |
| `deskcomm-scheduler` | `1.3.0` | `4396263ba807` | `4396263ba807` | alinhado ✓ |
| `deskcomm-scheduler` | `1.3` | `4396263ba807` | `4396263ba807` | alinhado ✓ |
| `deskcomm-scheduler` | `stable` | `a0d5c3ad2296` | `4396263ba807` | alinhado ✓ *(alterado)* |
| `deskcomm-scheduler` | `latest` | `c6be866e2b26` | `c6be866e2b26` | **control** — couldn’t change ✓ |
| `deskcomm-scheduler` | `main` | `c6be866e2b26` | `c6be866e2b26` | **control** — couldn’t change ✓ |

## Check it out for yourself

```bash
for p in deskcommcrm deskcomm-worker deskcomm-scheduler; do
  for t in 1.3.0 1.3 stable; do
    echo -n "$p:$t "
    docker buildx imagetools inspect ghcr.io/melgarafael/$p:$t | awk '/^Digest:/{print $2}'
  done; done
```

The three in each package have to match. If they don't match, something republished after the
tag push — and this is invariant 3 of the doctrine broken at home.
