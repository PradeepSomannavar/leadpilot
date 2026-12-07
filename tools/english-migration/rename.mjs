#!/usr/bin/env node
/**
 * English-migration rename driver.
 *
 *   node tools/english-migration/rename.mjs moves   <map.json> [--dry] [--only <from-substring>]
 *   NODE_OPTIONS=--max-old-space-size=8192 \
 *   node tools/english-migration/rename.mjs symbols <map.json> [--dry] [--only <old-substring>]
 *
 * Map format (either key may be absent):
 *   {
 *     "moves":   [ { "from": "lib/cobranca", "to": "lib/billing" }, { "from": "scripts/a.sh", "to": "scripts/b.sh" } ],
 *     "symbols": [ { "file": "lib/billing/x.ts", "old": "montarFatura", "new": "buildInvoice" } ]
 *   }
 *
 * moves: pure Node (no type checker, fast).
 *   1. Rewrites every module specifier that resolves into a moved path, keeping its style
 *      (`@/…` stays an alias, relative stays relative and is recomputed from the importer's NEW place).
 *      Relative specifiers inside moved files that point outside are recomputed too.
 *   2. `git mv` each entry.
 *   3. Replaces remaining path strings (`lib/cobranca/…`) in text files: configs, globs, tests that
 *      read files, docs, compose, workflows.
 *   Skips: node_modules, .git, tools/english-migration, docs/english-migration (the maps keep old names).
 *
 * symbols: TypeScript language service over tsconfig.typecheck.json (includes tests).
 *   Renames every reference including import/export specifiers (no `as` aliases left behind), but keeps
 *   object KEYS written in shorthand (`{ valor }` → `{ valor: value }`, `const { valor } = x` →
 *   `const { valor: value } = x`), because keys may be serialized (DB, JSON, API).
 *   It does NOT check for name collisions: always run `pnpm typecheck` afterwards.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const mode = args[0];
const mapPath = args[1];
const dry = args.includes("--dry");
const onlyIdx = args.indexOf("--only");
const only = onlyIdx >= 0 ? args[onlyIdx + 1] : null;
if (!["moves", "symbols"].includes(mode) || !mapPath) {
  console.error("usage: rename.mjs moves|symbols <map.json> [--dry] [--only <substring>]");
  process.exit(2);
}
const map = JSON.parse(readFileSync(mapPath, "utf8"));

const SKIP = [/^node_modules\//, /^tools\/english-migration\//, /^docs\/english-migration\//, /(^|\/)node_modules\//];
const gitFiles = () =>
  execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 })
    .split("\0")
    .filter(Boolean)
    .filter((f) => !SKIP.some((r) => r.test(f)));
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const write = (rel, s) => {
  mkdirSync(dirname(join(ROOT, rel)), { recursive: true });
  writeFileSync(join(ROOT, rel), s);
};
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ───────────────────────────────────────────────────────────── moves
function runMoves() {
  let moves = map.moves ?? [];
  if (only) moves = moves.filter((m) => m.from.includes(only));
  if (!moves.length) return console.log("no moves selected");

  const files = gitFiles();
  const fileSet = new Set(files);
  for (const m of moves) {
    const isFile = fileSet.has(m.from);
    const isDir = files.some((f) => f.startsWith(m.from + "/"));
    if (!isFile && !isDir) throw new Error(`move source not found: ${m.from}`);
    if (existsSync(join(ROOT, m.to))) throw new Error(`move target already exists: ${m.to} (move into a subfolder instead)`);
    m.isFile = isFile;
    m.fromNoExt = isFile ? m.from.replace(/\.(tsx?|mjs|cjs|js|jsx)$/, "") : m.from;
    m.toNoExt = isFile ? m.to.replace(/\.(tsx?|mjs|cjs|js|jsx)$/, "") : m.to;
  }
  // old path (no ext or with) -> new path, for any path string
  const mapBase = (base) => {
    for (const m of moves) {
      if (m.isFile) {
        if (base === m.from) return m.to;
        if (base === m.fromNoExt) return m.toNoExt;
      } else if (base === m.from || base.startsWith(m.from + "/")) {
        return m.to + base.slice(m.from.length);
      }
    }
    return null;
  };
  const newPathOf = (rel) => mapBase(rel) ?? rel;

  // 1. module specifiers
  const SPEC =
    /(\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bvi\.(?:mock|doMock|unmock|importActual|importMock)\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\2/g;
  const code = files.filter((f) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(f));
  const pending = new Map(); // old rel -> new content
  let specChanges = 0;
  for (const rel of code) {
    const src = read(rel);
    const relNew = newPathOf(rel);
    const out = src.replace(SPEC, (all, pre, q, spec) => {
      let base;
      if (spec.startsWith("@/")) base = spec.slice(2);
      else if (spec.startsWith(".")) base = posix.normalize(posix.join(posix.dirname(rel), spec));
      else return all;
      const mapped = mapBase(base);
      if (spec.startsWith("@/")) {
        if (!mapped) return all;
        specChanges++;
        return `${pre}${q}@/${mapped}${q}`;
      }
      const target = mapped ?? base;
      if (!mapped && relNew === rel) return all;
      let r = posix.relative(posix.dirname(relNew), target);
      if (!r.startsWith(".")) r = "./" + r;
      if (r === spec) return all;
      specChanges++;
      return `${pre}${q}${r}${q}`;
    });
    if (out !== src) pending.set(rel, out);
  }

  // 3 (prepared). path strings in text files
  const TEXT = /\.(ts|tsx|js|jsx|mjs|cjs|json|md|mdx|yml|yaml|sh|bash|sql|toml|css|txt|env|example|html|ps1)$|(^|\/)(Dockerfile[^/]*|Caddyfile|\.gitignore|\.dockerignore|\.env\.example)$/;
  const PRE = String.raw`(?<=^|[\s"'\x60(\[{=:,|>*]|@/|\./)`;
  const pats = [];
  for (const m of moves) {
    pats.push([new RegExp(PRE + escRe(m.from) + String.raw`(?=$|[/\s"'\x60)\]},:;#.?*])`, "gm"), m.to]);
    if (m.isFile && m.fromNoExt !== m.from)
      pats.push([new RegExp(PRE + escRe(m.fromNoExt) + String.raw`(?=$|[\s"'\x60)\]},:;#?*])`, "gm"), m.toNoExt]);
  }
  let textChanges = 0;
  const textOut = new Map(); // NEW rel -> content
  for (const rel of files.filter((f) => TEXT.test(f))) {
    let src = pending.get(rel) ?? read(rel);
    const before = src;
    for (const [re, to] of pats) src = src.replace(re, () => (textChanges++, to));
    if (src !== before || pending.has(rel)) textOut.set(newPathOf(rel), src);
  }
  for (const [rel, s] of pending) if (!textOut.has(newPathOf(rel))) textOut.set(newPathOf(rel), s);

  const movedFiles = files.filter((f) => newPathOf(f) !== f).length;
  console.log({ moves: moves.length, movedFiles, specChanges, textChanges, filesWritten: textOut.size });
  if (dry) {
    for (const k of [...textOut.keys()].slice(0, 40)) console.log("  write", k);
    return;
  }
  // 2. git mv, then write
  for (const m of moves) {
    mkdirSync(dirname(join(ROOT, m.to)), { recursive: true });
    execFileSync("git", ["mv", m.from, m.to], { cwd: ROOT });
  }
  for (const [rel, s] of textOut) write(rel, s);
  console.log("done. next: pnpm typecheck");
}

// ───────────────────────────────────────────────────────────── symbols
async function runSymbols() {
  const { Project, ts } = await import("ts-morph");
  let syms = map.symbols ?? [];
  if (only) syms = syms.filter((s) => s.old.includes(only));
  if (!syms.length) return console.log("no symbols selected");
  console.time("load");
  const project = new Project({ tsConfigFilePath: join(ROOT, "tsconfig.typecheck.json") });
  // Scripts are excluded from typecheck, but EXP-09 owns their exports and consumers.
  if (syms.some((s) => s.file.startsWith("scripts/"))) {
    project.addSourceFilesAtPaths(join(ROOT, "scripts/**/*.{ts,tsx}"));
  }
  const ls = project.getLanguageService().compilerObject;
  console.timeEnd("load");
  const touched = new Set();
  let done = 0;
  const failed = [];
  for (const s of syms) {
    const sf = project.getSourceFile(join(ROOT, s.file));
    if (!sf) { failed.push(`${s.file}: file not in project`); continue; }
    const decl = sf
      .getDescendantsOfKind(ts.SyntaxKind.Identifier)
      .find((id) => id.getText() === s.old && isDeclarationName(id.compilerNode, ts));
    if (!decl) { failed.push(`${s.file}: declaration ${s.old} not found`); continue; }
    const locs = ls.findRenameLocations(sf.getFilePath(), decl.getStart(), false, false, { providePrefixAndSuffixTextForRename: true });
    if (!locs) { failed.push(`${s.file}: ${s.old} not renameable`); continue; }
    const byFile = new Map();
    for (const l of locs) {
      if (!byFile.has(l.fileName)) byFile.set(l.fileName, []);
      byFile.get(l.fileName).push(l);
    }
    for (const [fileName, list] of byFile) {
      const f = project.getSourceFileOrThrow(fileName);
      let text = f.getFullText();
      list.sort((a, b) => b.textSpan.start - a.textSpan.start);
      for (const l of list) {
        const node = f.getDescendantAtPos(l.textSpan.start);
        const parentKind = node?.getParent()?.getKind();
        const keepKey =
          (l.prefixText || l.suffixText) &&
          (parentKind === ts.SyntaxKind.ShorthandPropertyAssignment || parentKind === ts.SyntaxKind.BindingElement);
        const repl = keepKey ? `${l.prefixText ?? ""}${s.new}${l.suffixText ?? ""}` : s.new;
        text = text.slice(0, l.textSpan.start) + repl + text.slice(l.textSpan.start + l.textSpan.length);
      }
      f.replaceWithText(text);
      touched.add(fileName);
    }
    done++;
    if (done % 25 === 0) console.log(`  ${done}/${syms.length}`);
  }
  console.log({ renamed: done, files: touched.size, failed });
  if (!dry) await project.save();
  else console.log("dry run: nothing written");
}

function isDeclarationName(node, ts) {
  const p = node.parent;
  if (!p) return false;
  return (
    (ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isInterfaceDeclaration(p) ||
      ts.isTypeAliasDeclaration(p) || ts.isEnumDeclaration(p) || ts.isVariableDeclaration(p) ||
      ts.isParameter(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) ||
      ts.isBindingElement(p) || ts.isEnumMember(p) || ts.isModuleDeclaration(p)) &&
    p.name === node
  );
}

if (mode === "moves") runMoves();
else await runSymbols();
