#!/usr/bin/env node
/**
 * Comment cleanup before translation (owner decision 2026-11-22: "aggressive").
 *
 *   node tools/english-migration/strip-comments.mjs [--prefix p ...] [--write]
 *
 * Rules (consecutive `//` lines are one block):
 *   - Always kept: directives (eslint, @ts-*, prettier-ignore, istanbul/c8/v8, @vitest-environment, #region,
 *     biome-ignore, /// <reference, __PURE__), license/copyright headers.
 *   - Deleted everywhere: commented-out code, banner/empty comments.
 *   - Tests (*.test.ts(x), *.spec.*, tests/**): blocks of 3+ lines are deleted; 1–2 line comments stay.
 *   - Source: blocks of 3+ lines shrink to their first paragraph, at most 2 lines; 1–2 line comments stay.
 *   Directive lines inside a shortened/deleted `//` block are kept, after the summary.
 * Only real comment trivia is touched: ranges inside JSX text, strings, templates or regexes are skipped.
 * Without --write it only prints what would change.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ts } from "ts-morph";
import { listFiles, looksLikeCode, body } from "./comment-stats.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const args = process.argv.slice(2);
const WRITE = args.includes("--write");
const OUTDIR = args.flatMap((a, i) => (args[i - 1] === "--out" ? [a] : []))[0]; // preview: write results under this dir instead
const PREFIXES = args.flatMap((a, i) => (args[i - 1] === "--prefix" ? [a] : []));

const DIRECTIVE_LINE = /^\s*(\/\/\/\s*<reference|\/\/\s*(eslint|@ts-|prettier-ignore|istanbul|c8\b|v8\b|@vitest-environment|#region|#endregion|biome-ignore|@jsx|webpack))/;
const KEEP_BLOCK = /@vitest-environment|^\/\*\s*(eslint|@ts-|istanbul|c8|v8|prettier|webpack|[#@]__PURE__|@jsx)|^\/\*!|license|copyright|spdx/i;
const SEP = /^[─━═\-=*_#~.\s]+$/;

function summary(text, max) {
  const lines = body(text).split("\n").map((l) => l.trimEnd());
  const para = [];
  let started = false;
  for (const l of lines) {
    const t = l.trim();
    if (DIRECTIVE_LINE.test("// " + t) && /^(eslint|@ts-|prettier-ignore)/.test(t)) continue;
    if (!t || SEP.test(t) || t.startsWith("──") || t.startsWith("─")) { if (started) break; continue; }
    if (t.startsWith("@")) { if (started) break; continue; } // JSDoc tags end the summary
    started = true;
    para.push(t);
  }
  if (!para.length) return [];
  let out = para.slice(0, max);
  if (para.length > max) {
    const joined = out.join(" ");
    const cut = Math.max(joined.lastIndexOf(". "), joined.lastIndexOf("; "), joined.lastIndexOf(": "));
    if (cut > joined.length * 0.4) out = wrap(joined.slice(0, cut + 1), out[0].length);
    else out[out.length - 1] = out[out.length - 1].replace(/[,;:\s—-]*$/, "") + " …";
  }
  return out;
}
function wrap(text, width) {
  const w = Math.max(60, width), out = [];
  let cur = "";
  for (const word of text.split(/\s+/)) {
    if (cur && (cur + " " + word).length > w) { out.push(cur); cur = word; } else cur = cur ? cur + " " + word : word;
  }
  if (cur) out.push(cur);
  return out.slice(0, 2);
}

function realCommentChecker(sf) {
  // true when position p falls inside a token (string, template, JSX text, regex, identifier…) = not a comment
  return (p) => {
    let node = sf;
    for (;;) {
      const kids = node.getChildren(sf);
      const hit = kids.find((k) => k.getStart(sf) <= p && p < k.getEnd());
      if (!hit) return false;
      if (hit.getChildCount(sf) === 0 || ts.isJsxText(hit) || ts.isStringLiteral(hit) || ts.isNoSubstitutionTemplateLiteral(hit) ||
          ts.isTemplateHead(hit) || ts.isTemplateMiddle(hit) || ts.isTemplateTail(hit) || ts.isRegularExpressionLiteral(hit)) return true;
      node = hit;
    }
  };
}

function blocksOf(rel, src, sf) {
  const insideToken = realCommentChecker(sf);
  const seen = new Set(), ranges = [];
  const collect = (pos) => {
    for (const r of [...(ts.getLeadingCommentRanges(src, pos) ?? []), ...(ts.getTrailingCommentRanges(src, pos) ?? [])])
      if (!seen.has(r.pos)) { seen.add(r.pos); if (!insideToken(r.pos)) ranges.push(r); }
  };
  const visit = (n) => { collect(n.getFullStart()); ts.forEachChild(n, visit); };
  visit(sf); collect(sf.getEnd());
  ranges.sort((a, b) => a.pos - b.pos);
  const blocks = [];
  for (const r of ranges) {
    const last = blocks[blocks.length - 1];
    const single = src.startsWith("//", r.pos);
    if (last && single && last.single && /^[ \t]*\r?\n[ \t]*$/.test(src.slice(last.end, r.pos))) last.end = r.end;
    else blocks.push({ pos: r.pos, end: r.end, single });
  }
  return blocks;
}

const stats = { files: 0, changedFiles: 0, deleted: 0, shortened: 0, kept: 0, charsBefore: 0, charsAfter: 0 };
const files = listFiles().filter((f) => !PREFIXES.length || PREFIXES.some((p) => f.startsWith(p)));
for (const rel of files) {
  stats.files++;
  const abs = join(ROOT, rel);
  const src = readFileSync(abs, "utf8");
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const isTest = /\.(test|spec)\.tsx?$/.test(rel) || rel.startsWith("tests/");
  const edits = [];
  for (const b of blocksOf(rel, src, sf)) {
    const text = src.slice(b.pos, b.end);
    const nLines = text.split("\n").length;
    stats.charsBefore += text.length;
    if (KEEP_BLOCK.test(text) || (b.single && text.split("\n").every((l) => DIRECTIVE_LINE.test(l)))) { stats.kept++; stats.charsAfter += text.length; continue; }
    const directives = b.single ? text.split("\n").map((l) => l.trim()).filter((l) => DIRECTIVE_LINE.test(l)) : [];
    const bd = body(text);
    let action;
    if (!bd || SEP.test(bd) || looksLikeCode(bd)) action = "delete";
    else if (nLines - directives.length <= 2) action = "keep";
    else action = isTest ? "delete" : "shorten";
    if (action === "keep") { stats.kept++; stats.charsAfter += text.length; continue; }
    const lineStart = src.lastIndexOf("\n", b.pos - 1) + 1;
    const indent = /^[ \t]*/.exec(src.slice(lineStart, b.pos))[0];
    const leadingOnly = src.slice(lineStart, b.pos).trim() === "";
    const ind = leadingOnly ? indent : /^[ \t]*/.exec(src.slice(lineStart))[0];
    let repl = "";
    if (action === "shorten") {
      const s = summary(text, 2);
      if (!s.length) action = "delete";
      else if (b.single) repl = s.map((l) => "// " + l).join(eol + ind);
      else if (text.startsWith("/**")) repl = s.length === 1 ? `/** ${s[0]} */` : ["/**", ...s.map((l) => ` * ${l}`), " */"].join(eol + ind);
      else repl = s.length === 1 ? `/* ${s[0]} */` : ["/*", ...s.map((l) => ` * ${l}`), " */"].join(eol + ind);
    }
    if (directives.length) repl = [repl, ...directives].filter(Boolean).join(eol + ind);
    if (action === "delete" && !directives.length) stats.deleted++; else stats.shortened++;
    stats.charsAfter += repl.length;
    edits.push({ pos: b.pos, end: b.end, repl });
  }
  if (!edits.length) continue;
  let out = src;
  for (const e of edits.sort((a, b) => b.pos - a.pos)) {
    let { pos, end } = e;
    if (e.repl === "") {
      // JSX `{/* … */}` → remove the braces too
      const before = out.slice(0, pos).match(/\{\s*$/), after = out.slice(end).match(/^\s*\}/);
      if (before && after) { pos -= before[0].length; end += after[0].length; }
      const ls = out.lastIndexOf("\n", pos - 1) + 1;
      let le = out.indexOf("\n", end); if (le < 0) le = out.length;
      if (out.slice(ls, pos).trim() === "" && out.slice(end, le).trim() === "") {
        // whole line(s) go; collapse a blank line that would become doubled
        let from = ls, to = Math.min(le + 1, out.length);
        const prevBlank = /(^|\n)[ \t]*\r?\n$/.test(out.slice(0, from));
        const nextLineEnd = out.indexOf("\n", to);
        const nextBlank = out.slice(to, nextLineEnd < 0 ? out.length : nextLineEnd).trim() === "" && nextLineEnd >= 0;
        if (prevBlank && nextBlank) to = nextLineEnd + 1;
        out = out.slice(0, from) + out.slice(to);
        continue;
      }
      // trailing comment after code: drop it and the spaces before it
      const sp = out.slice(0, pos).match(/[ \t]*$/)[0].length;
      out = out.slice(0, pos - sp) + out.slice(end);
      continue;
    }
    out = out.slice(0, pos) + e.repl + out.slice(end);
  }
  if (out !== src) {
    stats.changedFiles++;
    if (OUTDIR) { const p = join(OUTDIR, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, out); }
    else if (WRITE) writeFileSync(abs, out);
  }
}
const M = (x) => (x / 1e6).toFixed(2) + "M";
console.log({ ...stats, charsBefore: M(stats.charsBefore), charsAfter: M(stats.charsAfter), written: WRITE });
