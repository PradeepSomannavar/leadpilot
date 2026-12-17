/**
 * Test-side follow-up to codemod.ts, for files listed in a file.
 *   tsx codemod-testes.ts <repoRoot> <listFile> [--write]
 * T1  template literal `pt ${x} pt` whose shape matches a catalog key "pt {a} pt"
 *     -> English value, placeholders re-ordered by name.
 * T2  string literal that is an exact catalog key (prose or not) inside
 *     expect()/toBe/toContain/getByText/regex-free matcher args -> English.
 * T3  string literal that equals the catalog key with placeholders already
 *     filled in by a literal (no ${}) -> e.g. "2 condições · E": matched by regex.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "C:/Users/Asus/DeskcommCRM/node_modules/typescript/lib/typescript.js";

const [raiz, lista, ...flags] = process.argv.slice(2);
const ESCREVER = flags.includes("--write");
const en = JSON.parse(readFileSync(join(raiz, "lib/i18n/translations/en.json"), "utf8")) as Record<string, string>;
if (process.env.EXTRA_CATALOG) Object.assign(en, JSON.parse(readFileSync(process.env.EXTRA_CATALOG, "utf8")));

const PH = /\{([a-zA-Z_][\w]*)\}/g;
// shape -> [{key, value}]
const porForma = new Map<string, { k: string; v: string }[]>();
const regexes: { re: RegExp; k: string; v: string; nomes: string[] }[] = [];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
for (const [k, v] of Object.entries(en)) {
  if (!v || v === k) continue;
  if (PH.test(k)) {
    PH.lastIndex = 0;
    const forma = k.replace(PH, "\u0000");
    porForma.set(forma, (porForma.get(forma) ?? []).concat({ k, v }));
    const nomes: string[] = [];
    const partes = k.split(PH); // even: text, odd: name
    let src = "^";
    for (let i = 0; i < partes.length; i++) {
      if (i % 2 === 0) src += esc(partes[i]!);
      else { nomes.push(partes[i]!); src += "(.+?)"; }
    }
    src += "$";
    if (partes.filter((_, i) => i % 2 === 0).join("").replace(/\s/g, "").length >= 6) regexes.push({ re: new RegExp(src, "s"), k, v, nomes });
  }
  PH.lastIndex = 0;
}

// lower-case key (trimmed, trailing ':' / '…' / '.' stripped) -> English
const norm = (s: string) => s.trim().replace(/[\s:：….]+$/u, "").toLowerCase();
const porMinuscula = new Map<string, string | null>();
for (const [k, v] of Object.entries(en)) {
  if (!v || v === k) continue;
  const n = norm(k);
  if (!n) continue;
  const atual = porMinuscula.get(n);
  const vn = v.trim().replace(/[\s:：….]+$/u, "");
  if (atual === undefined) porMinuscula.set(n, vn);
  else if (atual !== null && atual.toLowerCase() !== vn.toLowerCase()) porMinuscula.set(n, null);
}
const temPortugues = (s: string) => /[ãõçáéíóúâêôà]|\b(de|da|do|para|não|com|uma?|os|as|em|que|sem|ao)\b/i.test(s);
function casarCaixa(orig: string, en: string): string {
  if (/^\p{Ll}/u.test(orig) && /^\p{Lu}\p{Ll}/u.test(en)) return en[0]!.toLowerCase() + en.slice(1);
  if (/^\p{Lu}/u.test(orig) && /^\p{Ll}/u.test(en)) return en[0]!.toUpperCase() + en.slice(1);
  return en;
}
/** Regex source made only of literal text, escapes and ^/$ anchors -> {lit, ini, fim}. */
function regexLiteral(fonte: string): { lit: string; ini: boolean; fim: boolean } | null {
  let s = fonte;
  const ini = s.startsWith("^");
  if (ini) s = s.slice(1);
  const fim = s.endsWith("$") && !s.endsWith("\\$");
  if (fim) s = s.slice(0, -1);
  let lit = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\") {
      const d = s[++i];
      if (d === undefined) return null;
      if (d === "s") { lit += " "; continue; }
      if (/[a-zA-Z0-9]/.test(d)) return null;
      lit += d;
      continue;
    }
    if (/[.*+?()[\]{}|^$]/.test(c)) return null;
    lit += c;
  }
  return { lit, ini, fim };
}

