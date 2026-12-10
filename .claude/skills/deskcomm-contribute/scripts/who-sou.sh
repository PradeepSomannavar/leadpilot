#!/usr/bin/env bash
# quem-sou.sh — identifies whether this clone's user is the
# DeskcommCRM maintainer or a contributor, and WHY. The
# deskcomm-contribute skill (and hooks) use the output's first word; the rest is for humans.
#
# Signals, in order of cost (none touches the network without `gh` already logged in):
#   1. the git email is in the repo's .mailmap as the product owner;
#   2. `gh` is logged in as @melgarafael;
#   3. `origin` is the main repository or a fork (informational).
#
# Usage: bash quem-sou.sh → "mantenedor — ..." or "contribuidor — ..."
#      bash quem-sou.sh --curto    → the word only
# It always exits with 0: identity is information, not a verdict.
set -uo pipefail

raiz="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [ -z "$raiz" ]; then
  [ "${1:-}" = "--curto" ] && echo "contribuidor" || echo "contribuidor — fora de um clone git"
  exit 0
fi

email="$(git -C "$raiz" config user.email 2>/dev/null || true)"
origin="$(git -C "$raiz" remote get-url origin 2>/dev/null || true)"
motivo=""

# 1).mailmap: owner lines start with their name and list each email
#    proved between <>. Read from the file, not copied here — the source is one.
if [ -n "$email" ] && [ -f "$raiz/.mailmap" ]; then
  # Two steps and LITERAL search (-F): GitHub's noreply email has "+", which
  # in a regular expression means something else and made this email unmatched.
  if grep -i '^Rafael Melgaço ' "$raiz/.mailmap" 2>/dev/null | grep -qiF "<${email}>"; then
    motivo="o e-mail do git ($email) está no .mailmap como o dono do produto"
  fi
fi

# 2) gh logged in as the owner (only if gh exists; never asks for login).
if [ -z "$motivo" ] && command -v gh >/dev/null 2>&1; then
  login="$(gh api user --jq .login 2>/dev/null || true)"
  [ "$login" = "melgarafael" ] && motivo="o gh está logado como @melgarafael"
fi

case "$origin" in
  *github.com[:/]melgarafael/DeskcommCRM*) remoto="origin é o repositório principal" ;;
  "")                                       remoto="sem origin configurado" ;;
  *)                                        remoto="origin é um fork ($origin)" ;;
esac

if [ -n "$motivo" ]; then
  [ "${1:-}" = "--curto" ] && echo "mantenedor" || echo "mantenedor — $motivo; $remoto"
else
  [ "${1:-}" = "--curto" ] && echo "contribuidor" || echo "contribuidor — e-mail do git: ${email:-não configurado}; $remoto"
fi
exit 0
