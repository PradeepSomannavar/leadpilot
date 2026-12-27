#!/usr/bin/env bash
# rodar.sh <listFile> <prefix>  -> runs vitest on the listed files in chunks of 120,
# JSON per chunk at <prefix>-NN.json, then prints the per-file counts summary to <prefix>.json
set -u
S="/c/Users/Asus/leadpilot-english-work"
lista="$1"; pref="$2"
cd /c/Users/Asus/DeskcommCRM
rm -f "$pref"-chunk-* "$pref"-[0-9][0-9].json
split -l 120 -d "$lista" "$pref"-chunk-
for f in "$pref"-chunk-*; do
  n="${f##*-chunk-}"
  timeout 900 node node_modules/vitest/vitest.mjs run --config vitest.en-local.config.ts --maxWorkers=4 --reporter=json --outputFile="$pref-$n.json" $(tr '\n' ' ' < "$f") > "$pref-$n.log" 2>&1
  echo "chunk $n exit=$?"
done
node "$S/en/contagem.js" "$pref.json" "$pref"-[0-9][0-9].json
