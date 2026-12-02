#!/usr/bin/env bash
# guard-protected-paths.sh — hook PreToolUse do Claude Code (via .claude/settings.json,
# armado por loop/setup-claude-guard.mjs). Bloqueia (exit 2; stderr volta ao modelo
# as instructions):
#   - Edit/Write in plan/features.json (mutation only via node loop/update-feature.ts)
#   - Bash commands that delete tests or the invariant suite
#
# Edit/Write in tests/invariants/** is NO longer blocked: directory freezing was
# retired along with the end of epic (eval became the general suite of
# invariants, 526 files behind the `invariants` check). DELETION protection
# continues, and is the same as the `loop/hooks/guard-invariants.sh` commit hook — here
# it gets the `rm` before becoming a command, there it gets the `D` that reached the index.
set -euo pipefail

input=$(cat)
tool=$(jq -r '.tool_name // empty' <<<"$input")

deny() {
  echo "BLOQUEADO: $1" >&2
  echo "Se isso bloqueia sua feature, abra um item em loop/inbox.items.md (formato em loop/INBOX.md) e devolva BLOCKED." >&2
  exit 2
}

case "$tool" in
  Edit|Write)
    path=$(jq -r '.tool_input.file_path // empty' <<<"$input")
    case "$path" in
      *plan/features.json)
        deny "plan/features.json não se edita com Edit/Write — mutação de passes/verification só via 'node loop/update-feature.ts'."
        ;;
    esac
    ;;
  Bash)
    cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
    # Border before deletion command includes quotation marks, '('
    # and '=' — catches deletion wrapped in sh -c '...' / bash -c
    # "..." (ERE in variable because of quotation marks within the class).
    del_start="(^|[;&|(\"'[:space:]=])(rm|unlink|git[[:space:]]+rm)[[:space:]]"
    if grep -Eq "$del_start" <<<"$cmd"; then
      # Evaluates only the deletion SEGMENTS (each section stops at the next ; & |):
      # 'rm dist/bundle.js && pnpm test' passes ("pnpm test" is outside the
      # rm segment); 'rm -rf test' in the veta root.
      segments=$(grep -oE "(rm|unlink|git[[:space:]]+rm)[[:space:]][^;&|]*" <<<"$cmd" || true)
      # 'tests?' as word/component: border on both sides that
      # does not continue a name — 'lib/test;echo' and './test'
      # veto, 'build/test-output.txt' and 'test_helpers.py' do not.
      if grep -Eq "tests/invariants|\.test\.|\.spec\.|__tests__|(^|[^-_.[:alnum:]])tests?(\$|[^-_.[:alnum:]])" <<<"$segments"; then
        deny "deleção de teste/invariante não é permitida ao loop — teste incômodo vai pra inbox, não pro rm."
      fi
    fi
    ;;
esac

exit 0
