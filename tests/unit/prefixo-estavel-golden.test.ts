import { jsonSchema, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { serializeStablePrefix, stablePrefixHash } from "@/lib/agent-engine/edge/llm/stable-prefix";


function insumoGolden() {
  return {
    system: "Você atende a Loja Exemplo. Responda em português, com frases curtas.",
    tools: {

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
const SIZE_GOLDEN = 532;

describe("stable prefix — byte-by-byte characterization", () => {
  it("the hash of the fixed input is the literal captured in the intact module", async () => {
    expect(await stablePrefixHash(insumoGolden())).toBe(HASH_GOLDEN);
  });

  it("the serialization size is the literal captured in the intact module", async () => {
    expect((await serializeStablePrefix(insumoGolden())).length).toBe(SIZE_GOLDEN);
  });

  it("two builds of the same input give the same hash", async () => {
    expect(await stablePrefixHash(insumoGolden())).toBe(await stablePrefixHash(insumoGolden()));
  });
});
