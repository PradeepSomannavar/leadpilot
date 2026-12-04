import { describe, expect, it } from "vitest";

import {
  aiAccessUpdateSchema,
  lerModoDeAcessoDaIa,
  lerNumerosDeTeste,
  metadataInicialDoCanal,
  numeroPodeTestar,
} from "./pre-go-live";

describe("channel pre-go-live", () => {
  it("every new channel starts closed without authorized numbers", () => {
    const metadata = metadataInicialDoCanal();
    expect(lerModoDeAcessoDaIa(metadata)).toBe("pre_go_live");
    expect(lerNumerosDeTeste(metadata)).toEqual([]);
  });

  it("does not label a legacy allowlist as open service", () => {
    expect(lerModoDeAcessoDaIa({ ai_gate: "allowlist" })).toBe("allowlist");
    expect(lerModoDeAcessoDaIa({ ai_gate: "open" })).toBe("open");
    expect(lerModoDeAcessoDaIa({})).toBe("open");
  });

  it("normalizes, canonicalizes the Brazilian ninth digit and deduplicates", () => {
    const result = aiAccessUpdateSchema.parse({
      mode: "pre_go_live",
      test_phone_numbers: ["+55 (85) 98765-4321", "+5585987654321"],
    });
    expect(result.test_phone_numbers).toEqual(["+5585987654321"]);
  });

  it("rejects text that does not identify an E.164 phone", () => {
    const result = aiAccessUpdateSchema.safeParse({
      mode: "pre_go_live",
      test_phone_numbers: ["meu celular"],
    });
    expect(result.success).toBe(false);
  });

  it("reads tampered metadata while discarding only invalid items", () => {
    expect(
      lerNumerosDeTeste({ ai_test_phone_numbers: ["lixo", "+5511987654321", 42] }),
    ).toEqual(["+5511987654321"]);
  });

  it("recognizes the same Brazilian mobile with or without the ninth digit", () => {
    expect(numeroPodeTestar("+558587654321", ["+5585987654321"])).toBe(true);
    expect(numeroPodeTestar("+558587654321", ["+5585987654000"])).toBe(false);
    expect(numeroPodeTestar(null, ["+5585987654321"])).toBe(false);
  });
});
