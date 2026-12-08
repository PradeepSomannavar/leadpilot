import { readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const DIRS = ["app", "lib", "workers"];


export interface Producer {
  arquivo: string;

  linha: number;

  trecho: string;

  temGuarda: boolean;
}

export function watchedSources(): Map<string, string> {
  const map = new Map<string, string>();
  const descend = (dir: string): void => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name.startsWith(".")) continue;
      const rel = posix.join(dir, e.name);
      if (e.isDirectory()) descend(rel);
      else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        map.set(rel, readFileSync(join(ROOT, rel), "utf8"));
      }
    }
  };
  for (const d of DIRS) descend(d);
  return map;
}


export function isAppointmentNotice(text: string): boolean {
  if (!text.includes("agent_inbox_items")) return false;
  if (!/\bref_kind\b/.test(text)) return false;
  return /appointment_recovery_review|['"`]appointment['"`]/.test(text);
}

function isFunction(node: ts.Node): boolean {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node)
  );
}


function functionEnvolvente(node: ts.Node): ts.Node | null {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (isFunction(current)) return current;
    current = current.parent;
  }
  return null;
}

function spotsOfNotice(sf: ts.SourceFile): ts.Node[] {
  const achados: ts.Node[] = [];
  const visitar = (node: ts.Node): void => {

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
      if (isAppointmentNotice(node.getText(sf))) achados.push(node);
    }

    if (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === "insert" &&
      ts.isCallExpression(node.parent) &&
      node.parent.expression === node &&
      isAppointmentNotice(node.parent.getText(sf))
    ) {
      achados.push(node.parent);
    }
    ts.forEachChild(node, visitar);
  };
  ts.forEachChild(sf, visitar);
  return achados;
}


export function producers(sources: Map<string, string>): Producer[] {
  const output: Producer[] = [];
  for (const [file, text] of sources) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    for (const site of spotsOfNotice(sf)) {
      const body = functionEnvolvente(site);
      const stored =
        site.getText(sf).includes("is_anonymized") || (body?.getText(sf).includes("is_anonymized") ?? false);
      output.push({
        arquivo: file,
        linha: sf.getLineAndCharacterOfPosition(site.getStart(sf)).line + 1,
        trecho: site.getText(sf).slice(0, 60).replace(/\s+/g, " "),
        temGuarda: stored,
      });
    }
  }
  return output.sort((a, b) => `${a.arquivo}:${a.linha}`.localeCompare(`${b.arquivo}:${b.linha}`));
}


export function withoutGuard(produtoresFound: Producer[]): Producer[] {
  return produtoresFound.filter((p) => !p.temGuarda);
}

const DESCRIPTION = (p: Producer) => `${p.arquivo}:${p.linha} — ${p.trecho}`;

describe("Czech commitment notice producer anonymization", () => {
  const reais = producers(watchedSources());

  it("the probe sees the producers that exist (without this, the green would be empty)", () => {
    expect(reais.length, "a sonda não reconheceu produtor nenhum").toBeGreaterThanOrEqual(2);
    expect(reais.map((p) => p.arquivo)).toEqual(
      expect.arrayContaining(["lib/followup/engine.ts", "lib/followup/turn-bridge.ts"]),
    );

    expect(reais.some((p) => p.trecho.includes("insert into"))).toBe(true);
    expect(reais.some((p) => p.trecho.includes(".from("))).toBe(true);
  });

  it("⭐ none of them write without checking `is_anonymized`", () => {
    const soltos = withoutGuard(reais);
    expect(soltos.map(DESCRIPTION), "aviso de compromisso escrito sem olhar se o contato é anonimizado").toEqual([]);
  });

  it("⭐ positive control: a producer without a guard FAILS", () => {
    const sources = new Map<string, string>([
      [
        "lib/fixture/sem-guarda.ts",
        `async function abrir(admin: Admin) {
           await admin.from("agent_inbox_items").insert({
             organization_id: org,
             kind: "appointment_recovery_review",
             ref_kind: "appointment",
             ref_id: compromisso,
           });
         }`,
      ],
    ]);

    const achados = producers(sources);

    expect(achados).toHaveLength(1);
    expect(withoutGuard(achados)).toHaveLength(1);
  });

  it("⭐ negative control: the same producer WITH guard passes", () => {
    const sources = new Map<string, string>([
      [
        "lib/fixture/com-guarda.ts",
        `async function abrir(admin: Admin) {
           const contato = await admin.from("contacts").select("is_anonymized").eq("id", contatoId).maybeSingle();
           if (contato.is_anonymized) return;
           await admin.from("agent_inbox_items").insert({
             kind: "appointment_recovery_review",
             ref_kind: "appointment",
             ref_id: compromisso,
           });
         }`,
      ],
    ]);

    const achados = producers(sources);

    expect(achados).toHaveLength(1);
    expect(withoutGuard(achados)).toEqual([]);
  });

  it("producer of another `ref_kind` is not charged — the obligation is linked to the commitment", () => {
    const sources = new Map<string, string>([
      [
        "lib/fixture/outro-ref-kind.ts",
        `async function abrir(admin: Admin) {
           await admin.from("agent_inbox_items").insert({
             kind: "followup_dead",
             ref_kind: "followup_enrollment",
             ref_id: matricula,
           });
         }`,
      ],
    ]);

    expect(producers(sources)).toEqual([]);
  });
});
