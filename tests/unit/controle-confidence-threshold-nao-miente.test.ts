import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";


import { arquivosDeCodigo, caminhoRelativo, RAIZ_DO_REPO } from "./helpers/varrer-codigo";

/** A agulha é montada em pedaços: ESTE arquivo tem de poder nomear o que
 * proíbe sem passar a ser ele próprio uma referência que a varredura encontre. */
const AGULHA = ["confidence", "_threshold"].join("");
const ROTULO_MORTO = "Confidence threshold";
const PROMESSA_MORTA = "escala para humano";

/** Código que o produto EXECUTA — `arquivosDeCodigo` já descarta `.test.`. */
const RAIZES = ["lib", "components", "app", "workers", "scripts", "hooks"] as const;

const EDITOR = path.join(RAIZ_DO_REPO, "components", "ai", "AgentEditor.tsx");
const SCHEMA = path.join(RAIZ_DO_REPO, "lib", "ai", "guardrails-schema.ts");
const WORKER = path.join(RAIZ_DO_REPO, "workers", "ai-response-worker.ts");

function ondeAparece(agulha: string): string[] {
  return arquivosDeCodigo(RAIZES)
    .filter((arquivo) => readFileSync(arquivo, "utf8").includes(agulha))
    .map(caminhoRelativo);
}

function ler(caminho: string): string {
  return readFileSync(caminho, "utf8");
}

describe("a varredura enxerga o código (controle do instrumento)", () => {
  it("acha o editor, o schema e o worker — e acha a agulha quando ela existe", () => {
    const fontes = arquivosDeCodigo(RAIZES);
    expect(
      fontes.length,
      "varredura devolveu poucos arquivos — instrumento morto?",
    ).toBeGreaterThan(200);
    const relativos = new Set(fontes.map(caminhoRelativo));
    expect(relativos).toContain("components/ai/AgentEditor.tsx");
    expect(relativos).toContain("lib/ai/guardrails-schema.ts");
    expect(relativos).toContain("workers/ai-response-worker.ts");

    // Sem isto, uma agulha mal montada passaria a afirmar ausência sem nunca
    // ter sido capaz de achar a presença.
    expect(`config: { ${AGULHA}: 0 }`.includes(AGULHA)).toBe(true);

    const vivas = ondeAparece(["rag", "_similarity_threshold"].join(""));
    expect(vivas, "a varredura não acha nem uma chave que está no produto").toContain(
      "components/ai/AgentEditor.tsx",
    );
    expect(vivas).toContain("lib/ai/guardrails-schema.ts");
  });
});

describe("o controle Confidence threshold sumiu do código que o produto executa", () => {
  it("nenhum código de produção nem script lê ou escreve a chave", () => {
    expect(
      ondeAparece(AGULHA),
      "referência órfã: a chave não tem mais formulário nem leitor vivo — " +
        "quem a lê agora lê uma configuração que ninguém consegue configurar",
    ).toEqual([]);
  });

  it("o editor não oferece o campo nem o rótulo em inglês", () => {
    const editor = ler(EDITOR);
    expect(editor).not.toContain(AGULHA);
    expect(editor).not.toContain(ROTULO_MORTO);
  });

  it("o schema do formulário não declara a chave (nem defaults, nem patch)", () => {
    expect(ler(SCHEMA)).not.toContain(AGULHA);
  });

  it("a aba RAG não promete mais escalar para humano", () => {
    // O rótulo some, mas a PROMESSA é o que engana: é ela que fica se alguém
    // apagar só o input e deixar a frase de ajuda.
    expect(ler(EDITOR)).not.toContain(PROMESSA_MORTA);
  });
});

describe("o que tinha de continuar, continua", () => {

  it("o worker legado mantém o skip que impede o envio órfão", () => {
    const worker = ler(WORKER);
    expect(worker).toContain("if (!elegivelParaWorkerLegado(ctx.agent))");
    expect(worker).toContain("legacy_recovery_required");
    // E o G3 continua existindo como gate — só sem ler uma chave fantasma.
    expect(worker).toContain("checkG3({");
  });
});
