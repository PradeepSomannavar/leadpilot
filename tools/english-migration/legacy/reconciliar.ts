/**
 * Rewrites Portuguese expectations in failing tests to the English text the code
 * now produces, using the catalog to pair them.
 *   tsx reconciliar.ts <repoRoot> <out.tsv> <result.json>... [--write]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "C:/Users/Asus/DeskcommCRM/node_modules/typescript/lib/typescript.js";

const args = process.argv.slice(2);
const ESCREVER = args.includes("--write");
const [raiz, saida, ...jsons] = args.filter((a) => a !== "--write");
const en = JSON.parse(readFileSync(join(raiz!, "lib/i18n/translations/en.json"), "utf8")) as Record<string, string>;
if (process.env.EXTRA_CATALOG) Object.assign(en, JSON.parse(readFileSync(process.env.EXTRA_CATALOG, "utf8")));
const PH = /\{([a-zA-Z_]\w*)\}/g;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const sem = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

type Par = { k: string; v: string; nomesK: string[]; reV: RegExp; nomesV: string[] };
const pares: Par[] = [];
for (const [k, v] of Object.entries(en)) {
  if (!v || v === k || k.length < 3) continue;
  const nomesK = [...k.matchAll(PH)].map((m) => m[1]!);
  const partesV = v.split(PH);
  const nomesV: string[] = [];
  let src = "";
  for (let i = 0; i < partesV.length; i++) {
    if (i % 2 === 0) src += esc(partesV[i]!).replace(/\s+/g, "\\s*");
    else { nomesV.push(partesV[i]!); src += "(.+?)"; }
  }
  if (partesV.filter((_, i) => i % 2 === 0).join("").trim().length < 3) continue;
  try { pares.push({ k, v, nomesK, reV: new RegExp(src, "gu"), nomesV }); } catch { /* skip */ }
}

const PT = /[ãõçáéíóúâêôà]|\b(de|da|do|para|não|com|uma?|os|as|em|que|sem|ao|na|no|nenhum|cliente|negócio|conversa)\b/i;

type Alvo = { kind: string; P: string; ehRegex: boolean; flags: string; R: string; arq: string; linha: number };

function desaspar(s: string): string {
  // chai inspect: 'text' with \' and \n escapes
  return s.replace(/\\n/g, "\n").replace(/\\'/g, "'").replace(/\\"/g, '"').replace(/\\\\/g, "\\");
}
function textoDoDom(m: string): string {
  const linhas = m.split("\n");
  const out: string[] = [];
  for (const l of linhas) {
    const t = l.trim();
    if (!t || t.startsWith("<") || t.startsWith("/>") || t.startsWith(">") || /^[\w:-]+=/.test(t) || t.startsWith("at ")) continue;
    out.push(t);
  }
  for (const n of m.matchAll(/Name "([^"]*)"/g)) out.push(n[1]!);
  for (const n of m.matchAll(/(?:aria-label|placeholder|title|alt)="([^"]*)"/g)) out.push(n[1]!);
  return out.join("\n");
}
function parsePadrao(s: string): { P: string; ehRegex: boolean; flags: string } {
  const m = /^\/(.*)\/([a-z]*)$/s.exec(s.trim());
  if (m) return { P: m[1]!, ehRegex: true, flags: m[2]! };
  return { P: s, ehRegex: false, flags: "" };
}

