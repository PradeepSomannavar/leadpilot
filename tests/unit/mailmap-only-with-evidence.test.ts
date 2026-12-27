import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";



const PATH = resolve(process.cwd(), ".mailmap");


function isMapping(row: string): boolean {
  const t = row.trim();
  return t !== "" && !t.startsWith("#") && t.includes("<");
}

describe(".mailmap — no identity enters without written proof", () => {
  it("the file exists", () => {
    expect(existsSync(PATH), `.mailmap não encontrado em ${PATH}`).toBe(true);
  });

  const rows = existsSync(PATH)
    ? readFileSync(PATH, "utf8").split("\n")
    : [];

  it("every mapping line has a comment just above", () => {


    expect(
      rows.filter(isMapping).length,
      "nenhum mapeamento lido: o arquivo sumiu ou o caminho está errado. O piso\n" +
      "é contra o VÁCUO (gate que passa por não enxergar), não uma contagem exata:\n" +
      "remover um mapeamento legítimo não deve reprovar por si só.",
    ).toBeGreaterThanOrEqual(3);
    const orfas: string[] = [];
    rows.forEach((row, i) => {
      if (!isMapping(row)) return;


      let j = i - 1;
      while (j >= 0 && isMapping(rows[j]!)) j--;
      if (j < 0 || !rows[j]!.trim().startsWith("#")) orfas.push(row.trim());
    });
    expect(
      orfas,
      `mapeamento sem comentário de prova acima — quem mapeia diz de onde tirou:\n  ${orfas.join("\n  ")}`,
    ).toEqual([]);
  });

  it("the comment above each mapping names the proof (PR or API)", () => {
    const withoutProof: string[] = [];
    rows.forEach((row, i) => {
      if (!isMapping(row)) return;

      const comment: string[] = [];
      let j = i - 1;
      while (j >= 0 && (isMapping(rows[j]!) || rows[j]!.trim().startsWith("#"))) {
        if (rows[j]!.trim().startsWith("#")) comment.unshift(rows[j]!);
        j--;
      }
      const text = comment.join("\n");
      if (!/#\d{2,}/.test(text) && !/\bAPI\b/.test(text)) withoutProof.push(row.trim());
    });
    expect(
      withoutProof,
      `mapeamento cujo comentário não cita PR nem API — de onde saiu?:\n  ${withoutProof.join("\n  ")}`,
    ).toEqual([]);
  });

  it("mapping under AGUARDANDO block does not enter due to carelessness", () => {
    const presos: string[] = [];
    rows.forEach((row, i) => {
      if (!isMapping(row)) return;
      const comment: string[] = [];
      let j = i - 1;
      while (j >= 0 && (isMapping(rows[j]!) || rows[j]!.trim().startsWith("#"))) {
        if (rows[j]!.trim().startsWith("#")) comment.unshift(rows[j]!);
        j--;
      }
      if (/AGUARDANDO/.test(comment.join("\n"))) presos.push(row.trim());
    });
    expect(
      presos,
      "mapeamento sob um bloco marcado AGUARDANDO — a confirmação chegou? então\n" +
        `tire a marca junto, no mesmo commit:\n  ${presos.join("\n  ")}`,
    ).toEqual([]);
  });

  it("no identity maps to two different canonicals", () => {
    const destination = new Map<string, string>();
    const conflicts: string[] = [];
    for (const row of rows.filter(isMapping)) {
      const emails = [...row.matchAll(/<([^>]+)>/g)].map((m) => m[1]!);
      if (emails.length < 2) continue;
      const canonical = emails[0]!;
      for (const old of emails.slice(1)) {
        const alreadyHas = destination.get(old);
        if (alreadyHas && alreadyHas !== canonical) conflicts.push(`${old}: ${alreadyHas} e ${canonical}`);
        destination.set(old, canonical);
      }
    }
    expect(conflicts, `a mesma identidade apontando para duas pessoas:\n  ${conflicts.join("\n  ")}`).toEqual([]);
  });
});
