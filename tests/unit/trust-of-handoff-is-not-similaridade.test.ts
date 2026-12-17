import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { checkG3 } from "@/lib/ai/handoff/triggers";

const TEXT_SAFE = "Bom dia! Nosso horário de atendimento é das 9h às 18h.";
const TEXT_INSECURE = "Não tenho certeza, preciso verificar isso com a equipe.";

describe("G3 — absent trust is not low trust", () => {
  it("answer WITHOUT citation and without uncertainty marker NOT scale", () => {
    expect(
      checkG3({ confidence: null, outputText: TEXT_SAFE, threshold: 0.5 }),
      "sem citação não há medição de similaridade — escalar aqui é o defeito",
    ).toBe(false);
  });

  it("answer WITHOUT quote BUT with scale uncertainty marker", () => {
    expect(
      checkG3({ confidence: null, outputText: TEXT_INSECURE, threshold: 0.5 }),
      "o outro braço do gate continua vivo: o texto ainda denuncia insegurança",
    ).toBe(true);
  });

  it("LOW similarity citation keeps climbing", () => {
    expect(
      checkG3({ confidence: 0.2, outputText: TEXT_SAFE, threshold: 0.5 }),
      "quando HÁ medição e ela é ruim, o sinal é legítimo e não pode ter sido desligado",
    ).toBe(true);
  });

  it("HIGH similarity citation does not scale", () => {
    expect(checkG3({ confidence: 0.9, outputText: TEXT_SAFE, threshold: 0.5 })).toBe(false);
  });

  it("hesitant text scales EVEN with high similarity", () => {
    expect(checkG3({ confidence: 0.95, outputText: TEXT_INSECURE, threshold: 0.5 })).toBe(true);
  });

  it("worker does not convert missing quote to zero", () => {
    const source = readFileSync(
      path.join(process.cwd(), "workers/ai-response-worker.ts"),
      "utf8",
    );
    const assignment = source
      .split("\n")
      .find((l) => l.includes("citations[0]") && l.includes("similarity"));

    expect(assignment, "a atribuição da confiança sumiu — este teste perdeu o alvo").toBeDefined();
    expect(
      assignment,
      "`?? 0` aqui reintroduz o defeito: ausência de medição vira a pior nota possível",
    ).not.toMatch(/\?\?\s*0/);
  });
});

describe("the entire class: lack of measurement does not become zero in AI paths", () => {
  const DIRETORIOS = ["lib/ai", "lib/agent-engine", "workers", "app/api/v1/ai", "hooks/ai", "app/app/ai"];
  const VOCABULARY = /(confidence|confianca|confiança|similarity|similaridade|probability|probabilidade|score)/i;
  const INVENTS_ZERO = /\?\?\s*0(?![0-9.])/;

  const isComment = (row: string): boolean => /^\s*(\/\/|\*|\/\*)/.test(row);

  function filesOf(dir: string): string[] {
    const root = path.join(process.cwd(), dir);
    if (!existsSync(root)) return [];
    const achados: string[] = [];
    for (const entry of readdirSync(root, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) continue;
      achados.push(path.join(entry.parentPath ?? root, entry.name));
    }
    return achados;
  }

  const files = DIRETORIOS.flatMap(filesOf);

  it("the scan sees the files (positive control)", () => {


    expect(files.length, "a varredura não encontrou arquivo nenhum — sonda morta").toBeGreaterThan(50);
    expect(
      files.some((f) => f.replaceAll("\\", "/").endsWith("workers/ai-response-worker.ts")),
      "o arquivo que originou esta cerca precisa estar no conjunto varrido",
    ).toBe(true);
  });

  it("no AI path converts absent trust to zero", () => {
    const infratores: string[] = [];
    for (const file of files) {
      const rows = readFileSync(file, "utf8").split("\n");
      rows.forEach((row, i) => {
        if (!isComment(row) && VOCABULARY.test(row) && INVENTS_ZERO.test(row)) {
          infratores.push(`${path.relative(process.cwd(), file)}:${i + 1}  ${row.trim()}`);
        }
      });
    }
    expect(
      infratores,
      "`?? 0` sobre confiança/score inventa medição onde não houve — use `?? null` " +
        "(doutrina em lib/kanban/card-state.ts). Se o zero for legítimo aqui, " +
        "escreva o porquê na linha e ajuste esta cerca conscientemente.",
    ).toEqual([]);
  });
});
