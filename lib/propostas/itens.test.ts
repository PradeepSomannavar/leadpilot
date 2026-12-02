// lib/propostas/itens.test.ts
import { describe, expect, it, vi } from "vitest";
import { resolverItensDaProposta } from "./itens";

function buildSupabase(priceOfCatalog: number | null, currencyOfCatalog = "BRL") {
  const chain = {
    select: vi.fn(function (this: typeof chain) { return this; }),
    eq: vi.fn(function (this: typeof chain) { return this; }),
    maybeSingle: vi.fn(async () => (
      priceOfCatalog === null ? { data: null, error: null } : { data: { preco_cents: priceOfCatalog, moeda: currencyOfCatalog }, error: null }
    )),
  };
  return { from: vi.fn(() => chain) } as unknown as import("@supabase/supabase-js").SupabaseClient;
}

const itemManual = (over: Record<string, unknown> = {}) => ({
  product_id: null, descricao: "Item manual", quantidade: 1,
  preco_unitario_cents: 1500, desconto_cents: 0, position: 1000, ...over,
});
const itemOfCatalog = (over: Record<string, unknown> = {}) => ({
  product_id: "prod-1", descricao: "Ignorado — preço vem do catálogo", quantidade: 1,

  preco_unitario_cents: 999999, desconto_cents: 0, position: 2000, ...over,
});

describe("resolverItensDaProposta", () => {
  it("item manual (without product_id): mantém the preçthe of the input", async () => {
    const db = buildSupabase(null);
    const r = await resolverItensDaProposta(db, "org-1", [itemManual()], "BRL");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.itens[0]?.preco_unitario_cents).toBe(1500);
      expect(r.pricingStatus).toBe("manual");
      expect(r.totalCents).toBe(1500);
    }
  });

  it("item with product_id: preçthe vem of the catálogo, NEVER of the that the cliente mandou", async () => {
    const db = buildSupabase(2500);
    const r = await resolverItensDaProposta(db, "org-1", [itemOfCatalog()], "BRL");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.itens[0]?.preco_unitario_cents).toBe(2500);
      expect(r.pricingStatus).toBe("catalog");
      expect(r.totalCents).toBe(2500);
    }
  });

  it("product_id that nãthe resolve in the organizaçãthe (outra org, apagado, inativo): item inteiro recusado", async () => {
    const db = buildSupabase(null);
    const r = await resolverItensDaProposta(db, "org-1", [itemOfCatalog()], "BRL");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toContain("Product for item \"Ignorado — preço vem do catálogo\" not found in this organization's catalog.");
  });

  it("item without product_id and without preçthe: aceito how 'the definir' (missing)", async () => {
    const db = buildSupabase(null);
    const r = await resolverItensDaProposta(db, "org-1", [itemManual({ preco_unitario_cents: null })], "BRL");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.itens[0]?.preco_unitario_cents).toBeNull();
      expect(r.pricingStatus).toBe("missing");
      expect(r.totalCents).toBe(0);
    }
  });

  it("lista vazia: ok, pricing_status missing, total zero", async () => {
    const db = buildSupabase(null);
    const r = await resolverItensDaProposta(db, "org-1", [], "BRL");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.itens).toEqual([]);
      expect(r.pricingStatus).toBe("missing");
      expect(r.totalCents).toBe(0);
    }
  });

  it("item of catálogo in moeda DIFERENTE of the proposta: recusado with message clara (D11)", async () => {
    const db = buildSupabase(5000, "USD");
    const r = await resolverItensDaProposta(db, "org-1", [itemOfCatalog()], "BRL");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toContain("Product for item \"Ignorado — preço vem do catálogo\" is in currency USD, but this proposal is in");
  });

  it("item of catálogo in the MESMA moeda of the proposta: aceito normalmente", async () => {
    const db = buildSupabase(5000, "BRL");
    const r = await resolverItensDaProposta(db, "org-1", [itemOfCatalog()], "BRL");
    expect(r.ok).toBe(true);
  });
});
