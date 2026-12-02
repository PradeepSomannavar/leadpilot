import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const WORKFLOW = path.join(ROOT, ".github", "workflows", "e2e.yml");
const DIR_SPECS = path.join(ROOT, "tests", "e2e");

function listDoWorkflow(yml: string, key: string): string[] {
  const re = new RegExp(`^\\s*${key}:\\s*>-\\s*\\n((?:\\s{8,}\\S.*\\n)+)`, "m");
  const m = re.exec(yml);
  if (m === null) return [];
  return m[1]!
    .split(/\s+/)
    .map((s) => s.trim())
    .filter((s) => s.endsWith(".spec.ts"));
}

const yml = readFileSync(WORKFLOW, "utf8");


const keysOfParts = [...yml.matchAll(/^ {6}(SPECS_PARTE_\d+):/gm)].map((m) => m[1]!);
const parts = new Map(keysOfParts.map((k) => [k, listDoWorkflow(yml, k)]));
const allParts = [...parts.values()].flat();
const part4 = parts.get("SPECS_PARTE_4") ?? [];
const outDoCi = listDoWorkflow(yml, "FORA_DO_CI");
const inDisk = readdirSync(DIR_SPECS)
  .filter((f) => f.endsWith(".spec.ts"))
  .sort();

describe("cobertura do e2e no CI", () => {
  it("the parser is alive — positive control before any conclusions", () => {
    expect(inDisk.length, "nenhuma spec no disco — o diretório mudou de lugar?").toBeGreaterThan(
      30,
    );
    expect(keysOfParts.length, "nenhuma SPECS_PARTE_N no workflow — o parser mudou?").toBeGreaterThan(1);
    for (const [key, list] of parts)
      expect(list.length, `${key} não foi lida do workflow`).toBeGreaterThan(0);
    expect(allParts.length, "as listas vieram curtas demais — parser pela metade?").toBeGreaterThan(30);
    expect(outDoCi.length, "FORA_DO_CI não foi lida do workflow").toBeGreaterThan(0);
  });

  it("part 4 only accepts fresh installation spec (closed list)", () => {
    const ALLOWED = ["vps-fresh-onboarding.spec.ts"];
    expect(
      part4.filter((f) => !ALLOWED.includes(f)),
      "spec que não é de instalação fresca entrou em SPECS_PARTE_4. O ambiente dela não " +
        "semeia credenciais nem fixtures, e qualquer dado criado ali quebra a premissa que a " +
        "`vps-fresh-onboarding` prova. Ponha numa SPECS_PARTE_N comum. Se a spec nova for MESMO " +
        "de instalação fresca, acrescente-a a PERMITIDAS aqui, com a razão escrita.\n",
    ).toEqual([]);


    expect(part4.length, "SPECS_PARTE_4 veio vazia — parser morto").toBeGreaterThan(0);
  });

  it("every declared list is invoked by the matrix (and vice versa)", () => {
    const m = /^\s*parte:\s*\[([^\]]+)\]/m.exec(yml);
    expect(m, "não achei a matrix `parte:` no workflow — o parser envelheceu").not.toBeNull();
    const inMatrix = m![1]!
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .sort();
    const declared = [...yml.matchAll(/^\s*SPECS_PARTE_(\d+):/gm)].map((x) => x[1]!).sort();
    expect(declared.length, "nenhuma SPECS_PARTE_N lida — parser morto").toBeGreaterThan(1);
    expect(
      inMatrix,
      "a matrix e as listas discordam: parte declarada que ninguém roda esconde specs; " +
        "parte na matrix sem lista faz o job morrer com `lista vazia`.",
    ).toEqual(declared);
  });

  it("the causal proof environment follows the causal spec (rebalancing does not separate them)", () => {
    const SPEC = "meta-lead-submitted-causal.spec.ts";
    const where = [...parts].filter(([, list]) => list.includes(SPEC)).map(([k]) => k);
    expect(where, `${SPEC} tem de estar em exatamente uma SPECS_PARTE_N`).toHaveLength(1);
    const n = where[0]!.replace("SPECS_PARTE_", "");
    const steps = yml.split(/\n {6}- /);
    for (const name of [
      "Isolar Graph e assinatura WAHA da parte causal",
      "Semear funil de nascimento para a prova causal",
    ]) {
      const step = steps.filter((p) => p.includes(`name: ${name}`));
      expect(step, `passo "${name}" sumiu do workflow — o parser envelheceu?`).toHaveLength(1);
      expect(step[0], `passo "${name}" não roda na parte da ${SPEC} (${n})`).toMatch(
        new RegExp(`if: matrix\\.parte == ${n}\\s*\\n`),
      );
    }
  });

  it("workflow lists only contain SPEC NAMES — loose words become filters in the runner", () => {
    const raw = (key: string): string[] => {
      const re = new RegExp(`^\\s*${key}:\\s*>-\\s*\\n((?:\\s{8,}\\S.*\\n)+)`, "m");
      const m = re.exec(yml);
      return m === null ? [] : m[1]!.split(/\s+/).map((t) => t.trim()).filter(Boolean);
    };
    for (const key of keysOfParts) {
      const tokens = raw(key);
      expect(tokens.length, `${key} não foi lida do workflow`).toBeGreaterThan(0);
      const intrusos = tokens.filter((t) => !t.endsWith(".spec.ts"));
      expect(
        intrusos,
        `${key} tem palavra que não é spec: o runner receberia isso como FILTRO. Comentário vai ACIMA da chave, nunca dentro do bloco.`,
      ).toEqual([]);
    }
  });

  it("every disk spec is in exactly one list", () => {
    const declared = [...allParts, ...outDoCi];
    const withoutList = inDisk.filter((f) => !declared.includes(f));
    expect(
      withoutList,
      "Spec no disco que não roda no CI nem está declarada como fora. Ponha em " +
        "uma SPECS_PARTE_N comum (se rodar sem WAHA/Redis/Resend), em SPECS_PARTE_4 (com " +
        "os serviços do job) ou em FORA_DO_CI com o " +
        "motivo escrito. Cobertura parcial silenciosa se lê como cobertura total.\n",
    ).toEqual([]);



    const duplicates = declared.filter((f, i) => declared.indexOf(f) !== i);
    expect(duplicates, "spec declarada em mais de uma lista").toEqual([]);
  });

  it("no list names spec that no longer exists", () => {
    const fantasmas = [...allParts, ...outDoCi].filter(
      (f) => !inDisk.includes(f),
    );
    expect(fantasmas, "lista do CI aponta para spec inexistente — renomeada ou apagada").toEqual(
      [],
    );
  });

  it("the lists are actually passed to Playwright", () => {
    const partsDeclared = [...yml.matchAll(/^ {6}(SPECS_PARTE_\d+):/gm)].map((m) => m[1]!);
    expect(
      partsDeclared.length,
      "nenhuma SPECS_PARTE_N no workflow — o parser mudou?",
    ).toBeGreaterThan(1);
    for (const part of partsDeclared)
      expect(yml, `${part} não alimenta a variável que roda`).toMatch(
        new RegExp(`LISTA="\\$${part}"`),
      );
    expect(yml, "a lista escolhida não é passada ao Playwright").toMatch(
      /playwright test --workers=1 \$LISTA/,
    );
    const sumDoSummary = /RODOU=\$\(\s*\{([^}]*)\}/.exec(yml)?.[1] ?? "";
    expect(sumDoSummary, "não achei a soma `RODOU=$( { ... }` no workflow").not.toBe("");
    for (const part of partsDeclared)
      expect(
        sumDoSummary,
        `${part} não entra na contagem de cobertura do job agregador — o summary vai acusar ` +
          "divergência entre listas e disco, ou pior, deixar de acusar uma spec que não roda",
      ).toContain(part);


    expect(yml).not.toMatch(/playwright test[^\n]*\$FORA_DO_CI/);
    expect(yml).not.toMatch(/LISTA="\$FORA_DO_CI"/);
  });
});
