import { beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import type { SupabaseClient } from "@supabase/supabase-js";

const createContact = vi.fn();
const createLead = vi.fn();
const beginService = vi.fn();
vi.mock("@/app/api/v1/contacts/_handler", () => ({
  createContactHandler: (...a: unknown[]) => createContact(...a),
}));
vi.mock("@/app/api/v1/leads/_handler", () => ({
  createLeadHandler: (...a: unknown[]) => createLead(...a),
}));
vi.mock("@/lib/customer-service/source", () => ({
  beginServiceAtOrigin: (...a: unknown[]) => beginService(...a),
}));
vi.mock("@/lib/agent-engine/agent/router-config", () => ({
  loadActiveRouter: async () => null,
}));
vi.mock("@/lib/agent-engine/agent/agent-config", () => ({
  loadPublishedAgentConfig: async () => ({ agentId: AGENT }),
}));

const ORG = "00000000-0000-4000-8000-000000000001";
const CAMP = "00000000-0000-4000-8000-000000000002";
const AGENT = "00000000-0000-4000-8000-000000000003";
const CHANNEL = "00000000-0000-4000-8000-000000000004";
const PIPE = "00000000-0000-4000-8000-000000000005";
const STAGE = "00000000-0000-4000-8000-000000000006";
const STAGE_B = "00000000-0000-4000-8000-000000000007";
const config = {
  agent_id: AGENT,
  channel_session_id: CHANNEL,
  pipeline_id: PIPE,
  stage_id: STAGE,
  qualified_stage_id: STAGE_B,
  instruction: "Apresente o serviço com calma.",
  qualification: "Tem interesse e orçamento.",
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "legítimo interesse",
  ofertas: ["site" as const],
  exit_offer: "first_message" as const,

  funnel_entry: "on_start" as const,
};

const { activateCampaign } = await import("@/lib/prospecting/store");
const { UNSELECTED_REASON: REASON_NOT_SELECTED } = await import("@/lib/prospecting/schema");

type Row = Record<string, unknown>;
function fakePool(candidates: Row[], configOfCampaign: unknown = null) {
  const updates: { sql: string; params: unknown[] }[] = [];
  const campaignUpdated: { sql: string; params: unknown[] }[] = [];
  const responder = (sql: string): Row[] => {
    if (sql.includes("pg_try_advisory_lock")) return [{ locked: true }];
    if (sql.includes("from ai_agents a join ai_agent_versions"))
      return [{ tool_ids: ["crm_move_lead_stage"], pipeline_ids: [PIPE] }];
    if (sql.includes("from channel_sessions")) return [{ provider: "waha", status: "WORKING" }];
    if (sql.includes("from crm_stages")) return [{ id: STAGE }, { id: STAGE_B }];
    if (sql.startsWith("select * from prospecting_campaigns"))
      return [
        {
          id: CAMP,
          name: "C",
          status: "draft",
          search_status: "succeeded",
          config: configOfCampaign,
        },
      ];
    if (sql.includes("status='running'")) return [];
    if (sql.startsWith("select * from prospecting_candidates")) return candidates;


    if (sql.startsWith("select id from contacts where organization_id=$1 and phone_number"))
      return [{ id: "contato-existente" }];
    return [];
  };
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.startsWith("update prospecting_candidates")) updates.push({ sql, params });
      if (sql.startsWith("update prospecting_campaigns")) campaignUpdated.push({ sql, params });
      return { rows: responder(sql) };
    },
    release: () => {},
  };
  return {
    pool: { connect: async () => client } as unknown as pg.Pool,
    updates,
    campanhaAtualizada: campaignUpdated,
  };
}

const candidate = (id: string, selected: boolean, phone: string | null) => ({
  id,
  campaign_id: CAMP,
  status: "new",
  selected,
  phone,
  contact_id: null,
  lead_id: null,
  data: { key: `place-${id}`, name: `Empresa ${id}` },
});

describe("activateCampaign respects operator selection (#1896)", () => {
  beforeEach(() => {
    createContact.mockReset();
    createLead.mockReset();
    beginService.mockReset();
  });

  it("the unchecked becomes 'Not approached' with the reason and does not touch contact, lead or conversation", async () => {
    const { pool, updates } = fakePool([candidate("a", false, "+5511999990001")]);
    await activateCampaign(pool, {} as SupabaseClient, ORG, CAMP, config);
    expect(updates).toHaveLength(1);
    expect(updates[0]!.sql).toContain("status='skipped'");
    expect(updates[0]!.params).toEqual([ORG, "a", REASON_NOT_SELECTED]);
    expect(createContact).not.toHaveBeenCalled();
    expect(createLead).not.toHaveBeenCalled();
    expect(beginService).not.toHaveBeenCalled();
  });

  it("the selected one follows the usual path (here, the pre-existing reason) and does not gain the reason for selection", async () => {
    const { pool, updates } = fakePool([
      candidate("b", true, null),
      candidate("c", true, "+5511999990002"),
    ]);
    await activateCampaign(pool, {} as SupabaseClient, ORG, CAMP, config);
    const reasons = updates.map((u) => u.sql + JSON.stringify(u.params));
    expect(reasons.some((m) => m.includes("No valid Brazilian phone number."))).toBe(true);
    expect(reasons.some((m) => m.includes("Contact already exists in the CRM"))).toBe(true);
    expect(reasons.some((m) => m.includes(REASON_NOT_SELECTED))).toBe(false);
  });

  it("A3: PARTIAL config saved (without agent_id) does not launch or block activation", async () => {
    const { pool, campanhaAtualizada: campaignUpdated } = fakePool([candidate("d", true, null)], {
      instruction: config.instruction,
      qualification: config.qualification,
    });
    await expect(activateCampaign(pool, {} as SupabaseClient, ORG, CAMP, config)).resolves.toEqual({
      started: true,
    });
    expect(campaignUpdated.some((u) => u.sql.includes("status='running'"))).toBe(true);
  });
});
