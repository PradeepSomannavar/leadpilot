import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";
import {
  auditarSites,
  INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN,
  LIMITE_TENTATIVAS,
} from "@/lib/prospecting/site-fetch";
import { enriquecerSitesPendentes } from "@/lib/prospecting/site-enrich";

vi.mock("@/lib/prospecting/site-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/prospecting/site-fetch")>()),
  auditarSites: vi.fn(),
}));

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(),
}));

const NOW = "2026-10-10T12:00:00.000Z";

function verdict(classValue: string) {
  return {
    ver: 1,
    classe: classValue,
    problemas: [],
    checklist: { tem: [], falta: [] },
    final_url: null,
    http_status: null,
    tempo_ms: 10,
    conteudo_resumo: null,
    pagespeed: null,
    verificado_em: NOW,
  };
}

function databaseFake(rows: Array<{ id: string; website: string }>, breaksUpdate = false) {
  const updates: Array<{ sql: string; params: unknown[] }> = [];
  const curas: Array<{ sql: string; params: unknown[] }> = [];
  const selects: Array<{ sql: string; params: unknown[] }> = [];
  return {
    updates,
    curas,
    selects,
    pool: {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes("from prospecting_candidates")) {
          if (sql.startsWith("select")) selects.push({ sql, params });
          return { rows: rows };
        }
        if (sql.startsWith("update prospecting_candidates")) {
          if (breaksUpdate) throw new Error("banco fora");


          const byCandidate = sql.includes(" and id = $2 ");
          (byCandidate ? updates : curas).push({ sql, params });
          return { rowCount: byCandidate ? 1 : 0 };
        }
        return { rows: [] };
      },
    } as never,
  };
}

describe("enriquecerSitesPendentes", () => {
  beforeEach(() => {
    vi.mocked(auditarSites).mockReset();
    vi.mocked(audit).mockReset();
  });

  it("gets rich, counts by class and audits once", async () => {
    vi.mocked(auditarSites).mockResolvedValue([verdict("site-ok"), verdict("agregador")] as never);
    const { pool, updates } = databaseFake([
      { id: "a", website: "https://a.com" },
      { id: "b", website: "https://instagram.com/x" },
    ]);
    const summary = await enriquecerSitesPendentes(pool, "org", "req", Date.now() + 60000);
    expect(summary).toEqual({ enriquecidos: 2, classes: { "site-ok": 1, agregador: 1 } });
    expect(updates).toHaveLength(2);
    expect(updates[0]!.sql).toContain("data || jsonb_build_object('site'");

    expect(vi.mocked(auditarSites)).toHaveBeenCalledWith(
      ["https://a.com", "https://instagram.com/x"],
      expect.any(String),
      6,
      expect.anything(),
      undefined,
      [0, 0],
    );
    expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ action: "prospecting.site_enriched" }),
    );
  });

  it("empty queue does not audit or search", async () => {
    const { pool } = databaseFake([]);
    const summary = await enriquecerSitesPendentes(pool, "org", "req", Date.now() + 60000);
    expect(summary).toEqual({ enriquecidos: 0, classes: {} });
    expect(vi.mocked(auditarSites)).not.toHaveBeenCalled();
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("Deadline missed, no search", async () => {
    const { pool } = databaseFake([{ id: "a", website: "https://a.com" }]);
    const summary = await enriquecerSitesPendentes(pool, "org", "req", Date.now() - 1);
    expect(summary).toEqual({ enriquecidos: 0, classes: {} });
    expect(vi.mocked(auditarSites)).not.toHaveBeenCalled();
  });

  it("failure by candidate does not drop the batch (fail-open)", async () => {
    vi.mocked(auditarSites).mockResolvedValue([verdict("site-ok")] as never);
    const { pool, updates } = databaseFake([{ id: "a", website: "https://a.com" }], true);
    const summary = await enriquecerSitesPendentes(pool, "org", "req", Date.now() + 60000);
    expect(summary).toEqual({ enriquecidos: 0, classes: {} });
    expect(updates).toHaveLength(0);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("case A: provisional only returns after the minimum interval (parameter, not number)", async () => {
    const { pool, selects } = databaseFake([]);
    await enriquecerSitesPendentes(pool, "org", "req", Date.now() + 60000, "camp-1");
    expect(selects).toHaveLength(1);
    const selection = selects[0]!;
    expect(selection.sql).toContain("verificado_em");
    expect(selection.sql).toContain("$4");

    expect(selection.sql).toContain("campaign_id = $5");
    expect(selection.params[3]).toBe(INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN);
    expect(selection.params[4]).toBe("camp-1");
  });

  it("case B: first attempt continues immediately (no time condition)", async () => {
    const { pool, selects } = databaseFake([]);
    await enriquecerSitesPendentes(pool, "org", "req", Date.now() + 60000);
    const sql = selects[0]!.sql;
    expect(sql).toContain("data->'site' is null");
    const [before, after] = sql.split("data->'site' is null");
    expect(before).not.toContain("verificado_em");
    expect(after).toContain("verificado_em");
  });

  it("case C: interval covers actual period, not 3 minutes", () => {
    expect(INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN).toBeGreaterThan(1);
    expect(INTERVALO_MINIMO_ENTRE_TENTATIVAS_MIN * (LIMITE_TENTATIVAS - 1)).toBeGreaterThanOrEqual(
      60,
    );
  });

  it("case D: no URL and no verdict wins 'no-site' in batch, no network", async () => {
    const { pool, curas } = databaseFake([]);
    vi.mocked(auditarSites).mockResolvedValue([] as never);
    await enriquecerSitesPendentes(pool, "org", "req", Date.now() + 60000, "camp-1");
    const cure = curas.find(
      (u) => u.sql.includes("data->'site' is null") && u.sql.includes("data || jsonb_build_object('site'"),
    );
    expect(cure, "sem o UPDATE puro, a linha sem URL fica eterna em A verificar").toBeDefined();
    expect(cure!.sql).toContain("nullif(trim(data->>'website'), '') is null");

    expect(cure!.sql).toContain("campaign_id = $2");
    expect(cure!.params[1]).toBe("camp-1");
  });

  it("case E: cure without network lines still appears in the summary", async () => {


    const updates: Array<{ sql: string; params: unknown[] }> = [];
    const pool = {
      query: async (sql: string, params: unknown[] = []) => {
        if (sql.includes("from prospecting_candidates")) return { rows: [] };
        if (sql.startsWith("update prospecting_candidates")) {
          updates.push({ sql, params });
          return { rowCount: sql.includes(" and id = $2 ") ? 1 : 3 };
        }
        return { rows: [] };
      },
    } as never;
    const summary = await enriquecerSitesPendentes(pool, "org", "req", Date.now() + 60000, "camp-1");
    expect(summary).toEqual({ enriquecidos: 3, classes: { "sem-site": 3 } });
    expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
  });
});
