import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));

import { lerPosicaoDeEntrada } from "./posicao-de-entrada";

function admin(response: { data: unknown; error: { message: string } | null }) {
  const b = {
    select: () => b,
    eq: () => b,
    order: (_c: string, o: { ascending: boolean }) => {
      expect(o.ascending).toBe(true);
      return b;
    },
    limit: () => b,
    maybeSingle: async () => response,
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { from: () => b } as any;
}

describe("lerPosicaoDeEntrada (#3461)", () => {
  it("one step above first card; 1000 in empty stage", async () => {
    expect(await lerPosicaoDeEntrada(admin({ data: { position_in_stage: "2000" }, error: null }), "o", "s")).toBe(1000);
    expect(await lerPosicaoDeEntrada(admin({ data: null, error: null }), "o", "s")).toBe(1000);
  });

  it("failed read returns null: caller moves without position", async () => {
    expect(await lerPosicaoDeEntrada(admin({ data: null, error: { message: "x" } }), "o", "s")).toBeNull();
  });
});
