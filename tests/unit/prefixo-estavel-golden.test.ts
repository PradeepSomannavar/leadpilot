import { jsonSchema, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { serializeStablePrefix, stablePrefixHash } from "@/lib/agent-engine/edge/llm/stable-prefix";

/** O insumo fixo. `composicao.test.ts` repete o MESMO, e o mesmo literal. */
function insumoGolden() {
  return {
    system: "Você atende a Loja Exemplo. Responda em português, com frases curtas.",
    tools: {
      // Fora de ordem de propósito: a serialização ordena por nome.
      salvar_nota: tool({
        description: "Salva uma nota sobre o lead.",
        inputSchema: z.object({ titulo: z.string(), corpo: z.string().max(500) }),
      }),
      buscar_produto: tool({
        description: "Busca um produto no catálogo.",
        inputSchema: jsonSchema({
          type: "object",
          properties: { termo: { type: "string" } },
          required: ["termo"],
          additionalProperties: false,
        }),
      }),
    },
  };
}

const HASH_GOLDEN = "18075b5218335a03ba6363128b064f0898f150135e910f6aa6cd283e5bc318a4";
const TAMANHO_GOLDEN = 532;

describe("prefixo estável — caracterização byte a byte", () => {
  it("o hash do insumo fixo é o literal capturado no módulo intacto", async () => {
    expect(await stablePrefixHash(insumoGolden())).toBe(HASH_GOLDEN);
  });

  it("o tamanho da serialização é o literal capturado no módulo intacto", async () => {
    expect((await serializeStablePrefix(insumoGolden())).length).toBe(TAMANHO_GOLDEN);
  });

  it("dois builds do mesmo insumo dão o mesmo hash", async () => {
    expect(await stablePrefixHash(insumoGolden())).toBe(await stablePrefixHash(insumoGolden()));
  });
});
