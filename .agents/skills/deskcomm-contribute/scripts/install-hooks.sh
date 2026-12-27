#!/usr/bin/env bash
# armar-hooks.sh — installs the contributor's git hooks in this clone.
#
# Why these exist: the maintainer's hooks (`loop/hooks`) are LOCAL clone
# configuration (`core.hooksPath`); they are not distributed with the repository,
# and no fork runs them. They prevent the most common triage defect — a migration
# missing its triple, or reusing a number (renumbered 11 times since August 2026).
#
# What this installs (and only this):
#   pre-commit  → migration triple + unique NNNN/timestamp against origin/main
#                 and local branches; non-blocking identity warning for root@/missing email
#   pre-push    → rejects pushes to main/master; warns about an outdated branch
#
# Usage: bash .agents/skills/deskcomm-contribute/scripts/install-hooks.sh [--desarmar]
set -euo pipefail

raiz="$(git rev-parse --show-toplevel)"
cd "$raiz"
alvo=".agents/skills/deskcomm-contribute/scripts/hooks"
atual="$(git config --get core.hooksPath || true)"

if [ "${1:-}" = "--desarmar" ]; then
  if [ "$atual" = "$alvo" ]; then
    git config --unset core.hooksPath
    echo "ok: hooks do contribuidor desarmados (core.hooksPath removido)."
  else
    echo "nada a fazer: core.hooksPath=${atual:-<vazio>} não é o dos hooks do contribuidor."
  fi
  exit 0
fi

if [ -n "$atual" ] && [ "$atual" != "$alvo" ]; then
  echo "core.hooksPath já aponta para '$atual' — este clone tem hooks próprios (o mantenedor usa loop/hooks)." >&2
  echo "Não sobrescrevo. Se for mesmo trocar: git config core.hooksPath $alvo" >&2
  exit 2
fi

chmod +x "$alvo"/* 2>/dev/null || true
git config core.hooksPath "$alvo"
echo "ok: core.hooksPath=$alvo"
echo "  pre-commit: migration nova exige apêndice no baseline.sql + linha \`-- manifest: <descrição>\` no próprio .sql;"
echo "              NNNN e timestamp únicos contra origin/main e branches locais"
echo "  pre-push:   push na main/master é recusado; branch atrasada gera aviso"
echo "  identidade: commit como root@… ou sem e-mail gera aviso (o crédito some do seu perfil)"
echo "Desarmar: bash $alvo/../armar-hooks.sh --desarmar"
