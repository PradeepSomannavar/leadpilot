import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const FOLDER = "docs/handoffs";


function versionados(pattern: string): string[] {
  return execFileSync("git", ["ls-files", "-z", "--", pattern], { cwd: ROOT, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

function isLabelSintetico(value: string): boolean {

  if (/(\d)\1{6,}/.test(value)) return true;


  const onlyHex = value.replace(/-/g, "");
  if (/^[0-9a-f]+$/i.test(onlyHex) && new Set(onlyHex.toLowerCase()).size <= 4) return true;
  return false;
}

const UUID_V_4 = /\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/g;
const JID = /\b\d{8,20}@(?:s\.whatsapp\.net|c\.us|lid)\b/g;

const PHONE = /(?:\+?55[\s-]?)?(?:\(\d{2}\)|\d{2})[\s-]?9\d{4}[-\s]?\d{4}\b/g;
const EMAIL_REAL =
  /\b[\w.%+-]+@(?!deskcomm\.(?:com\.br|app)\b)(?!(?:s\.whatsapp\.net|c\.us)\b)[\w-]+(?:\.[\w-]+)*\.(?!test\b|invalid\b|example\b|local\b)[A-Za-z]{2,}\b/g;

const REF_PROJECT = /`[a-z]{20}`/g;

type Class = "telefone" | "conversa" | "email" | "org" | "infra";

const RULES: { classe: Class; rotulo: string; rx: RegExp }[] = [
  { classe: "conversa", rotulo: "JID de conversa", rx: JID },
  { classe: "telefone", rotulo: "celular BR", rx: PHONE },
  { classe: "org", rotulo: "UUID v4", rx: UUID_V_4 },
  { classe: "email", rotulo: "e-mail de domínio real", rx: EMAIL_REAL },
  { classe: "infra", rotulo: "referência de projeto Supabase", rx: REF_PROJECT },
];


const DEMAND_LABEL: Class[] = ["conversa", "org", "telefone"];

const ALLOWED: Record<string, string> = {
  "docs/handoffs/HANDOFF-canais-oficial.md":
    "PRÉ-EXISTENTE: `@c.us` com DDD e número de exemplo, citado como esperado de spec unitária. A heurística de rótulo NÃO o classifica como etiqueta (o número é varied), e é exatamente por isso que ele precisa de nome: fixture é exceção declarada, não deduzida.",
  "docs/handoffs/HANDOFF-crm-vivo.md":
    "PRÉ-EXISTENTE a este PR; tratamento com o mantenedor em canal privado (#638).",
  "docs/handoffs/HANDOFF-inbox-multimodal.md":
    "PRÉ-EXISTENTE a este PR; tratamento com o mantenedor em canal privado (#638).",
  "docs/handoffs/HANDOFF-wave1-devvivo.md":
    "PRÉ-EXISTENTE a este PR; tratamento com o mantenedor em canal privado (#638).",
};

const handoffsVersionados = versionados(`${FOLDER}/HANDOFF*.md`);

function read(arq: string): string {
  return fs.readFileSync(path.join(ROOT, arq), "utf8");
}

interface Match {
  arquivo: string;
  classe: Class;
  rotulo: string;
  linhas: number[];
}

function rowIndex(content: string, index: number): number {
  let row = 1;
  for (let i = 0; i < index; i++) if (content[i] === "\n") row++;
  return row;
}


function scanIgnoringPermission(files: string[]): Match[] {
  return scan(files, true);
}

function scan(files: string[], ignorarPermission = false): Match[] {
  const achados: Match[] = [];
  for (const arq of files) {
    if (!ignorarPermission && ALLOWED[arq]) continue;
    const content = read(arq);
    for (const { classe: classValue, rotulo: label, rx } of RULES) {
      const rows = new Set<number>();


      rx.lastIndex = 0;
      for (const find of content.matchAll(rx)) {
        const value = find[0];
        if (DEMAND_LABEL.includes(classValue) && isLabelSintetico(value)) continue;


        if (classValue === "telefone" && new RegExp(JID.source).test(value)) continue;
        rows.add(rowIndex(content, find.index!));
      }
      if (rows.size > 0) achados.push({ arquivo: arq, classe: classValue, rotulo: label, linhas: [...rows].sort((a, b) => a - b) });
    }
  }
  return achados;
}

function describeLocal(achados: Match[]): string {
  return achados
    .map(
      (a) =>
        `  ${a.classe} (${a.rotulo}) em ${a.arquivo}:${a.linhas.join(",")} — ` +
        `${a.linhas.length} ocorrência(s) em formato de produção`,
    )
    .join("\n");
}

function byClass(classValue: Class): Match[] {
  return scan(handoffsVersionados).filter((a) => a.classe === classValue);
}

describe("HANDOFF outside root and without production identifier (#638)", () => {
  it("each rule still matches the production format (empty green disapproved)", () => {
    expect(
      handoffsVersionados.length,
      `nenhum HANDOFF versionado em ${FOLDER}/ — a varredura passaria vazia`,
    ).toBeGreaterThan(0);

    const SAMPLE: { classe: Class; rotulo: string; casando: string }[] = [
      { classe: "conversa", rotulo: "JID de conversa", casando: "5531988887777@s.whatsapp.net" },
      { classe: "conversa", rotulo: "JID lid", casando: "83729164502817@lid" },
      { classe: "telefone", rotulo: "celular BR", casando: "(11) 98888-7777" },
      { classe: "org", rotulo: "UUID v4", casando: "3f9c2a71-5b8e-4d06-9e1a-7c4b2d8f6a13" },
      { classe: "email", rotulo: "e-mail de pessoa", casando: "pessoa@dominio-real.com.br" },
      { classe: "infra", rotulo: "projeto Supabase", casando: "`qmzvtrkplwhxnbyfgdsc`" },
    ];

    const mutas: string[] = [];
    for (const { classe: classValue, rotulo: label, casando } of SAMPLE) {
      const rule = RULES.find((r) => r.classe === classValue)!;
      rule.rx.lastIndex = 0;
      const married = rule.rx.test(casando);
      const accepted = married && (!DEMAND_LABEL.includes(classValue) || !isLabelSintetico(casando));
      if (!accepted) mutas.push(`${label} (exemplo: ${casando.replace(/[^@\s]/g, "#")})`);
    }
    expect(
      mutas,
      `estas regras não casam mais o formato de produção — o guarda virou decorativo:\n` +
        mutas.map((m) => `  ${m}`).join("\n"),
    ).toEqual([]);
  });

  it("no HANDOFF* is versioned in the repository root", () => {
    const inRoot = versionados("HANDOFF*.md");
    expect(
      inRoot,
      `estes estão versionados na raiz — arquive em ${FOLDER}/ e indexe:\n` +
        inRoot.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("no HANDOFF* exists at the root of the disk, nor without versioning", () => {
    const inRoot = fs
      .readdirSync(ROOT, { withFileTypes: true })
      .filter((e) => e.isFile() && /^HANDOFF.*\.md$/.test(e.name))
      .map((e) => e.name);
    expect(inRoot, "HANDOFF na raiz do disco — mova para docs/handoffs/ e apague da raiz:").toEqual([]);
  });

  it("silence HANDOFF does not carry production identifier (accepted from #638)", () => {


    const target = `${FOLDER}/HANDOFF-silencio-retomada-humana-nao-gruda.md`;
    expect(versionados(target), `${target} não está versionado`).toContain(target);
    const achados = scan([target]);
    expect(achados, `identificador de produção em ${target}:\n${describeLocal(achados)}`).toEqual([]);
  });

  it("no archived HANDOFF carries phone or production conversation JID", () => {
    const achados = byClass("telefone").concat(byClass("conversa"));
    expect(achados, `telefone ou JID de conversa em formato de produção:\n${describeLocal(achados)}`).toEqual([]);
  });

  it("no archived HANDOFF carries real organization UUID", () => {
    const achados = byClass("org");
    expect(achados, `UUID v4 de produção:\n${describeLocal(achados)}`).toEqual([]);
  });

  it("no HANDOFF archived carries an email from an individual", () => {
    const achados = byClass("email");
    expect(achados, `e-mail de domínio real:\n${describeLocal(achados)}`).toEqual([]);
  });

  it("no archived HANDOFF loads production infrastructure reference", () => {
    const achados = byClass("infra");
    expect(achados, `referência de projeto Supabase:\n${describeLocal(achados)}`).toEqual([]);
  });

  it("the index of docs/handoffs/ covers every file moved", () => {


    const index = path.join(ROOT, FOLDER, "README.md");
    expect(fs.existsSync(index), `${FOLDER}/README.md não existe — é o índice do que foi movido`).toBe(true);
    const text = fs.readFileSync(index, "utf8");
    const missing = handoffsVersionados.map((f) => path.basename(f)).filter((b) => !text.includes(b));
    expect(
      missing,
      `o índice não menciona ${missing.length} arquivo(s) que vivem em ${FOLDER}/:\n` +
        missing.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("the index does not name a file that does not exist", () => {
    const text = fs.readFileSync(path.join(ROOT, FOLDER, "README.md"), "utf8");
    const existing = new Set(handoffsVersionados.map((f) => path.basename(f)));
    const cited = [...text.matchAll(/`(HANDOFF[^`]*\.md)`/g)]
      .map((m) => m[1]!)


      .filter((c) => !/[<>*?{}]/.test(c));
    const fantasmas = cited.filter((c) => !existing.has(c));
    expect(
      fantasmas,
      `o índice nomeia ${fantasmas.length} arquivo(s) que não estão em ${FOLDER}/:\n` +
        fantasmas.map((f) => `  ${f}`).join("\n"),
    ).toEqual([]);
  });

  it("the movement did not leave a quote pointing to a dead path", () => {


    const broken: string[] = [];
    for (const doc of versionados("*.md")) {
      if (doc.startsWith(`${FOLDER}/`)) continue;
      const text = read(doc);
      for (const m of text.matchAll(/\]\((HANDOFF[^)\s]*\.md)\)/g)) {
        const target = m[1]!;
        const resolvido = path.posix.join(path.posix.dirname(doc), target);
        if (!versionados(resolvido).includes(resolvido)) broken.push(`${doc} -> ${target}`);
      }
    }
    expect(
      broken,
      `citação que o movimento quebrou (aponte para ${FOLDER}/):\n` +
        broken.map((b) => `  ${b}`).join("\n"),
    ).toEqual([]);
  });

  it("the exception does not save a file that is no longer an exception", () => {
    const withoutReason = Object.keys(ALLOWED).filter(
      (arq) => !versionados(arq).includes(arq) || scanIgnoringPermission([arq]).length === 0,
    );
    expect(
      withoutReason,
      `estas exceções já não têm exceção que as sustente — REMOVA:\n` +
        withoutReason.map((a) => `  ${a}`).join("\n"),
    ).toEqual([]);
  });
});
