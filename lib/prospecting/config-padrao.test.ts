import { describe, expect, it, vi } from "vitest";

import { defaultOrganizationConfig, NEUTRAL_INSTRUCTION, NEUTRAL_QUALIFICATION } from "./config-padrao";

const ORG = "99999999-9999-4999-8999-999999999999";
const AGENT = "55555555-5555-4555-8555-555555555555";
const CONFIG = {
  agent_id: AGENT,
  channel_session_id: "66666666-6666-4666-8666-666666666666",
  pipeline_id: "77777777-7777-4777-8777-777777777777",
  stage_id: "88888888-8888-4888-8888-888888888888",
  qualified_stage_id: "99999999-9999-4999-8999-999999999998",
  instruction: "Apresente a clínica com educação.",
  qualification: "Tem interesse em agendar avaliação.",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "legítimo interesse, registro 1",
};

describe("Organization default configuration", () => {
  it("Returns the latest complete configuration whose agent handles conversations", async () => {
    const db = { query: vi.fn(async () => ({ rows: [{ config: { instruction: "parcial" } }, { config: CONFIG }] })) };
    const r = await defaultOrganizationConfig(db, ORG);
    expect(r?.agenteId).toBe(AGENT);
    expect(r?.config.instruction).toBe(NEUTRAL_INSTRUCTION);
    expect(r?.config.qualification).toBe(NEUTRAL_QUALIFICATION);
    expect(JSON.stringify(r?.config)).not.toContain("Apresente a clínica");
    expect(JSON.stringify(r?.config)).not.toContain("Tem interesse em agendar");
  });

  it("Old campaign offers do not carry over either", async () => {
    const db = { query: vi.fn(async () => ({ rows: [{ config: { ...CONFIG, ofertas: ["automacao_crm"] } }] })) };
    const r = await defaultOrganizationConfig(db, ORG);
    expect(r?.config).not.toHaveProperty("ofertas");
  });

  it("No campaign with an agent returns null", async () => {
    const db = { query: vi.fn(async () => ({ rows: [] })) };
    expect(await defaultOrganizationConfig(db, ORG)).toBeNull();
  });

  it("Only partial or invalid configurations return null without throwing", async () => {
    const db = { query: vi.fn(async () => ({ rows: [{ config: { agent_id: AGENT } }, { config: null }] })) };
    expect(await defaultOrganizationConfig(db, ORG)).toBeNull();
  });

  it("Queries filter organization on campaign AND agent and require an active service agent", async () => {
    const db = { query: vi.fn(async () => ({ rows: [] })) };
    await defaultOrganizationConfig(db, ORG);
    const [sql, params] = db.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(params[0]).toBe(ORG);
    expect(sql).toContain("pc.organization_id = $1");
    expect(sql).toContain("a.organization_id = pc.organization_id");
    for (const requirement of ["published_version_id is not null", "archived_at is null", "paused_at is null", "operation_mode = 'automatic'"])
      expect(sql).toContain(requirement);
  });
});
