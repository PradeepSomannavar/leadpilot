/**
 * Vocabulary-based Portuguese detector. A word is "Portuguese" when it appears in
 * the catalog's Portuguese keys but never in its English values. Flags string /
 * template literals in source where at least half the words (min 2) are Portuguese.
 *   tsx detector2.ts <repoRoot> <out.json>
 */
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import ts from "C:/Users/Asus/DeskcommCRM/node_modules/typescript/lib/typescript.js";

const [raiz, saida] = process.argv.slice(2);
const en = JSON.parse(readFileSync(join(raiz!, "lib/i18n/translations/en.json"), "utf8")) as Record<string, string>;
const palavras = (s: string) => s.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 2);
const ptVoc = new Set<string>(), enVoc = new Set<string>();
for (const [k, v] of Object.entries(en)) { palavras(k).forEach((w) => ptVoc.add(w)); palavras(v).forEach((w) => enVoc.add(w)); }
const soPt = new Set([...ptVoc].filter((w) => !enVoc.has(w)));

const PULAR = [/^lib\/opt-out\//, /deteccao/i, /^lib\/i18n\//, /^app\/design\//, /\/seed/i, /palavras|gatilhos|termos-/i];
const arquivos = execSync("git ls-files", { cwd: raiz, encoding: "utf8" }).trim().split(/\r?\n/)
  .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".d.ts") && /^(app|components|lib|hooks|workers)\//.test(f))
  .filter((f) => !/\.(test|spec)\.tsx?$/.test(f) && !PULAR.some((r) => r.test(f)));

const achados: { file: string; line: number; text: string; ctx: string }[] = [];
for (const rel of arquivos) {
  const src = readFileSync(join(raiz!, rel), "utf8");
  const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const visita = (no: ts.Node): void => {
    if (ts.isImportDeclaration(no) || ts.isExportDeclaration(no) || ts.isRegularExpressionLiteral(no) || ts.isLiteralTypeNode(no)) return;
    if (ts.isCallExpression(no)) {
      const a = no.expression;
      const base = ts.isPropertyAccessExpression(a) && ts.isIdentifier(a.expression) ? a.expression.text : "";
      if (/^(log|logger|console)$/.test(base)) return;
    }
    let texto: string | null = null;
    if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) texto = no.text;
    else if (ts.isTemplateExpression(no)) texto = no.head.text + no.templateSpans.map((s) => " " + s.literal.text).join("");
    else if (ts.isJsxText(no)) texto = no.text;
    if (texto !== null) {
      const ws = palavras(texto);
      const pt = ws.filter((w) => soPt.has(w)).length;
      if (ws.length >= 1 && pt >= 2 && pt * 2 >= ws.length && !/^\s*(select|insert|update|delete|with)\b/i.test(texto)) {
        const p = no.parent;
        achados.push({ file: rel, line: sf.getLineAndCharacterOfPosition(no.getStart()).line + 1, text: texto.trim().slice(0, 160), ctx: p ? ts.SyntaxKind[p.kind] : "" });
      }
    }
    ts.forEachChild(no, visita);
  };
  visita(sf);
}
writeFileSync(saida!, JSON.stringify(achados, null, 1));
console.log({ vocabularioPt: soPt.size, achados: achados.length, arquivos: new Set(achados.map((a) => a.file)).size });
