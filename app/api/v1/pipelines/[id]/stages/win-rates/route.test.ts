import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

import { ORG_ID, OTHER_ORG, PIPE, authOk, stage, pipeline, makeDb, deal } from "@/tests/helpers/stages-db-double";

const ctx = { params: Promise.resolve({ id: PIPE }) };

function reqGet(query = "") {
  return new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/stages/win-rates${query}`);
}

const TODAY = Date.now();
const DAY_MS = 86400000;

const instante = (daysAgo: number) => new Date(TODAY - daysAgo * DAY_MS).toISOString();

function activity(
  lead: string,
  de: string,
  toStage: string,
  daysAgo: number,
  organization_id = ORG_ID,
) {
  return {
    lead_id: lead,
    organization_id,
    type: "stage_changed",
    performed_at: instante(daysAgo),
    payload: { from_stage_id: de, to_stage_id: toStage, pipeline_id: PIPE },
  };
}

/** A deal that entered `stage` 30 days ago and closed 10 days ago. */
function dealPath(lead: string, stage: string, outcome: string) {
  return [activity(lead, "e1", stage, 30), activity(lead, stage, outcome, 10)];
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/v1/pipelines/[id]/stages/win-rates", () => {
  it("without auth → forwards the requireRole rejection", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const db = makeDb({ stages: pipeline() });
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(401);
    expect(db.escritas).toEqual([]);
  });

  it("requires manager", async () => {
    authOk();
    makeDb({ stages: pipeline() });
    const { GET } = await import("./route");
    await GET(reqGet(), ctx);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("20 closed deals passed through the stage and 8 won → suggests 40% and shows the sample", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    for (let i = 0; i < 20; i++) {
      const outcome = i < 8 ? "e3" : "e4";
      db.tabelas.crm_lead_activities.push(...dealPath(`l${i}`, "e2", outcome));
    }
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      data: {
        inicio: string;
        fim: string;
        dias: number;
        taxas: Array<{ etapa_id: string; total: number; ganhos: number; percentual: number | null; sugestao: number | null }>;
      };
    };
    // Include the period: a measurement without its sample is not useful.
    expect(body.data.dias).toBe(365);
    expect(Date.parse(body.data.inicio)).toBeLessThan(Date.parse(body.data.fim));

    const proposal = body.data.taxas.find((t) => t.etapa_id === "e2");
    expect(proposal).toEqual({ etapa_id: "e2", total: 20, ganhos: 8, percentual: 40, sugestao: 40 });
    // Every stage appears, even if no deal passed through it.
    expect(body.data.taxas).toHaveLength(4);
  });

  it("with 7 cases, shows the count but no suggestion", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    for (let i = 0; i < 7; i++) {
      db.tabelas.crm_lead_activities.push(...dealPath(`l${i}`, "e2", i < 3 ? "e3" : "e4"));
    }
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    const body = (await res.json()) as {
      data: { taxas: Array<{ etapa_id: string; total: number; sugestao: number | null }> };
    };
    const proposal = body.data.taxas.find((t) => t.etapa_id === "e2");
    expect(proposal?.total).toBe(7);
    expect(proposal?.sugestao).toBeNull();
  });

  it("stage with no history returns total 0 and percentage null, never 0%", async () => {
    authOk();
    // A column NO deal passed through. `e1` cannot be used: it is the SOURCE
    // of the first move on every path, so it already counts 1.
    const stages = [...pipeline(), stage({ id: "e5", name: "Sem histórico", position: 5000 })];
    const db = makeDb({ stages });
    db.tabelas.crm_lead_activities.push(...dealPath("l1", "e2", "e3"));
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    const body = (await res.json()) as {
      data: { taxas: Array<{ etapa_id: string; total: number; percentual: number | null }> };
    };
    const emptyStage = body.data.taxas.find((t) => t.etapa_id === "e5");
    expect(body.data.taxas).toHaveLength(5);
    expect(emptyStage?.total).toBe(0);
    expect(emptyStage?.percentual).toBeNull();
  });

  it("time in stage uses stage_changed_at, falls back to created_at, and excludes other organizations", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    db.tabelas.crm_leads.push(
      { ...deal("com-carimbo", "e2"), stage_changed_at: instante(9), created_at: instante(30) },
      { ...deal("sem-carimbo", "e2"), stage_changed_at: null, created_at: instante(3) },
      {
        ...deal("intruso", "e2", { organization_id: OTHER_ORG }),
        stage_changed_at: instante(50),
        created_at: instante(50),
      },
    );
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      data: {
        tempo_na_etapa: {
          medida: string;
          base: string;
          amostra: number;
          etapas: Array<{
            etapa_id: string;
            quantidade: number;
            horas_media: number | null;
            horas_mediana: number | null;
            com_carimbo: number;
            sem_carimbo: number;
          }>;
        };
      };
    };
    const stageTime = body.data.tempo_na_etapa;
    // The block labels what it measures: a different population than `taxas` in this response.
    expect(stageTime.medida).toBe("etapa atual");
    expect(stageTime.base).toContain("deals that are in the stage NOW — outside the window of days");
    expect(stageTime.amostra).toBe(2);

    const proposal = stageTime.etapas.find((l) => l.etapa_id === "e2");
    expect(proposal?.quantidade).toBe(2);
    expect(proposal?.com_carimbo).toBe(1);
    expect(proposal?.sem_carimbo).toBe(1);
    // Median of 216 h (timestamp, 9 days) and 72 h (fallback, 3 days) = 144 h.
    expect(proposal?.horas_mediana).toBeCloseTo(144, 0);
    expect(proposal?.horas_media).toBeCloseTo(144, 0);
  });

  it("excludes activity from ANOTHER organization", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    for (let i = 0; i < 20; i++) {
      db.tabelas.crm_lead_activities.push(...dealPath(`l${i}`, "e2", "e3"));
    }
    db.tabelas.crm_lead_activities.push(...dealPath("intruso", "e2", "e3").map((a) => ({ ...a, organization_id: OTHER_ORG })));
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    const body = (await res.json()) as {
      data: { taxas: Array<{ etapa_id: string; total: number; ganhos: number }> };
    };
    const proposal = body.data.taxas.find((t) => t.etapa_id === "e2");
    expect(proposal?.total).toBe(20);
    expect(proposal?.ganhos).toBe(20);
  });

  /** The entire proposal: nothing writes without human confirmation. */
  it("only reads — no writes to any table", async () => {
    authOk();
    const db = makeDb({ stages: pipeline() });
    db.tabelas.crm_lead_activities.push(...dealPath("l1", "e2", "e3"));
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(200);
    expect(db.escritas).toEqual([]);
  });

  it.each([1000, 500])("max_rows of %i does not silently truncate the calculation", async (maxRows) => {
    authOk();
    const db = makeDb({ stages: pipeline(), maxRows });
    for (let i = 0; i < 600; i++) {
      db.tabelas.crm_lead_activities.push(...dealPath(`l${i}`, "e2", "e3"));
    }
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    const body = (await res.json()) as {
      data: { truncado: boolean; taxas: Array<{ etapa_id: string; total: number }> };
    };
    expect(body.data.truncado).toBe(false);
    expect(body.data.taxas.find((t) => t.etapa_id === "e2")?.total).toBe(600);
  });

  it("read limit exceeded → sets truncado so the UI can identify the sample", async () => {
    authOk();
    const db = makeDb({ stages: pipeline(), maxRows: 1000 });
    for (let i = 0; i < 5001; i++) {
      db.tabelas.crm_lead_activities.push(...dealPath(`l${i}`, "e2", "e3"));
    }
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    const body = (await res.json()) as { data: { truncado: boolean } };
    expect(body.data.truncado).toBe(true);
  });

  it("time in stage: accumulated won and lost deals do not count against the open stage limit", async () => {
    authOk();
    const db = makeDb({ stages: pipeline(), maxRows: 1000 });
    for (let i = 0; i < 1000; i++) {
      db.tabelas.crm_leads.push({ ...deal(`g${i}`, "e3"), stage_changed_at: instante(100), created_at: instante(200) });
    }
    for (let i = 0; i < 5; i++) {
      db.tabelas.crm_leads.push({ ...deal(`a${i}`, "e2"), stage_changed_at: instante(2), created_at: instante(3) });
    }
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    const body = (await res.json()) as {
      data: { tempo_na_etapa: { amostra: number; truncado: boolean; etapas: Array<{ etapa_id: string; quantidade: number }> } };
    };
    const stageTime = body.data.tempo_na_etapa;
    expect(stageTime.etapas.find((l) => l.etapa_id === "e2")?.quantidade).toBe(5);
    expect(stageTime.amostra).toBe(5);
    expect(stageTime.truncado).toBe(false);
  });

  it("pipeline with only won and lost stages skips crm_leads and returns an empty block", async () => {
    authOk();
    const db = makeDb({
      stages: [
        stage({ id: "e3", name: "Pago", slug: "pago", position: 1000, is_won: true }),
        stage({ id: "e4", name: "Canceled", slug: "cancelado", position: 2000, is_lost: true }),
      ],
    });
    db.tabelas.crm_leads.push({ ...deal("g1", "e3") });
    const from = vi.spyOn(db.client, "from");
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { tempo_na_etapa: { amostra: number; etapas: unknown[] } } };
    expect(body.data.tempo_na_etapa.etapas).toEqual([]);
    expect(body.data.tempo_na_etapa.amostra).toBe(0);
    expect(from.mock.calls.map(([table]) => table)).not.toContain("crm_leads");
  });

  it("pipeline without stages skips the history read", async () => {
    authOk();
    const db = makeDb({ stages: [] });
    db.tabelas.crm_lead_activities.push(...dealPath("l1", "e2", "e3"));
    const from = vi.spyOn(db.client, "from");
    const { GET } = await import("./route");
    const res = await GET(reqGet(), ctx);
    const body = (await res.json()) as { data: { taxas: unknown[] } };
    expect(body.data.taxas).toEqual([]);
    expect(from.mock.calls.map(([table]) => table)).not.toContain("crm_lead_activities");
  });

  it("an out-of-range requested window falls back to the 12-month default", async () => {
    authOk();
    makeDb({ stages: pipeline() });
    const { GET } = await import("./route");
    const res = await GET(reqGet("?dias=99999"), ctx);
    const body = (await res.json()) as { data: { dias: number } };
    expect(body.data.dias).toBe(365);
  });
});
