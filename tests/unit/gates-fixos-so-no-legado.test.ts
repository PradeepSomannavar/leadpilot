import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const TRIGGERS = "lib/ai/handoff/triggers";
const REGEX = "lib/ai/handoff/regex";
const WORKER_LEGACY = "workers/ai-response-worker.ts";


const ONLY_IN_LEGACY: Record<string, string> = {
  checkG1: "o engine tem a própria detecção de pedido de pessoa (detectHumanHandoffRequest)",
  checkG3:
    "limiar de similaridade do RAG do worker legado; sem chamada no engine (equivalente lá não medido)",
  checkG4Legal:
    "o engine não tem passagem fixa por assunto jurídico; quem decide é o modelo (request_human_handoff)",
  checkG4Stage: "etapa `requires_human`: lida só pelo worker legado (o engine não lê a coluna)",
};

const REGEX_OF_GATES = ["G1_REGEX", "G4_LEGAL_REGEX"];

function filesVersionados(...patterns: string[]): string[] {
  return execFileSync("git", ["ls-files", "--", ...patterns], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
}


function imported(file: string, text: string, module: string): string[] {
  const names: string[] = [];
  const resolve = (spec: string) =>
    spec.startsWith("@/")
      ? spec.slice(2)
      : spec.startsWith(".")
        ? normalize(join(dirname(file), spec))
        : spec;
  for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    if (resolve(m[2]!) !== module) continue;
    for (const n of m[1]!.split(",")) {
      const name = n
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/)[0]!;
      if (name) names.push(name);
    }
  }
  for (const m of text.matchAll(
    /(?:import\s+\*\s+as\s+\w+\s+from|import\s*\()\s*["']([^"']+)["']/g,
  )) {
    if (resolve(m[1]!) === module) names.push("*");
  }
  return names;
}

const production = filesVersionados("*.ts", "*.tsx").filter(
  (f) => !/\.(test|spec)\.tsx?$/.test(f) && !f.startsWith("tests/"),
);
const texts = new Map(production.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));

function whoMatters(module: string, name: string): string[] {
  return production.filter((f) => {
    const n = imported(f, texts.get(f)!, module);
    return n.includes(name) || n.includes("*");
  });
}

describe("Fixed human pass-through gates only on the legacy worker", () => {
  const exported = [
    ...readFileSync(join(ROOT, `${TRIGGERS}.ts`), "utf8").matchAll(
      /^export\s+(?:async\s+)?function\s+(check\w+)/gm,
    ),
  ].map((m) => m[1]!);

  it("reads the triggers.ts gates (control: the probe finds some)", () => {
    expect(exported).toContain("checkG4Legal");
  });

  it("every exported gate is in SO_NO_LEGADO, and the list has no dead name", () => {
    expect([...exported].sort()).toEqual(Object.keys(ONLY_IN_LEGACY).sort());
  });

  it.each(Object.keys(ONLY_IN_LEGACY))("%s is only imported by the legacy worker", (gate) => {
    expect(
      whoMatters(TRIGGERS, gate),
      `${gate} passou a rodar fora do worker legado. Tire-o de SO_NO_LEGADO e corrija ` +
        "a skill (.agents/skills/deskcomm-new-customer/references/nichos.md), que diz que ele não vale para o agente publicado.",
    ).toEqual([WORKER_LEGACY]);
  });

  it.each(REGEX_OF_GATES)("%s is only imported by triggers.ts", (name) => {
    expect(whoMatters(REGEX, name)).toEqual([`${TRIGGERS}.ts`]);
  });

  it("skill paragraph that mentions legacy-only gate says that he is from legacy", () => {
    const names = [...Object.keys(ONLY_IN_LEGACY), ...REGEX_OF_GATES];
    const withoutLegacy: string[] = [];
    for (const file of filesVersionados(".agents/skills")) {
      if (!file.endsWith(".md")) continue;
      const paragraphs = readFileSync(join(ROOT, file), "utf8").split(/\n\s*\n/);
      for (const p of paragraphs) {
        const cited = names.find((n) => new RegExp(`\\b${n}\\b`).test(p));
        if (cited && !/legado/i.test(p)) withoutLegacy.push(`${file}: cita ${cited}`);
      }
    }
    expect(withoutLegacy).toEqual([]);
  });
});
