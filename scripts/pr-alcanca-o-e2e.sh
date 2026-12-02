#!/usr/bin/env bash
# Reads paths (one per line) in the input and responds `sim` if ANY of them
# can change what e2e measures; `nao` only when ALL are in the list below. Empty
# input answers `sim`: not knowing what changed can never become "não precisa".
#
# Used by e2e.yml in pull_request. e2e is the biggest consumer of the Actions
# queue — 56% of runner minutes measured from 15 to 18/09/2026, three parts of
# ~23 min in every PR push — and a PR just for documentation, unit testing or
# someone else's workflow paid all three parties to measure the same product as before.
#
# The list is for those who DON'T reach it, and not for those who reach it, on
# purpose (same reason as scripts/pr-mexe-na-imagem.sh): making a mistake for "rodar"
# costs a place, making a mistake for "pular" allows screen regression with green `e2e`.
#
# Each entry, and why:
#   - docs/, tasks/, .changes/, evidence/ and the agent tool folders:
#     no product code or spec reads them.
#   - tests/unit/, tests/invariants/, tests/cercas/, tests/shell/ e `*.test.ts(x)`
#     in any folder: these are tests from OTHER suites (vitest, test:db,
#     test:shell). They do not change the behavior of the product. What they
#     break in compilation, `build-and-size` (required) fails. `tests/e2e/`,
#     `tests/setup/` and `tests/fixtures/` are NOT here — they are from e2e or could be.
#   - `.github/workflows/*.yml`, except e2e.yml itself: no other workflow
#     changes what it runs. `.github/actions/`
#     is NOT here — e2e uses `preparar-node`.
#   - `*.md` of the ROOT and `.github/*.md`: inert. Markdown in subdirectory is
#     outside the rule: there is code that reads `.md`
#     from the disk itself (lib/agent-engine/playbooks/*.md).
#   - infra/executor-proprio/: the machine that RUN the jobs, not the product.
set -euo pipefail

algum=nao
while IFS= read -r caminho || [ -n "$caminho" ]; do
  [ -z "$caminho" ] && continue
  algum=sim
  case "$caminho" in
    .github/workflows/e2e.yml) echo sim; exit 0 ;;
    docs/* | tasks/* | .changes/* | evidence/* | infra/executor-proprio/* \
      | .agents/* | .agent/* | .claude/* | .codex/* | .cursor/* | .opencode/* \
      | .specs/* | .lina/* | scratchpad/*) ;;
    tests/unit/* | tests/invariants/* | tests/cercas/* | tests/shell/*) ;;
    tests/e2e/* | tests/setup/* | tests/fixtures/*) echo sim; exit 0 ;;
    *.test.ts | *.test.tsx) ;;
    .github/workflows/*.yml | .github/workflows/*.yaml) ;;
    .github/*.md | .github/ISSUE_TEMPLATE/*) ;;
    # From here on down, only the ROOT file: any other path with `/` reaches it.
    */*) echo sim; exit 0 ;;
    *.md) ;;
    *) echo sim; exit 0 ;;
  esac
done

# No lines read: I don't know what changed, so it runs.
if [ "$algum" = nao ]; then echo sim; else echo nao; fi
