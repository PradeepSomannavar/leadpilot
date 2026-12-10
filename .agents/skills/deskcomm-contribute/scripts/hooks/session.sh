#!/usr/bin/env bash
# sessao.sh — the session-start reminder for CONTRIBUTORS.
#
# Registered as a SessionStart hook (Claude Code: .claude/settings.json; Codex:
# .codex/hooks.json, after approval in /hooks). Prints ONCE, only in a
# contributor's clone: completely silent for the maintainer, who has a separate
# workflow. The text enters the assistant's context, not the user's display. Always exits
# with 0: a failing hook would terminate the session of someone who only wanted to read.
set -uo pipefail

aqui="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
quem="$(bash "$aqui/../quem-sou.sh" --curto 2>/dev/null || echo contribuidor)"
[ "$quem" = "contribuidor" ] || exit 0

raiz="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
hooks="$(git -C "$raiz" config --get core.hooksPath 2>/dev/null || true)"
estado_hooks="hooks de git do contribuidor NÃO armados (bash .agents/skills/deskcomm-contribute/scripts/install-hooks.sh)"
case "$hooks" in *deskcomm-contribute*) estado_hooks="hooks de git do contribuidor armados" ;; esac

cat <<TXT
[DeskcommCRM] Este clone é de um contribuidor (não do mantenedor). Antes de codar ou commitar,
carregue a skill deskcomm-contribute: ela mede o que a triagem mede (branch atrasada, tripla de
migration, marca do fork no diff, fragmento de release) e evita retrabalho. $estado_hooks.
Guias para outras situações: deskcomm-install, deskcomm-new-customer, deskcomm-metrics, deskcomm-prompt.
TXT
exit 0