function extrair(msg: string, arq: string): Alvo | null {
  const m = msg.replace(/\x1b\[[0-9;]*m/g, "");
  const esc2 = arq.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const loc = new RegExp(esc2 + ":(\\d+):\\d+").exec(m);
  if (!loc) return null;
  const linha = Number(loc[1]);
  let r: RegExpExecArray | null;
  if ((r = /^AssertionError: expected '([\s\S]*?)' to contain '([\s\S]*?)'\n/.exec(m)))
    return { kind: "contain", P: desaspar(r[2]!), ehRegex: false, flags: "", R: desaspar(r[1]!), arq, linha };
  if ((r = /^AssertionError: expected '([\s\S]*?)' to be '([\s\S]*?)' \/\/ Object\.is/.exec(m)))
    return { kind: "is", P: desaspar(r[2]!), ehRegex: false, flags: "", R: desaspar(r[1]!), arq, linha };
  if ((r = /^AssertionError: expected '([\s\S]*?)' to match (\/[\s\S]*?\/[a-z]*)\n/.exec(m)))
    return { kind: "match", ...parsePadrao(r[2]!), R: desaspar(r[1]!), arq, linha };
  if ((r = /Expected element (?:not )?to have text content:\n\s*([\s\S]*?)\nReceived:\n\s*([\s\S]*?)\n\s+at /.exec(m)))
    return { kind: "thc", ...parsePadrao(r[1]!.trim()), R: r[2]!, arq, linha };
  if ((r = /Unable to find an element with the text: ([\s\S]*?)\. This could be/.exec(m)))
    return { kind: "text", ...parsePadrao(r[1]!), R: textoDoDom(m), arq, linha };
  if ((r = /Unable to find (?:an accessible element with the )?role[= ]"?(\w+)"? and name (?:"([^"]*)"|`([^`]*)`)/.exec(m)))
    return { kind: "role", ...parsePadrao(r[2] ?? r[3]!), R: textoDoDom(m), arq, linha };
  if ((r = /Unable to find a label with the text of: ([^\n]*)/.exec(m)))
    return { kind: "label", ...parsePadrao(r[1]!.trim()), R: textoDoDom(m), arq, linha };
  return null;
}

/** Literal runs of a regex source (for prefiltering). */
function corridas(a: Alvo): string[] {
  const s = a.ehRegex ? a.P.replace(/\\(.)/g, "$1").split(/[.*+?^${}()|[\]]+/) : [a.P];
  return s.map((x) => x.replace(/\d+/g, " ").trim()).flatMap((x) => x.split(/\s{2,}/)).filter((x) => x.length >= 3);
}

function casaPt(a: Alvo, ptText: string): boolean {
  if (a.ehRegex) {
    try { return new RegExp(a.P, a.flags.replace("g", "")).test(ptText); } catch { return false; }
  }
  const n = (s: string) => s.replace(/\s+/g, " ").trim();
  return n(ptText).includes(n(a.P));
}

function clausula(s: string): string {
  // first clause, enough to be specific
  const m = /^[\s\S]{12,}?[.:;!?—](?=\s|$)/.exec(s);
  return (m ? m[0] : s).trim();
}

function proposta(a: Alvo): string | null {
  if (a.kind === "is" && !PT.test(a.R) && a.R.length > 0) return a.R;
  const runs = corridas(a);
  if (!runs.length) return null;
  const run = runs.sort((x, y) => y.length - x.length)[0]!;
  const ci = a.ehRegex ? a.flags.includes("i") : false;
  const cand = pares.filter((p) => (ci || true ? sem(p.k).includes(sem(run)) : p.k.includes(run)));
  if (!cand.length || cand.length > 400) return null;
  let melhor: { en: string; pt: string; par: Par; vals: Map<string, string> } | null = null;
  for (const p of cand) {
    p.reV.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = p.reV.exec(a.R))) {
      if (m[0].length === 0) { p.reV.lastIndex++; continue; }
      const val = new Map(p.nomesV.map((n, i) => [n, m![i + 1]!]));
      const pt = p.k.replace(PH, (_, n) => val.get(n) ?? `{${n}}`);
      if (casaPt(a, pt) && (!melhor || pt.length < melhor.pt.length)) melhor = { en: m[0], pt, par: p, vals: val };
    }
  }
  if (!melhor) return null;
  // whole match when the expectation covered the whole Portuguese phrase
  const n = (s: string) => s.replace(/\s+/g, " ").trim();
  const inteiro = !a.ehRegex && n(a.P) === n(melhor.pt);
  if (inteiro) return melhor.en;
  // sentence-level pairing: same sentence index in K and V
  const p = melhor.par;
  const vals = melhor.vals;
  const split = (s: string) => s.split(/(?<=[.!?:])\s+/);
  const sk = split(p.k), sv = split(p.v);
  const fill = (s: string) => s.replace(PH, (_, nm) => vals.get(nm) ?? `{${nm}}`);
  let alvoV = p.v;
  if (sk.length === sv.length && sk.length > 1) {
    const i = sk.findIndex((s) => casaPt(a, fill(s)));
    if (i >= 0) alvoV = sv[i]!;
  }
  // drop a leading/trailing placeholder whose value the expectation does not mention
  const literalP = a.ehRegex ? a.P.replace(/\\(.)/g, "$1") : a.P;
  let t = alvoV.trim();
  for (;;) {
    const fim = /\{(\w+)\}[\s.,:;!?…)"”]*$/.exec(t);
    if (fim && !literalP.includes(vals.get(fim[1]!) ?? "\u0000")) { t = t.slice(0, fim.index); continue; }
    const ini = /^[\s("“]*\{(\w+)\}/.exec(t);
    if (ini && !literalP.includes(vals.get(ini[1]!) ?? "\u0000")) { t = t.slice(ini[0].length); continue; }
    break;
  }
  const r = fill(t);
  return r.trim().length >= 3 ? (a.ehRegex ? r : r.trim()) : null;
}

function jsStr(texto: string, aspas: string): string {
  if (aspas === "`") return "`" + texto.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${") + "`";
  const json = JSON.stringify(texto);
  if (aspas === '"') return json;
  return "'" + json.slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'") + "'";
}

const alvos: Alvo[] = [];
for (const j of jsons) {
  const r = JSON.parse(readFileSync(j!, "utf8"));
  for (const f of r.testResults) {
    const arq = f.name.replace(/\\/g, "/");
    for (const t of f.assertionResults) {
      if (t.status !== "failed") continue;
      const a = extrair(t.failureMessages[0] ?? "", arq);
      if (a) alvos.push(a);
    }
  }
}

const relatorio: string[] = [];
const pendentes: unknown[] = [];
const porArquivo = new Map<string, { ini: number; fim: number; novo: string }[]>();
let feitos = 0, semProposta = 0, semLiteral = 0;
const fontes = new Map<string, { src: string; sf: ts.SourceFile }>();
for (const a of alvos) {
  const prop = proposta(a);
  if (!prop || prop === a.P) { semProposta++; pendentes.push({ kind: a.kind, arq: a.arq, linha: a.linha, P: a.P, ehRegex: a.ehRegex, flags: a.flags, R: a.R.length > 700 ? a.R.slice(0, 700) + " …" : a.R }); relatorio.push(`NOPROP\t${a.kind}\t${a.arq}:${a.linha}\t${a.P.slice(0, 100)}`); continue; }
  if (!fontes.has(a.arq)) {
    const src = readFileSync(a.arq, "utf8");
    fontes.set(a.arq, { src, sf: ts.createSourceFile(a.arq, src, ts.ScriptTarget.Latest, true, a.arq.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS) });
  }
  const { src, sf } = fontes.get(a.arq)!;
  let achado: ts.Node | null = null;
  const linhaDe = (p: number) => sf.getLineAndCharacterOfPosition(p).line + 1;
  const visita = (no: ts.Node): void => {
    if (achado) return;
    const l = linhaDe(no.getStart());
    if (l >= a.linha - 6 && l <= a.linha + 3) {
      if (a.ehRegex && ts.isRegularExpressionLiteral(no)) {
        const b = no.text; const u = b.lastIndexOf("/");
        if (b.slice(1, u) === a.P) { achado = no; return; }
      }
      if (!a.ehRegex && (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no)) && no.text === a.P) { achado = no; return; }
    }
    ts.forEachChild(no, visita);
  };
  visita(sf);
  if (!achado) { semLiteral++; relatorio.push(`NOLIT\t${a.kind}\t${a.arq}:${a.linha}\t${a.P.slice(0, 80)}\t=> ${prop.slice(0, 80)}`); continue; }
  const no = achado as ts.Node;
  let novo: string;
  if (a.ehRegex) {
    const ancora = a.P.startsWith("^") ? "^" : "";
    novo = "/" + ancora + esc(prop).replace(/\//g, "\\/") + "/" + a.flags;
  } else novo = jsStr(prop, src.slice(no.getStart(), no.getStart() + 1));
  const lista = porArquivo.get(a.arq) ?? [];
  if (!lista.some((x) => x.ini === no.getStart())) lista.push({ ini: no.getStart(), fim: no.getEnd(), novo });
  porArquivo.set(a.arq, lista);
  feitos++;
  relatorio.push(`OK\t${a.kind}\t${a.arq}:${a.linha}\t${a.P.slice(0, 80)}\t=> ${novo.slice(0, 100)}`);
}
if (ESCREVER) {
  for (const [arq, trocas] of porArquivo) {
    let out = fontes.get(arq)!.src;
    for (const t of trocas.sort((x, y) => y.ini - x.ini)) out = out.slice(0, t.ini) + t.novo + out.slice(t.fim);
    writeFileSync(arq, out);
  }
}
writeFileSync(saida!, relatorio.join("\n") + "\n");
writeFileSync(saida + ".arquivos", [...porArquivo.keys()].map((a) => a.replace(/^.*?DeskcommCRM\//, "")).join("\n") + "\n");
writeFileSync(saida + ".pendentes.json", JSON.stringify(pendentes, null, 1));
console.log({ escrever: ESCREVER, alvos: alvos.length, feitos, semProposta, semLiteral, arquivos: porArquivo.size });
