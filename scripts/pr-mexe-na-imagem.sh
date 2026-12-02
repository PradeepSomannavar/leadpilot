#!/usr/bin/env bash
# Reads paths (one per line) in the input and responds `sim` if ANY of
# them can change or break one of the three images (app, worker,
# scheduler); `nao` only when ALL are in the list below. Empty input answers
# `sim`: not knowing what changed can never become "não precisa construir".
#
# Used by publish-image.yml on pull_request to avoid 3 Docker
# builds for documentation-only or test-only PRs. Deliberately list
# what DOES NOT affect the image rather than what does:
# `Dockerfile.worker` runs `COPY . .`, and the app's `next build`
# typechecks all `**/*.ts` in the context (tsconfig.json), so almost any
# source file can break an image. Erring toward building costs a build;
# erring the other way lets broken images pass with green `imagens-ok`.
#
# Each entry, and why:
#   - what `.dockerignore` excludes: it doesn't even enter the build context, so
#     no Dockerfile sees it. The list below repeats `.dockerignore`,
#     and tests/unit/pr-mexe-na-imagem.test.ts fails if the two diverge.
#   - `.github/**/*.{yml,yaml,md}`, except publish-image.yml itself: enters the
#     context (the worker loads it inertly), but no
#     build step reads YAML or markdown. `.ts` under
#     `.github/` is NOT here — `next build` would type it.
#   - `*.md` in the ROOT: inert for the same reason; no module imports markdown from
#     root (the CHANGELOG that the screen shows comes from the host agent, not the
#     image disk). Markdown in a subdirectory is left out of the rule: there is
#     code that reads `.md` from the disk itself (lib/agent-engine/playbooks/*.md).
set -euo pipefail

algum=nao
while IFS= read -r caminho || [ -n "$caminho" ]; do
  [ -z "$caminho" ] && continue
  algum=sim
  case "$caminho" in
    .github/workflows/publish-image.yml) echo sim; exit 0 ;;
    # ↓ .dockerignore mirror — the directories. .dockerignore pattern without
    # slash only matches the ROOT of the context, and `*` of `case` goes through
    # `/`: that's why every pattern here starts with the name of the root directory.
    evidence | .superpowers | backups) ;;
    node_modules/* | .next/* | .git/* | test-results/* | tests/* | .lina/* \
      | docs/* | tasks/* | scratchpad/* | .vercel/* | .claude/* | .agents/* \
      | .agent/* | .codex/* | .cursor/* | .opencode/* | .specs/* | .changes/* \
      | evidence/* | .superpowers/* | backups/*) ;;
    .github/*.yml | .github/*.yaml | .github/*.md) ;;
    # From here on down, only the ROOT file: any other path with `/` reaches it.
    */*) echo sim; exit 0 ;;
    # ↓ mirror of .dockerignore — the root files.
    .env | .env.* | playwright.config.ts | *.png | *.log | *.tsbuildinfo) ;;
    *.md) ;;
    *) echo sim; exit 0 ;;
  esac
done

# No lines read: don't know what changed, so build.
if [ "$algum" = nao ]; then echo sim; else echo nao; fi
