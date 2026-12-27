/**
 * Phase 3: Portuguese text units outside the catalog -> English.
 *   tsx fase3.ts extract <repoRoot> <outDir>          -> units.json + lote-NNN.txt (to translate)
 *   tsx fase3.ts apply   <repoRoot> <outDir> [--write] -> reads trad-NNN.json, rewrites source
 *
 * A unit is a string literal, a template literal, a JSX text, or a `+` chain of
 * them (with expressions) — the chain is ONE sentence, so it is translated whole.
 * Placeholders {0},{1}… stand for the ${}/expression slots, in source order.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { join } from "node:path";
import ts from "C:/Users/Asus/DeskcommCRM/node_modules/typescript/lib/typescript.js";

const [modo, raiz, dir, ...flags] = process.argv.slice(2);
const ESCREVER = flags.includes("--write");

// Files whose Portuguese strings are INPUT matchers or data contracts — never translated.
const PULAR = [
  /^lib\/opt-out\//,
  /deteccao/i,
  /^lib\/i18n\//,
  /^app\/design\//,
  /\/seed/i,
  /palavras|gatilhos|termos-/i,
  /^lib\/release\//,
];

const ACENTO = /[ãõçáéíóúâêôàÃÕÇÁÉÍÓÚÂÊÔ]/;
const EN = new Set("the you your is are this that with and to of it for was has have not be by an or can will from on at which there been its their they".split(" "));
const PT_FORTE = new Set("não você é está são uma para com sem que da do das dos pelo pela seu sua este esta isso já ainda mas quando onde como mais tem há até depois nunca nada nenhum nenhuma ao aos".split(" "));
function ehPortugues(t: string): boolean {
  const s = t.replace(/\{\d+\}/g, " ");
  const w = s.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const en = w.filter((x) => EN.has(x)).length;
  const pt = w.filter((x) => PT_FORTE.has(x)).length;
  if (en >= 2 && en > pt) return false;
  if (!ACENTO.test(s) && pt === 0) return false;
  if (!/[A-Za-zÀ-ú]{2}/.test(s)) return false;
  if (/^[\w./:@#-]+$/.test(s.trim()) && !ACENTO.test(s)) return false;
  if (/^\s*(select|insert|update|delete|with|create|alter|drop|grant|revoke)\b/i.test(s)) return false;
  if (/\b(select|update|insert|delete)\b[\s\S]*\b(from|where|set|into)\b/i.test(s)) return false;
  // a single accented word is usually a data value ("Não", "Sim", "Ótimo") — keep only if capitalized phrase
  if (w.length === 1 && !/^\p{Lu}/u.test(s.trim())) return false;
  return true;
}


// Optional vocabulary rule (pass 3): words seen in catalog Portuguese keys but never in English values.
let SO_PT: Set<string> | null = null;
if (process.env.DETECT_VOCAB) {
  const cat = JSON.parse(readFileSync(join(process.argv[3]!, "lib/i18n/translations/en.json"), "utf8")) as Record<string, string>;
  const ws = (x: string) => x.toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 2);
  const pv = new Set<string>(), ev = new Set<string>();
  for (const [k, v] of Object.entries(cat)) { ws(k).forEach((w) => pv.add(w)); ws(v).forEach((w) => ev.add(w)); }
  SO_PT = new Set([...pv].filter((w) => !ev.has(w)));
}
function ehPortuguesVocab(t: string): boolean {
  if (!SO_PT || !/\s/.test(t.trim())) return false;
  const w = t.replace(/\{\d+\}/g, " ").toLowerCase().split(/[^\p{L}]+/u).filter((x) => x.length >= 2);
  const pt = w.filter((x) => SO_PT!.has(x)).length;
  return pt >= 2 && pt * 2 >= w.length;
}
const LOGGERS = /^(log|logger|console|Sentry|span|breadcrumb)$/;
const COMPARA = new Set(["includes", "startsWith", "endsWith", "indexOf", "match", "test", "replace", "replaceAll", "split", "search", "has", "get"]);

type Unidade = {
  file: string; ini: number; fim: number; kind: "str" | "tpl" | "cat" | "jsx";
  text: string; exprs: string[]; aspas: string; indent: string; line: number;
};

function arquivos(): string[] {
  return execSync("git ls-files", { cwd: raiz, encoding: "utf8" }).trim().split(/\r?\n/)
    .filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".d.ts") && !f.endsWith(".d.json.ts"))
    .filter((f) => /^(app|components|lib|hooks|workers)\//.test(f))
    .filter((f) => !/\.(test|spec)\.tsx?$/.test(f) && !/__tests__|\/fixtures?\//.test(f))
    .filter((f) => !PULAR.some((r) => r.test(f)));
}

function nome(c: ts.CallExpression): { base: string; nome: string } {
  const a = c.expression;
  if (ts.isIdentifier(a)) return { base: a.text, nome: a.text };
  if (ts.isPropertyAccessExpression(a)) {
    let b: ts.Expression = a.expression;
    while (ts.isPropertyAccessExpression(b) || ts.isCallExpression(b)) b = ts.isCallExpression(b) ? b.expression : b.expression;
    return { base: ts.isIdentifier(b) ? b.text : "", nome: a.name.text };
  }
  return { base: "", nome: "" };
}

/** Flatten a `+` chain into leaves, if at least one leaf is a string/template literal. */
function folhas(no: ts.Expression): ts.Expression[] | null {
  const out: ts.Expression[] = [];
  const rec = (e: ts.Expression) => {
    if (ts.isParenthesizedExpression(e) && ts.isBinaryExpression(e.expression) && e.expression.operatorToken.kind === ts.SyntaxKind.PlusToken) rec(e.expression);
    else if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) { rec(e.left); rec(e.right); }
    else out.push(e);
  };
  rec(no);
  return out.some((e) => ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e)) ? out : null;
}

