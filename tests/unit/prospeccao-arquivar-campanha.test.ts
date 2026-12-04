import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/atendimento/origem", () => ({
  assertServiceBoundarySupabase: vi.fn(),
  beginServiceAtOrigin: vi.fn(),
}));

vi.mock("@/lib/agent-engine/agent/router-config", () => ({ loadActiveRouter: async () => null }));
vi.mock("@/lib/agent-engine/agent/agent-config", () => ({
  loadPublishedAgentConfig: async () => ({ agentId: CONFIG.agent_id }),
}));

import { arquivadaEm, campanhasVisiveis } from "@/lib/prospecting/arquivamento";
import { campaignConfigSchema, prospectingInputSchema } from "@/lib/prospecting/schema";
import { ProspectingError } from "@/lib/prospecting/provider";
import { activateCampaign, arquivarCampanha, desarquivarCampanha } from "@/lib/prospecting/store";

const ORG = "0a110000-0000-4000-8000-000000000001";
const CAMPAIGN = "0a110000-1111-4000-8000-000000000001";
const OTHER = "0a110000-2222-4000-8000-000000000002";
const ISO = "2026-11-11T12:00:00.000Z";

const CONFIG = {
  agent_id: "0a110000-3333-4000-8000-000000000001",
  channel_session_id: "0a110000-4444-4000-8000-000000000001",
  pipeline_id: "0a110000-5555-4000-8000-000000000001",
  stage_id: "0a110000-6666-4000-8000-000000000001",
  qualified_stage_id: "0a110000-7777-4000-8000-000000000001",
  instruction: "Apresente a clínica com educação.",
  qualification: "Tem interesse em agendar avaliação.",
  legal_basis_ref: "legítimo interesse, registro 1",
  daily_limit: 10,
  interval_minutes: 15,
};

type Row = { id: string; status: string; config: Record<string, unknown> | null };
type Call = { text: string; params: unknown[] };