/** Catalog lookup that also accepts a trailing number added by the code (`${t("X")} ${i + 1}`). */
function buscar(t: string): string | null | undefined {
  const e = porMinuscula.get(norm(t));
  if (e) return e;
  const m = /^(.*?\S)(\s+\d+)$/.exec(t.trim());
  if (m) { const e2 = porMinuscula.get(norm(m[1]!)); if (e2) return e2 + m[2]; }
  return e;
}
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

const arquivos = readFileSync(lista, "utf8").split(/\r?\n/).filter(Boolean);
const cont = { T1: 0, T2: 0, T3: 0, R: 0, CI: 0, ambiguos: 0 };
const tocados: string[] = [];

function jsStr(texto: string, aspas: string): string {
  if (aspas === "`") return "`" + texto.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${") + "`";
  const json = JSON.stringify(texto);
  if (aspas === '"') return json;
  return "'" + json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
}
const escTpl = (s: string) => s.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

for (const rel of arquivos) {
  const caminho = join(raiz, rel);
  let src: string;
  try { src = readFileSync(caminho, "utf8"); } catch { continue; }
  const fonte = ts.createSourceFile(caminho, src, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const trocas: { ini: number; fim: number; novo: string }[] = [];

  const visita = (no: ts.Node): void => {
    // never touch test titles: first argument of it/test/describe (incl. .each/.skip)
    if (no.parent && ts.isCallExpression(no.parent) && no.parent.arguments[0] === no) {
      let alvo: ts.Expression = no.parent.expression;
      while (ts.isPropertyAccessExpression(alvo) || ts.isCallExpression(alvo)) alvo = ts.isCallExpression(alvo) ? alvo.expression : alvo.expression;
      if (ts.isIdentifier(alvo) && ["it", "test", "describe"].includes(alvo.text)) {
        const callee = no.parent.expression;
        // it.each([...]) / it.for([...]): the first argument is the TABLE, not a title
        const ehTabela = ts.isPropertyAccessExpression(callee) && ["each", "for"].includes(callee.name.text);
        if (!ehTabela) return;
      }
    }
    if (ts.isTemplateExpression(no)) {
      const textos = [no.head.text, ...no.templateSpans.map((s) => s.literal.text)];
      const forma = textos.join("\u0000");
      const cands = porForma.get(forma);
      if (cands) {
        const vals = new Set(cands.map((c) => c.v.replace(PH, "\u0000")));
        if (cands.length === 1 || vals.size === 1) {
          const { k, v } = cands[0]!;
          const nomesK = [...k.matchAll(PH)].map((m) => m[1]!);
          const exprs = no.templateSpans.map((s) => src.slice(s.expression.getStart(), s.expression.getEnd()));
          const porNome = new Map(nomesK.map((n, i) => [n, exprs[i]!]));
          let ok = true;
          const novo = "`" + v.split(PH).map((p, i) => {
            if (i % 2 === 0) return escTpl(p);
            const e = porNome.get(p);
            if (e === undefined) { ok = false; return ""; }
            return "${" + e + "}";
          }).join("") + "`";
          if (ok) { trocas.push({ ini: no.getStart(), fim: no.getEnd(), novo }); cont.T1++; return; }
        } else cont.ambiguos++;
      }
    }
    if ((ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) && !(no.parent && ts.isImportDeclaration(no.parent))) {
      const t = no.text;
      const pai = no.parent;
      const nomeProp = pai && (ts.isPropertyAssignment(pai) || ts.isPropertySignature(pai)) && pai.name === no;
      const bruto = src.slice(no.getStart(), no.getEnd());
      const aspas = bruto[0]!;
      if (!nomeProp && en[t] && en[t] !== t && /[A-Za-zÀ-ú]/.test(t) && (/\s/.test(t) || /[À-ú]/.test(t) || /^\p{Lu}/u.test(t))) {
        trocas.push({ ini: no.getStart(), fim: no.getEnd(), novo: jsStr(en[t]!, aspas) }); cont.T2++; return;
      }
      if (!nomeProp && t.length >= 6 && /[A-Za-zÀ-ú]{3}/.test(t)) {
        const achados = regexes.filter((r) => r.re.test(t));
        if (achados.length >= 1) {
          // prefer the most specific (longest static text)
          achados.sort((a, b) => b.k.replace(PH, "").length - a.k.replace(PH, "").length);
          const r = achados[0]!;
          const m = r.re.exec(t)!;
          const porNome = new Map(r.nomes.map((n, i) => [n, m[i + 1]!]));
          let ok = true;
          const novo = r.v.replace(PH, (_, n) => { const x = porNome.get(n); if (x === undefined) ok = false; return x ?? ""; });
          if (ok && novo !== t) { trocas.push({ ini: no.getStart(), fim: no.getEnd(), novo: jsStr(novo, aspas) }); cont.T3++; return; }
        }
      }
      // CI: case-insensitive / trailing-punctuation match, only for Portuguese-looking text
      if (!nomeProp && t.length >= 3 && temPortugues(t) || (!nomeProp && /^\p{L}[\p{L} ]{2,}$/u.test(t) && /[À-ú]/.test(t))) {
        const e = buscar(t);
        if (e) {
          const sufixo = t.trim().slice(t.trim().replace(/[\s:：….]+$/u, "").length);
          const novo = casarCaixa(t, e) + sufixo;
          if (novo !== t) { trocas.push({ ini: no.getStart(), fim: no.getEnd(), novo: jsStr(novo, aspas) }); cont.CI++; return; }
        }
      }
    }
    if (ts.isRegularExpressionLiteral(no)) {
      const bruto = no.text;
      const ult = bruto.lastIndexOf("/");
      const corpo = bruto.slice(1, ult);
      const flags = bruto.slice(ult + 1);
      const r = regexLiteral(corpo);
      if (r && r.lit.length >= 3 && /[A-Za-zÀ-ú]{3}/.test(r.lit)) {
        let e: string | undefined | null;
        if (flags.includes("i")) e = buscar(r.lit);
        else e = en[r.lit] && en[r.lit] !== r.lit ? en[r.lit] : (buscar(r.lit) ?? null);
        if (!e) {
          // filled-placeholder form
          const achados = regexes.filter((x) => x.re.test(r.lit));
          if (achados.length) {
            achados.sort((a, b) => b.k.replace(PH, "").length - a.k.replace(PH, "").length);
            const x = achados[0]!;
            const m = x.re.exec(r.lit)!;
            const porNome = new Map(x.nomes.map((n, i) => [n, m[i + 1]!]));
            e = x.v.replace(PH, (_, n) => porNome.get(n) ?? "");
          }
        }
        if (e) {
          const sufixo = r.lit.trim().slice(r.lit.trim().replace(/[\s:：….]+$/u, "").length);
          const novoLit = (flags.includes("i") ? e : casarCaixa(r.lit, e)) + (en[r.lit] ? "" : sufixo);
          const novo = "/" + (r.ini ? "^" : "") + escRe(novoLit) + (r.fim ? "$" : "") + "/" + flags;
          if (novo !== bruto) { trocas.push({ ini: no.getStart(), fim: no.getEnd(), novo }); cont.R++; return; }
        }
      }
    }
    ts.forEachChild(no, visita);
  };
  visita(fonte);
  if (!trocas.length) continue;
  tocados.push(rel);
  if (ESCREVER) {
    let out = src;
    for (const tr of trocas.sort((a, b) => b.ini - a.ini)) out = out.slice(0, tr.ini) + tr.novo + out.slice(tr.fim);
    writeFileSync(caminho, out);
  }
}
if (ESCREVER) writeFileSync(lista + ".tocados", tocados.join("\n") + "\n");
console.log({ escrever: ESCREVER, arquivos: arquivos.length, tocados: tocados.length, ...cont });
