import { describe, expect, it } from "vitest";
import { IDS_POR_LOTE, buscaEmLotes } from "./em-lotes";

const ids = (n: number) => Array.from({ length: n }, (_, i) => `id-${i}`);

describe("Fetch in batches", () => {
  it("An empty list performs no queries", async () => {
    let calls = 0;
    const r = await buscaEmLotes([], async () => {
      calls++;
      return { data: [], error: null };
    });
    expect(r).toEqual({ data: [], error: null });
    expect(calls).toBe(0);
  });

  it("Every batch stays within its cap and all IDs arrive in order", async () => {
    const seenItems: string[][] = [];
    const r = await buscaEmLotes(ids(415), async (batch) => {
      seenItems.push(batch);
      return { data: batch, error: null };
    });
    expect(seenItems.every((l) => l.length <= IDS_POR_LOTE)).toBe(true);
    expect(seenItems).toHaveLength(Math.ceil(415 / IDS_POR_LOTE));
    expect(r.data).toEqual(ids(415));
    expect(r.error).toBeNull();
  });

  it("With byte budgets, encoded URL size determines batches rather than count", async () => {
    const long = Array.from({ length: 300 }, (_, i) => `false_5511900000001@s.whatsapp.net_3A${i}${"F".repeat(34)}`);
    const seenItemsLocal: string[][] = [];
    const r = await buscaEmLotes(
      long,
      async (batchLocal) => {
        seenItemsLocal.push(batchLocal);
        return { data: batchLocal, error: null };
      },
      { bytesPorLote: 2000 },
    );
    expect(seenItemsLocal.length).toBeGreaterThan(1);
    for (const l of seenItemsLocal) {
      expect(l.length).toBeLessThanOrEqual(IDS_POR_LOTE);
      expect(l.map((x) => encodeURIComponent(`"${x}",`).length).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(2000);
    }
    expect(r.data).toEqual(long);
  });

  it("Any batch error fails the whole request instead of returning partial results", async () => {
    const r = await buscaEmLotes(ids(250), async (batchLocal2) =>
      batchLocal2[0] === `id-${IDS_POR_LOTE}`
        ? { data: null, error: { message: "fetch failed" } }
        : { data: batchLocal2, error: null },
    );
    expect(r).toEqual({ data: [], error: { message: "fetch failed" } });
  });
});