function database(rowsLocal: Row[]) {
  const state = new Map(rowsLocal.map((l) => [l.id, { ...l, config: l.config ? { ...l.config } : null }]));
  const calls: Call[] = [];
  const query = vi.fn(async (text: string, params: unknown[] = []) => {
    calls.push({ text, params });
    if (text.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }], rowCount: 1 };
    if (text.startsWith("select pg_advisory_unlock")) return { rows: [], rowCount: 0 };
    const row = state.get(params[1] as string);
    if (text.startsWith("update prospecting_campaigns")) {
      if (!row) return { rows: [], rowCount: 0 };
      const marcador = typeof row.config?.arquivada_em === "string" ? row.config.arquivada_em : "";
      if (text.includes("- 'arquivada_em'")) {
        if (!marcador) return { rows: [], rowCount: 0 };
        const rest = { ...(row.config ?? {}) };
        delete rest.arquivada_em;
        row.config = rest;
        return { rows: [{ id: row.id, status: row.status }], rowCount: 1 };
      }
      if (text.includes("jsonb_build_object('arquivada_em'")) {
        if (marcador) return { rows: [], rowCount: 0 };
        row.config = { ...(row.config ?? {}), arquivada_em: params[2] as string };

        if (text.includes("status='running'")) row.status = "paused";
        return { rows: [{ id: row.id, status: row.status }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
    if (text.includes("from prospecting_campaigns")) {
      return {
        rows: row
          ? [{ id: row.id, status: row.status, arquivada_em: row.config?.arquivada_em ?? null }]
          : [],
        rowCount: row ? 1 : 0,
      };
    }
    return { rows: [], rowCount: 0 };
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) };
  return { pool: pool as never, estado: state, chamadas: calls };
}

describe("archive/unarchive actions in the API schema", () => {
  it("accepts archiving and unarchiving a campaign by id", () => {
    for (const action of ["arquivar", "desarquivar"])
      expect(prospectingInputSchema.safeParse({ action, id: CAMPAIGN }).success, action).toBe(true);
  });

  it("refuses extra field: organization comes from the session, not the body", () => {
    for (const action of ["arquivar", "desarquivar"])
      expect(
        prospectingInputSchema.safeParse({ action, id: CAMPAIGN, organization_id: ORG }).success,
      ).toBe(false);
  });

  it("the marker in the config does not make the configuration invalid (submit and preview do strict parse)", () => {
    expect(campaignConfigSchema.safeParse(CONFIG).success).toBe(true);
    const archived = campaignConfigSchema.safeParse({ ...CONFIG, arquivada_em: ISO });
    expect(archived.success).toBe(true);
    expect(archived.success && archived.data.arquivada_em).toBe(ISO);
  });
});

describe("the list that the screen shows", () => {
  const campaigns = [
    { name: "falhou", config: { ...CONFIG, arquivada_em: ISO } },
    { name: "ativa", config: CONFIG },
    { name: "nunca iniciada", config: null },
  ];

  it("archived leaves the main list and DOES NOT disappear: it appears in the archived filter", () => {
    expect(campanhasVisiveis(campaigns, false).map((c) => c.name)).toEqual(["ativa", "nunca iniciada"]);
    expect(campanhasVisiveis(campaigns, true).map((c) => c.name)).toEqual(["falhou"]);
  });

  it("control: campaign without configuration (search that never started) is not archived", () => {
    const withoutConfig = campaigns.filter((c) => c.config === null);
    expect(withoutConfig.every((c) => arquivadaEm(c.config) === null)).toBe(true);
    expect(campanhasVisiveis(withoutConfig, false)).toHaveLength(1);
  });
});

describe("archiveCampaign: hides without deleting and stops sending", () => {
  it("campaign RUNNING when archived becomes paused (the worker only sends `running`)", async () => {
    const { pool, estado: state } = database([{ id: CAMPAIGN, status: "running", config: { ...CONFIG } }]);
    const r = await arquivarCampanha(pool, ORG, CAMPAIGN);
    expect(r).toEqual({ arquivada: true, ja_estava: false, status: "paused", arquivada_em: r.arquivada_em });
    expect(typeof r.arquivada_em).toBe("string");
    expect(state.get(CAMPAIGN)?.status).toBe("paused");
    expect(arquivadaEm(state.get(CAMPAIGN)?.config)).toBe(r.arquivada_em);
    const source = readFileSync(join(__dirname, "..", "..", "lib", "prospecting", "worker.ts"), "utf8");
    expect(source).toContain("where organization_id=$1 and status='running' and id=$2");
    expect(state.get(CAMPAIGN)?.status).not.toBe("running");
  });

  it("paused/failed campaign continues as it was — archiving does not invent status", async () => {
    const { pool, estado: state } = database([{ id: CAMPAIGN, status: "paused", config: { ...CONFIG } }]);
    const r = await arquivarCampanha(pool, ORG, CAMPAIGN);
    expect(r.status).toBe("paused");
    expect(state.get(CAMPAIGN)?.status).toBe("paused");
  });

  it("is idempotent: archiving again does not rewrite the marker or the state", async () => {
    const { pool, estado: state, chamadas: calls } = database([{ id: CAMPAIGN, status: "running", config: { ...CONFIG } }]);
    const before = calls.length;
    const first = await arquivarCampanha(pool, ORG, CAMPAIGN);
    const beforeDoState = { ...state.get(CAMPAIGN)! };
    const second = await arquivarCampanha(pool, ORG, CAMPAIGN);
    expect(second.arquivada).toBe(true);
    expect(second.ja_estava).toBe(true);
    expect(second.arquivada_em).toBe(first.arquivada_em);


    expect(state.get(CAMPAIGN)).toEqual(beforeDoState);
    expect(
      calls.slice(before).every((c) => !c.text.startsWith("update") || c.text.includes("coalesce(config->>'arquivada_em','') = ''")),
      "todo update é guardado pelo marcador",
    ).toBe(true);
  });

  it("campaign from another organization (or non-existent) is 404", async () => {
    const { pool } = database([{ id: OTHER, status: "running", config: { ...CONFIG } }]);
    await expect(arquivarCampanha(pool, ORG, CAMPAIGN)).rejects.toBeInstanceOf(ProspectingError);
  });

  it("CONTROL: archiving does not delete or touch business, conversation, candidate or exit", async () => {
    const { pool, chamadas: calls } = database([{ id: CAMPAIGN, status: "running", config: { ...CONFIG } }]);
    await arquivarCampanha(pool, ORG, CAMPAIGN);
    const writes = calls.filter((c) => /^(update|delete|insert|truncate)/i.test(c.text));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.text).toMatch(/^update prospecting_campaigns/);
    for (const call of calls) {
      expect(call.text).not.toMatch(/\bdelete\b|\btruncate\b/i);
      expect(call.text).not.toContain("prospecting_candidates");
      expect(call.text).not.toContain("crm_leads");
      expect(call.text).not.toContain("conversations");
      expect(call.text).not.toContain("exit_offered_at");

      if (call.text.includes("prospecting_campaigns")) expect(call.params[0]).toBe(ORG);
    }
  });
});

describe("unarchiveCampaign: returns to the list, without resuming alone", () => {
  it("remove the marker and return the PAUSED campaign (one person is the one who resumes it)", async () => {
    const { pool, estado: state } = database([
      { id: CAMPAIGN, status: "paused", config: { ...CONFIG, arquivada_em: ISO } },
    ]);
    const r = await desarquivarCampanha(pool, ORG, CAMPAIGN);
    expect(r).toEqual({ arquivada: false, ja_estava: false, status: "paused", arquivada_em: null });
    expect(arquivadaEm(state.get(CAMPAIGN)?.config)).toBeNull();

    expect(state.get(CAMPAIGN)?.config).toMatchObject({
      agent_id: CONFIG.agent_id,
      daily_limit: CONFIG.daily_limit,
    });
  });

  it("is idempotent: unarchiving what is already in the list does not write", async () => {
    const { pool, estado: state, chamadas: calls } = database([{ id: CAMPAIGN, status: "paused", config: { ...CONFIG } }]);
    const beforeDoState = { ...state.get(CAMPAIGN)! };
    const r = await desarquivarCampanha(pool, ORG, CAMPAIGN);
    expect(r.ja_estava).toBe(true);
    expect(r.arquivada).toBe(false);
    expect(state.get(CAMPAIGN)).toEqual(beforeDoState);
    expect(
      calls.every((c) => !c.text.startsWith("update") || c.text.includes("<> ''")),
      "todo update é guardado pelo marcador",
    ).toBe(true);
  });

  it("CONTROL: unarchiving also doesn’t delete anything", async () => {
    const { pool, chamadas: calls } = database([
      { id: CAMPAIGN, status: "paused", config: { ...CONFIG, arquivada_em: ISO } },
    ]);
    await desarquivarCampanha(pool, ORG, CAMPAIGN);
    for (const call of calls) expect(call.text).not.toMatch(/\bdelete\b|\btruncate\b/i);
  });
});

describe("round trip: archive, leave the list, unarchive, return", () => {
  it("the failed campaign disappears from the main list and returns when unarchived, without losing the line", async () => {
    const row: Row = { id: CAMPAIGN, status: "paused", config: { ...CONFIG } };
    const { pool, estado: state } = database([row]);
    await arquivarCampanha(pool, ORG, CAMPAIGN);
    expect(campanhasVisiveis([state.get(CAMPAIGN)!], false)).toHaveLength(0);
    expect(campanhasVisiveis([state.get(CAMPAIGN)!], true)).toHaveLength(1);
    await desarquivarCampanha(pool, ORG, CAMPAIGN);
    expect(campanhasVisiveis([state.get(CAMPAIGN)!], false)).toHaveLength(1);
  });
});

describe("activateCampaign: archived draft does not start (#4430)", () => {

  const withMarcador = campaignConfigSchema.parse({ ...CONFIG, arquivada_em: ISO });

  function databaseOfActivation(configOfCampaign: Record<string, unknown> | null) {
    const writes: Call[] = [];
    const query = vi.fn(async (text: string, params: unknown[] = []) => {
      if (/^(update|insert|delete)/i.test(text)) writes.push({ text, params });
      const rows = (() => {
        if (text.includes("pg_try_advisory_lock")) return [{ locked: true }];
        if (text.includes("from ai_agents a join ai_agent_versions"))
          return [{ tool_ids: ["crm_move_lead_stage"], pipeline_ids: [CONFIG.pipeline_id] }];
        if (text.includes("from channel_sessions")) return [{ provider: "waha", status: "WORKING" }];
        if (text.includes("from crm_stages"))
          return [{ id: CONFIG.stage_id }, { id: CONFIG.qualified_stage_id }];
        if (text.startsWith("select * from prospecting_campaigns"))
          return [
            { id: CAMPAIGN, name: "C", status: "draft", search_status: "succeeded", config: configOfCampaign },
          ];
        return [];
      })();
      return { rows, rowCount: rows.length };
    });
    const pool = { connect: async () => ({ query, release: vi.fn() }) };
    return { pool: pool as never, escritas: writes };
  }

  it("refuses with 409 and doesn't write anything: started, it would leave sending out of the list", async () => {
    const { pool, escritas: writes } = databaseOfActivation({ arquivada_em: ISO });
    const error = await activateCampaign(pool, {} as never, ORG, CAMPAIGN, withMarcador).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ProspectingError);
    expect((error as ProspectingError).status).toBe(409);
    expect(writes).toEqual([]);
  });

  it("old tab that still sends the marker does not archive the campaign that is starting", async () => {
    const { pool, escritas: writes } = databaseOfActivation(null);
    await activateCampaign(pool, {} as never, ORG, CAMPAIGN, withMarcador);
    const ofCampaign = writes.filter((e) => e.text.startsWith("update prospecting_campaigns"));
    expect(ofCampaign.some((e) => e.text.includes("status='running'"))).toBe(true);
    for (const e of ofCampaign) expect(arquivadaEm(e.params[2])).toBeNull();
  });
});