function comparado(no: ts.Node): boolean {
  const p = no.parent;
  if (!p) return false;
  if (ts.isBinaryExpression(p) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(p.operatorToken.kind)) return true;
  if (ts.isCaseClause(p)) return true;
  if (ts.isCallExpression(p) && p.arguments.includes(no as ts.Expression) && COMPARA.has(nome(p).nome)) return true;
  return false;
}

function extrair(): Unidade[] {
  const us: Unidade[] = [];
  for (const rel of arquivos()) {
    const src = readFileSync(join(raiz!, rel), "utf8");
    if (!ACENTO.test(src) && !/\b(não|você|para)\b/.test(src)) continue;
    const sf = ts.createSourceFile(rel, src, ts.ScriptTarget.Latest, true, rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const indentDe = (pos: number) => { let i = pos; while (i > 0 && src[i - 1] !== "\n") i--; return /^[ \t]*/.exec(src.slice(i))![0]; };
    const add = (no: ts.Node, kind: Unidade["kind"], text: string, exprs: string[], aspas: string) => {
      if (text.length < 4 || !(ehPortugues(text) || ehPortuguesVocab(text)) || comparado(no)) return false;
      us.push({ file: rel, ini: no.getStart(), fim: no.getEnd(), kind, text, exprs, aspas, indent: indentDe(no.getStart()), line: sf.getLineAndCharacterOfPosition(no.getStart()).line + 1 });
      return true;
    };
    const visita = (no: ts.Node, log: boolean): void => {
      if (ts.isImportDeclaration(no) || ts.isExportDeclaration(no) || ts.isRegularExpressionLiteral(no) || ts.isLiteralTypeNode(no)) return;
      if (ts.isCallExpression(no)) {
        const { base, nome: n } = nome(no);
        if (LOGGERS.test(base) || (/^(debug|info|warn|trace)$/.test(n) && base !== "toast")) { ts.forEachChild(no, (c) => visita(c, true)); return; }
      }
      const p = no.parent;
      const chave = p && (ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isEnumMember(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p)) && (p as ts.PropertyAssignment).name === no;
      const chaveIndice = p && ts.isElementAccessExpression(p) && p.argumentExpression === no;
      if (!log && !chave && !chaveIndice) {
        if (ts.isBinaryExpression(no) && no.operatorToken.kind === ts.SyntaxKind.PlusToken) {
          const fs = folhas(no);
          if (fs) {
            let text = ""; const exprs: string[] = [];
            for (const f of fs) {
              if (ts.isStringLiteral(f) || ts.isNoSubstitutionTemplateLiteral(f)) text += f.text;
              else if (ts.isTemplateExpression(f)) {
                text += f.head.text;
                for (const s of f.templateSpans) { text += `{${exprs.length}}`; exprs.push(src.slice(s.expression.getStart(), s.expression.getEnd())); text += s.literal.text; }
              } else { text += `{${exprs.length}}`; exprs.push(src.slice(f.getStart(), f.getEnd())); }
            }
            if (add(no, "cat", text, exprs, "`")) return;
          }
        }
        if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) { add(no, "str", no.text, [], src[no.getStart()]!); return; }
        if (ts.isTemplateExpression(no)) {
          let text = no.head.text; const exprs: string[] = [];
          for (const s of no.templateSpans) { text += `{${exprs.length}}`; exprs.push(src.slice(s.expression.getStart(), s.expression.getEnd())); text += s.literal.text; }
          if (add(no, "tpl", text, exprs, "`")) return;
        }
        if (ts.isJsxText(no)) {
          const t = no.text.trim().replace(/\s+/g, " ");
          if (t && add(no, "jsx", t, [], "")) return;
        }
      }
      ts.forEachChild(no, (c) => visita(c, log));
    };
    visita(sf, false);
  }
  return us;
}

