#!/bin/bash
# Run a piece of `pnpm test:shell`: JUST one file of it, or everything BUT
# this file. The two halves add up to the entire script by construction. That's
# what ci.yml's `verify-parte` calls it, one half per part (the why and the
# measure are in the job header). Locally the command continues `pnpm test:shell`.
#
# `package.json` remains the only list: new test enters
# `test:shell` and falls on the `menos` side alone, without
# anyone editing the CI. That the halves add up to the whole,
# without repeating, is charged by
# tests/unit/test-shell-runs-the-validadores-of-kit.test.ts with LISTAR=1, which only prints the piece.
#
# Usage: bash scripts/test-shell-shard.sh <so|less> <file>
set -euo pipefail
[ $# -eq 2 ] || { echo "uso: $0 <so|menos> <arquivo>" >&2; exit 2; }

# Fail closed in three cases: unknown mode; file that is not in the script
# (renamed: `so` would run nothing and `menos` would run everything, silently);
# and link that is not `bash <arquivo>` — a `cd x && bash y` cut in half
# would run `bash y` in the wrong directory.
pedaco=$(node -e '
const [modo, arq] = process.argv.slice(1);
if (modo !== "so" && modo !== "menos") { console.error(`modo inválido: ${modo} (use so ou menos)`); process.exit(2); }
const cmds = require("./package.json").scripts["test:shell"].split(" && ");
const ruins = cmds.filter((c) => !/^bash [\w./-]+$/.test(c));
if (ruins.length) { console.error("test:shell tem elo que não é `bash <arquivo>`: " + ruins.join(" | ")); process.exit(2); }
const alvo = `bash ${arq}`;
if (cmds.filter((c) => c === alvo).length !== 1) { console.error(`${arq} não aparece exatamente uma vez no test:shell`); process.exit(2); }
console.log(cmds.filter((c) => (c === alvo) === (modo === "so")).join(" && "));
' "$1" "$2")

if [ "${LISTAR:-}" = 1 ]; then
  printf '%s\n' "$pedaco"
  exit 0
fi
# `pnpm exec` gives the same PATH (node_modules/.bin) as `pnpm test:shell` would.
exec pnpm exec bash -c "$pedaco"
