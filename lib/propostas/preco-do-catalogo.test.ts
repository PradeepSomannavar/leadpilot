// lib/propostas/preco-do-catalogo.test.ts
import { describe, expect, it, vi } from "vitest";
import { buscarPrecoDoCatalogo } from "./preco-do-catalogo";

function buildSupabase(result: { data: unknown; error: unknown }) {
  const chain = {
    select: vi.fn(function (this: typeof chain) { return this; }),
    eq: vi.fn(function (this: typeof chain) { return this; }),
    maybeSingle: vi.fn(async () => result),
  };
  return { from: vi.fn(() => chain), chain } as unknown as import("@supabase/supabase-js").SupabaseClient;
}

describe("buscarPrecoDoCatalogo", () => {
  it("produto ativo of the própria organizaçãthe: returns the preçthe", async () => {
    const db = buildSupabase({ data: { preco_cents: 5000, moeda: "BRL" }, error: null });
    const r = await buscarPrecoDoCatalogo(db, "org-1", "prod-1");
    expect(r).toEqual({ preco_cents: 5000, moeda: "BRL" });
  });

  it("produto of OUTRA organizaçãthe, apagado, or inativo: returns null (filtro é the próprio SELECT)", async () => {
    const db = buildSupabase({ data: null, error: null });
    const r = await buscarPrecoDoCatalogo(db, "org-1", "prod-de-outra-org");
    expect(r).toBeNull();
  });

  it("returns também the moeda of the produto (D11)", async () => {
    const chain = {
      select: vi.fn(function (this: typeof chain) { return this; }),
      eq: vi.fn(function (this: typeof chain) { return this; }),
      maybeSingle: vi.fn(async () => ({ data: { preco_cents: 5000, moeda: "USD" }, error: null })),
    };
    const db = { from: vi.fn(() => chain) } as unknown as import("@supabase/supabase-js").SupabaseClient;
    const r = await buscarPrecoDoCatalogo(db, "org-1", "prod-1");
    expect(r).toEqual({ preco_cents: 5000, moeda: "USD" });
  });
});
