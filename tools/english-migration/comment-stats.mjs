#!/usr/bin/env node
// Classify every comment BLOCK in TS/TSX to size a cleanup. Consecutive `//` lines form one block.
//   node tools/english-migration/comment-stats.mjs
// Output: summary on stdout, details in out/comment-stats.json (samples per class).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ts } from "ts-morph";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const SKIP = [/^node_modules\//, /^tools\/english-migration\//, /(^|\/)node_modules\//, /^supabase\/migrations\//];
export const listFiles = () => execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 }).split("\0")
  .filter((f) => /\.(ts|tsx|mts|cts)$/.test(f) && !f.endsWith(".d.ts") && f !== "lib/database.types.ts" && !SKIP.some((r) => r.test(f)));

export const DIRECTIVE = /^\s*(\/\/\/\s*<reference|\/\/\s*@ts-|\/\*\s*@ts-|\/\/\s*eslint|\/\*\s*eslint|\/\/\s*prettier-ignore|\/\*\s*(istanbul|c8|v8)\s+ignore|\/\/\s*(istanbul|c8|v8)\s+ignore|\/\*\*?\s*@vitest-environment|\/\/\s*@vitest-environment|\/\*\s*webpack|\/\/\s*#(end)?region|\/\*\s*@jsx|\/\/\s*biome-ignore|\/\*\s*[#@]__PURE__)/;
export const body = (t) => t.replace(/^\/\*\*?|\*\/$/g, "").split("\n").map((l) => l.replace(/^\s*(\/\/+|\*)\s?/, "")).join("\n").trim();
export function looksLikeCode(b) {
  if (b.length < 6) return false;
  const lines = b.split("\n").filter((l) => l.trim());
  const codeish = lines.filter((l) => /[;{}]\s*$|^\s*(const|let|var|import|export|return|await|if|for|function|class|type|interface)\b|=>|\)\s*;?$/.test(l)).length;
  if (codeish / lines.length < 0.6) return false;
  return ts.createSourceFile("x.tsx", b, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX).parseDiagnostics.length === 0;
}

/** Comment blocks of one file: [{pos, end, text, kind}] with consecutive // lines merged. */
export function commentBlocks(rel, src) {
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const seen = new Set(), ranges = [];
  const collect = (pos) => {
    for (const r of [...(ts.getLeadingCommentRanges(src, pos) ?? []), ...(ts.getTrailingCommentRanges(src, pos) ?? [])])
      if (!seen.has(r.pos)) { seen.add(r.pos); ranges.push(r); }
  };
  const visit = (node) => { collect(node.getFullStart()); ts.forEachChild(node, visit); };
  visit(sf); collect(sf.getEnd());
  ranges.sort((a, b) => a.pos - b.pos);
  const blocks = [];
  for (const r of ranges) {
    const last = blocks[blocks.length - 1];
    const single = src.startsWith("//", r.pos);
    if (last && single && last.single && /^[ \t]*\r?\n[ \t]*$/.test(src.slice(last.end, r.pos))) last.end = r.end;
    else blocks.push({ pos: r.pos, end: r.end, single });
  }
  for (const b of blocks) { b.text = src.slice(b.pos, b.end); b.kind = b.text.startsWith("/**") ? "jsdoc" : b.single ? "line" : "block"; }
  return blocks;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}` || process.argv[1].endsWith("comment-stats.mjs")) {
  const files = listFiles();
  const stats = {}; let total = 0, chars = 0;
  const samples = {};
  const add = (k, t, rel) => {
    stats[k] = stats[k] ?? { count: 0, chars: 0 }; stats[k].count++; stats[k].chars += t.length;
    samples[k] = samples[k] ?? []; if (samples[k].length < 6) samples[k].push(rel + "\n" + t.slice(0, 600));
  };
  for (const rel of files) {
    const src = readFileSync(join(ROOT, rel), "utf8");
    const where = /\.(test|spec)\.tsx?$/.test(rel) || rel.startsWith("tests/") ? "test" : "src";
    for (const b of commentBlocks(rel, src)) {
      const t = b.text, lines = t.split("\n").length;
      total++; chars += t.length;
      if (DIRECTIVE.test(t) && lines <= 2) { add("directive", t, rel); continue; }
      const bd = body(t);
      if (bd === "" || /^[\s─━═\-=*_#~.]+$/.test(bd)) { add("banner/empty", t, rel); continue; }
      if (looksLikeCode(bd)) { add(`deadCode.${where}`, t, rel); continue; }
      const size = lines >= 15 ? "15+" : lines >= 6 ? "06-14" : "01-05";
      add(`${where}.${size}lines.${b.kind}`, t, rel);
    }
  }
  writeFileSync(join(HERE, "node_modules/.cache/out/comment-stats.json"), JSON.stringify({ stats, samples }, null, 1));
  console.log(`files ${files.length}, comment blocks ${total}, chars ${(chars / 1e6).toFixed(1)}M`);
  for (const [k, v] of Object.entries(stats).sort((a, b) => b[1].chars - a[1].chars))
    console.log(`${k.padEnd(26)} ${String(v.count).padStart(7)}  ${(v.chars / 1e6).toFixed(2)}M  ${((v.chars / chars) * 100).toFixed(0)}%`);
}