const esc1 = (s: string) => s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
function strLit(t: string, aspas: string): string {
  if (aspas === "`") return "`" + t.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${") + "`";
  const json = JSON.stringify(t);
  if (aspas === '"') return json;
  return "'" + json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
}
function tplLit(t: string, exprs: string[]): string | null {
  let ok = true;
  const partes = t.split(/\{(\d+)\}/);
  let out = "`";
  for (let i = 0; i < partes.length; i++) {
    if (i % 2 === 0) out += partes[i]!.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    else { const e = exprs[Number(partes[i])]; if (e === undefined) ok = false; out += "${" + e + "}"; }
  }
  return ok ? out + "`" : null;
}

if (modo === "extract") {
  const us = extrair();
  writeFileSync(join(dir!, "units.json"), JSON.stringify(us));
  const unicos = [...new Set(us.map((u) => u.text))];
  const POR_LOTE = 120;
  for (let i = 0; i < unicos.length; i += POR_LOTE) {
    const n = String(i / POR_LOTE).padStart(3, "0");
    writeFileSync(join(dir!, `lote-${n}.txt`), unicos.slice(i, i + POR_LOTE).map((t, j) => `${i + j}\t${esc1(t)}`).join("\n") + "\n");
  }
  console.log({ unidades: us.length, unicos: unicos.length, lotes: Math.ceil(unicos.length / POR_LOTE), arquivos: new Set(us.map((u) => u.file)).size });
} else if (modo === "apply") {
  const us = JSON.parse(readFileSync(join(dir!, "units.json"), "utf8")) as Unidade[];
  const unicos = [...new Set(us.map((u) => u.text))];
  const trad = new Map<string, string>();
  for (const f of readdirSync(dir!).filter((f) => /^trad-\d+\.json$/.test(f))) {
    const n = Number(/\d+/.exec(f)![0]);
    const arr = JSON.parse(readFileSync(join(dir!, f), "utf8")) as Record<string, string>;
    // batch files show newlines/tabs/backslashes escaped (esc1); translations follow that convention
    const unesc = (s: string) => s.replace(/\\(\\|n|t)/g, (_, c) => (c === "n" ? "\n" : c === "t" ? "\t" : "\\"));
    for (const [idx, en] of Object.entries(arr)) { const pt = unicos[Number(idx)]; if (pt !== undefined) trad.set(pt, unesc(en)); }
    void n;
  }
  const porArq = new Map<string, Unidade[]>();
  for (const u of us) if (trad.has(u.text)) porArq.set(u.file, [...(porArq.get(u.file) ?? []), u]);
  let feitos = 0; const ruins: string[] = [];
  for (const [rel, lista] of porArq) {
    const caminho = join(raiz!, rel);
    let src = readFileSync(caminho, "utf8");
    for (const u of lista.sort((a, b) => b.ini - a.ini)) {
      const en = trad.get(u.text)!;
      const slotsPt = (u.text.match(/\{\d+\}/g) ?? []).sort().join();
      const slotsEn = (en.match(/\{\d+\}/g) ?? []).sort().join();
      if (slotsPt !== slotsEn) { ruins.push(`${rel}:${u.line}\tplaceholders differ`); continue; }
      let novo: string | null;
      if (u.kind === "jsx") {
        const orig = src.slice(u.ini, u.fim);
        const lead = /^\s*/.exec(orig)![0], trail = /\s*$/.exec(orig)![0];
        novo = lead + en.replace(/[{}<>]/g, (c) => `{"${c}"}`) + trail;
      } else if (u.exprs.length === 0) {
        novo = strLit(en, u.kind === "str" ? u.aspas : en.includes("\n") ? "`" : '"');
      } else novo = tplLit(en, u.exprs);
      if (novo === null) { ruins.push(`${rel}:${u.line}\tbad template`); continue; }
      src = src.slice(0, u.ini) + novo + src.slice(u.fim);
      feitos++;
    }
    if (ESCREVER) writeFileSync(caminho, src);
  }
  writeFileSync(join(dir!, "apply-report.txt"), ruins.join("\n") + "\n");
  console.log({ escrever: ESCREVER, traduzidos: trad.size, unidadesAplicadas: feitos, arquivos: porArq.size, problemas: ruins.length });
}
