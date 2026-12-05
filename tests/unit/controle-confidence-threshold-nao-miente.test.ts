import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";


import { arquivosDeCodigo, caminhoRelativo, RAIZ_DO_REPO } from "./helpers/varrer-codigo";



const NEEDLE = ["confidence", "_threshold"].join("");
const LABEL_MORTO = "Confidence threshold";
const PROMISE_MORTA = "escala para humano";


const RAIZES = ["lib", "components", "app", "workers", "scripts", "hooks"] as const;

const EDITOR = path.join(RAIZ_DO_REPO, "components", "ai", "AgentEditor.tsx");
const SCHEMA = path.join(RAIZ_DO_REPO, "lib", "ai", "guardrails-schema.ts");
const WORKER = path.join(RAIZ_DO_REPO, "workers", "ai-response-worker.ts");

function whereAppears(needle: string): string[] {
  return arquivosDeCodigo(RAIZES)
    .filter((file) => readFileSync(file, "utf8").includes(needle))
    .map(caminhoRelativo);
}

function read(pathLocal: string): string {
  return readFileSync(pathLocal, "utf8");
}

describe("scan sees code (instrument control)", () => {
  it("finds the editor, the schema and the worker — and finds the needle when it exists", () => {
    const sources = arquivosDeCodigo(RAIZES);
    expect(
      sources.length,
      "varredura devolveu poucos arquivos — instrumento morto?",
    ).toBeGreaterThan(200);
    const relativos = new Set(sources.map(caminhoRelativo));
    expect(relativos).toContain("components/ai/AgentEditor.tsx");
    expect(relativos).toContain("lib/ai/guardrails-schema.ts");
    expect(relativos).toContain("workers/ai-response-worker.ts");



    expect(`config: { ${NEEDLE}: 0 }`.includes(NEEDLE)).toBe(true);

    const live = whereAppears(["rag", "_similarity_threshold"].join(""));
    expect(live, "a varredura não acha nem uma chave que está no produto").toContain(
      "components/ai/AgentEditor.tsx",
    );
    expect(live).toContain("lib/ai/guardrails-schema.ts");
  });
});

describe("the Confidence threshold control disappeared from the code that the product executes", () => {
  it("no production code or script reads or writes the key", () => {
    expect(
      whereAppears(NEEDLE),
      "referência órfã: a chave não tem mais formulário nem leitor vivo — " +
        "quem a lê agora lê uma configuração que ninguém consegue configurar",
    ).toEqual([]);
  });

  it("the editor does not offer the field or label in English", () => {
    const editor = read(EDITOR);
    expect(editor).not.toContain(NEEDLE);
    expect(editor).not.toContain(LABEL_MORTO);
  });

  it("the form schema does not declare the key (neither defaults nor patch)", () => {
    expect(read(SCHEMA)).not.toContain(NEEDLE);
  });

  it("the RAG tab no longer promises to scale to human", () => {


    expect(read(EDITOR)).not.toContain(PROMISE_MORTA);
  });
});

describe("what had to continue, continues", () => {

  it("the legacy worker maintains the skip which prevents orphan submission", () => {
    const worker = read(WORKER);
    expect(worker).toContain("if (!isEligibleForLegacyWorker(ctx.agent))");
    expect(worker).toContain("legacy_recovery_required");

    expect(worker).toContain("checkG3({");
  });
});
