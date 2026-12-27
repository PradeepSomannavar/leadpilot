#!/usr/bin/env node
/**
 * Review a W1 ticket branch mechanically (used by Claude before merging).
 *   node tools/english-migration/check-w1.mjs <TICKET-ID> [base-ref] [head-ref]
 * defaults: base = origin/feat/english-code merge-base, head = origin/en/<ID>.
 * For every changed .ts/.tsx file it proves:
 *   - the file is in docs/english-migration/tickets/scope/<ID>.txt
 *   - string literals / template text / JSX text are identical (except test titles: first arg of describe/it/test)
 *   - exported names are identical
 *   - object/property keys are identical
 * Anything else (comments, local identifiers, test titles) may differ.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ts } from "ts-morph";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const [id, baseArg, headArg] = process.argv.slice(2);
const head = headArg ?? `origin/en/${id}`;
const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
const base = baseArg ?? git("merge-base", "origin/feat/english-code", head).trim();
const scopeFile = join(ROOT, `docs/english-migration/tickets/scope/${id}.txt`);
const scope = new Set(readFileSync(scopeFile, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#")));
const changed = git("diff", "--name-only", `${base}..${head}`).split("\n").filter(Boolean);

const TITLE_FNS = /^(describe|it|test|bench|suite)$/;
function facts(src, file) {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const strings = [], exportsN = [], keys = [];
  const isTitle = (n) => {
    const p = n.parent;
    if (!p || !ts.isCallExpression(p) || p.arguments[0] !== n) return false;
    let e = p.expression;
    while (ts.isPropertyAccessExpression(e) || ts.isCallExpression(e) || ts.isTaggedTemplateExpression(e))
      e = ts.isPropertyAccessExpression(e) ? e.expression : ts.isCallExpression(e) ? e.expression : e.tag;
    return ts.isIdentifier(e) && TITLE_FNS.test(e.text);
  };
  const visit = (n) => {
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && !isTitle(n)) strings.push(n.text);
    else if (ts.isTemplateExpression(n) && !isTitle(n)) strings.push([n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join("${}"));
    else if (ts.isJsxText(n) && n.text.trim()) strings.push(n.text.trim());
    if (ts.isPropertyAssignment(n) || ts.isPropertySignature(n) || ts.isPropertyDeclaration(n) || ts.isMethodDeclaration(n))
      if (n.name && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name))) keys.push(n.name.text);
    if (ts.isShorthandPropertyAssignment(n)) keys.push(n.name.text);
    if (ts.isJsxAttribute(n)) keys.push(n.name.getText(sf));
    const mods = ts.canHaveModifiers(n) ? ts.getModifiers(n) ?? [] : [];
    if (mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      if (n.name && ts.isIdentifier(n.name)) exportsN.push(n.name.text);
      if (ts.isVariableStatement(n)) for (const d of n.declarationList.declarations) if (ts.isIdentifier(d.name)) exportsN.push(d.name.text);
    }
    if (ts.isExportSpecifier(n)) exportsN.push((n.propertyName ?? n.name).getText(sf) + " as " + n.name.getText(sf));
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { strings, exportsN, keys };
}
const diffList = (a, b) => {
  const out = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n && out.length < 3; i++) if (a[i] !== b[i]) out.push(`${JSON.stringify(a[i])?.slice(0, 80)} → ${JSON.stringify(b[i])?.slice(0, 80)}`);
  return out;
};
const problems = [];
let checked = 0;
for (const f of changed) {
  if (!scope.has(f)) { problems.push(`OUT OF SCOPE: ${f}`); continue; }
  if (!/\.(ts|tsx)$/.test(f)) continue;
  let before, after;
  try { before = git("show", `${base}:${f}`); } catch { problems.push(`NEW FILE: ${f}`); continue; }
  try { after = git("show", `${head}:${f}`); } catch { problems.push(`DELETED: ${f}`); continue; }
  const A = facts(before, f), B = facts(after, f);
  checked++;
  for (const k of ["strings", "exportsN", "keys"]) {
    if (JSON.stringify(A[k]) !== JSON.stringify(B[k])) problems.push(`${k.toUpperCase()} CHANGED in ${f}: ${diffList(A[k], B[k]).join(" ; ")}`);
  }
}
console.log({ ticket: id, base: base.slice(0, 9), head, changedFiles: changed.length, tsChecked: checked, problems: problems.length });
for (const p of problems.slice(0, 40)) console.log(" -", p);
process.exit(problems.length ? 1 : 0);
