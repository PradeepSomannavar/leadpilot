import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { arquivosDeCodigo, caminhoRelativo } from "./helpers/varrer-codigo";

const ALLOWED: Record<string, string> = {
  "lib/database.types.ts": "tipos gerados do schema; a tabela ainda existe como histórico",
  "lib/ai/log-invocation.ts": "o docblock explica a migração de tabela; o insert é em llm_calls",
  "lib/ai/usage/aggregate.ts": "o comentário descreve a origem histórica do shape agregado",
  "app/api/v1/ai/usage/route.ts": "o comentário registra POR QUE a rota parou de somar as duas",
  "scripts/qa-wave-10.ts": "script de QA histórico, fora do caminho de produção",
};


const QUERY = /\.from\(\s*["'`]ai_invocations["'`]\s*\)/;

describe("AI telemetry has just one table", () => {
  const files = arquivosDeCodigo(["app", "lib", "workers", "components", "hooks", "scripts"]).map(
    (absoluto) => ({
      caminho: caminhoRelativo(absoluto),
      conteudo: readFileSync(absoluto, "utf8"),
    }),
  );

  it("the scan sees the code (positive control)", () => {


    expect(files.length).toBeGreaterThan(200);
    expect(files.some((a) => a.caminho === "lib/ai/log-invocation.ts")).toBe(true);
  });

  it("no one queries ai_invocations outside the allowlist", () => {
    const infratores = files
      .filter((a) => QUERY.test(a.conteudo))
      .map((a) => a.caminho)
      .filter((path) => !(path in ALLOWED));

    expect(
      infratores,
      "Estes arquivos consultam `ai_invocations`, que desde a migration 0130 não tem NENHUM escritor:\n" +
        `${infratores.join("\n")}\n\n` +
        "O número lido dali congela e vira zero conforme a janela anda — com o dinheiro saindo.\n" +
        "Use `llm_calls` (colunas input_tokens/output_tokens/cost_cents/purpose), ou acrescente o\n" +
        "arquivo à allowlist deste teste COM a razão escrita.",
    ).toEqual([]);
  });

  it("the allowlist does not store dead entries", () => {


    const nonExistent = Object.keys(ALLOWED).filter(
      (path) => !files.some((a) => a.caminho === path),
    );
    expect(nonExistent, `entradas da allowlist apontando para arquivo que não existe mais`).toEqual([]);
  });

  it("log-invocation writes to llm_calls, not the deprecated table", () => {
    const source = readFileSync(join(process.cwd(), "lib", "ai", "log-invocation.ts"), "utf8");
    expect(source).toContain('.from("llm_calls")');
    expect(QUERY.test(source)).toBe(false);
  });
});
