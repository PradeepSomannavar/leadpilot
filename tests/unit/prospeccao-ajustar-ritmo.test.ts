import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/atendimento/origem", () => ({
  assertServiceBoundarySupabase: vi.fn(),
  beginServiceAtOrigin: vi.fn(),
}));

import { campaignConfigSchema, prospectingInputSchema } from "@/lib/prospecting/schema";
import { AJUSTE_DE_RITMO_SQL, adjustPace } from "@/lib/prospecting/store";

const ORG = "0a110000-0000-4000-8000-000000000001";
const CAMPAIGN = "0a110000-1111-4000-8000-000000000001";
const valido = { action: "adjust_pace", id: CAMPAIGN, daily_limit: 10, interval_minutes: 20 };

describe("the adjust_pace action accepts only the rhythm", () => {
  it("accepts a valid rhythm", () => {
    expect(prospectingInputSchema.safeParse(valido).success).toBe(true);
  });

  it("refuses any field other than rhythm — connection, agent, funnel, legal basis and instruction are closed", () => {
    for (const field of [
      "instruction",
      "qualification",
      "agent_id",
      "channel_session_id",
      "pipeline_id",
      "stage_id",
      "qualified_stage_id",
      "legal_basis_ref",
      "organization_id",
    ]) {
      expect(
        prospectingInputSchema.safeParse({ ...valido, [field]: "x" }).success,
        `o campo ${field} não pode passar por adjust_pace`,
      ).toBe(false);
    }
  });

  it("does not accept nested config nor the start action disguised as an adjustment", () => {
    expect(
      prospectingInputSchema.safeParse({
        action: "adjust_pace",
        id: CAMPAIGN,
        config: { daily_limit: 10, interval_minutes: 20 },
      }).success,
    ).toBe(false);
  });

  it("the limits are those of creation, at both ends", () => {
    const tries = (daily_limit: number, interval_minutes: number) =>
      prospectingInputSchema.safeParse({ ...valido, daily_limit, interval_minutes }).success;
    expect(tries(1, 5)).toBe(true);
    expect(tries(50, 1440)).toBe(true);
    expect(tries(0, 20)).toBe(false);
    expect(tries(51, 20)).toBe(false);
    expect(tries(10, 4)).toBe(false);
    expect(tries(10, 1441)).toBe(false);
    expect(tries(5.5, 20)).toBe(false);
    expect(tries(10, 20.5)).toBe(false);
  });

  it("omitted value is an error: in the adjustment there is no 'return to default without warning'", () => {
    expect(
      prospectingInputSchema.safeParse({
        action: "adjust_pace",
        id: CAMPAIGN,
        interval_minutes: 20,
      }).success,
    ).toBe(false);
    expect(
      prospectingInputSchema.safeParse({ action: "adjust_pace", id: CAMPAIGN, daily_limit: 10 })
        .success,
    ).toBe(false);
  });

  it("The creation pattern did not change: no limit or interval, 10 per day and 15 minutes", () => {
    const parsed = campaignConfigSchema.parse({
      agent_id: CAMPAIGN,
      channel_session_id: CAMPAIGN,
      pipeline_id: CAMPAIGN,
      stage_id: CAMPAIGN,
      qualified_stage_id: CAMPAIGN,
      instruction: "Vender consultoria para clínicas.",
      qualification: "Confirmou a necessidade e a decisão.",
      legal_basis_ref: "LIA-teste",
    });
    expect(parsed.daily_limit).toBe(10);
    expect(parsed.interval_minutes).toBe(15);
  });
});

type Row = { status: string; config: Record<string, unknown> | null };
function poolOfLie(campaign: Row | null, updates = true) {
  const queries: { texto: string; params: unknown[] }[] = [];
  const customer = {
    query: vi.fn(async (text: string, params: unknown[] = []) => {
      queries.push({ texto: text, params });
      if (text.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
      if (text.startsWith("select status, config")) return { rows: campaign ? [campaign] : [] };
      if (text === AJUSTE_DE_RITMO_SQL) return { rows: updates ? [{ id: CAMPAIGN }] : [] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  return { pool: { connect: async () => customer } as never, consultas: queries };
}
const wrote = (queries: { texto: string }[]) =>
  queries.some((q) => q.texto === AJUSTE_DE_RITMO_SQL);

describe("adjustPace: only paused, only from this organization", () => {
  const rhythm = { daily_limit: 7, interval_minutes: 20 };
  const before = { daily_limit: 10, interval_minutes: 5, instruction: "intocada" };

  it("campaign that does not exist: 404, without writing", async () => {
    const { pool, consultas: queries } = poolOfLie(null);
    await expect(adjustPace(pool, ORG, CAMPAIGN, rhythm)).rejects.toMatchObject({ status: 404 });
    expect(wrote(queries)).toBe(false);
  });

  it.each(["running", "draft", "completed"])("campaign %s: 409, without writing", async (status) => {
    const { pool, consultas: queries } = poolOfLie({ status, config: before });
    await expect(adjustPace(pool, ORG, CAMPAIGN, rhythm)).rejects.toMatchObject({ status: 409 });
    expect(wrote(queries)).toBe(false);
  });

  it("campaign without configuration (never started): 409, without writing", async () => {
    const { pool, consultas: queries } = poolOfLie({ status: "paused", config: null });
    await expect(adjustPace(pool, ORG, CAMPAIGN, rhythm)).rejects.toMatchObject({ status: 409 });
    expect(wrote(queries)).toBe(false);
  });

  it("paused: writes with organization and id in the first two parameters, and returns the rhythm before and after", async () => {
    const { pool, consultas: queries } = poolOfLie({ status: "paused", config: before });
    const result = await adjustPace(pool, ORG, CAMPAIGN, rhythm);
    expect(result).toEqual({
      previous: { daily_limit: 10, interval_minutes: 5 },
      next: { daily_limit: 7, interval_minutes: 20 },
    });
    const write = queries.find((q) => q.texto === AJUSTE_DE_RITMO_SQL);
    expect(write?.params).toEqual([ORG, CAMPAIGN, 7, 20]);
  });

  it("someone resumed between reading and writing: `where` refused and the result is 409", async () => {
    const { pool } = poolOfLie({ status: "paused", config: before }, false);
    await expect(adjustPace(pool, ORG, CAMPAIGN, rhythm)).rejects.toMatchObject({ status: 409 });
  });

  it("the rhythm of before comes out raw: old configuration that the current schema would refuse can still be fixed", async () => {
    const { pool } = poolOfLie({
      status: "paused",
      config: { daily_limit: 500, interval_minutes: 1 },
    });
    const result = await adjustPace(pool, ORG, CAMPAIGN, rhythm);
    expect(result.previous).toEqual({ daily_limit: 500, interval_minutes: 1 });
  });
});

describe("the update text carries the guards in the where clause itself", () => {
  const text = AJUSTE_DE_RITMO_SQL.replace(/\s+/g, " ");

  it("filters by organization and id", () => {
    expect(text).toContain("where organization_id = $1 and id = $2");
  });

  it("only changes paused campaign", () => {
    expect(text).toContain("status = 'paused'");
  });

  it("does not let `null || jsonb` delete the configuration of someone who was never started", () => {
    expect(text).toContain("config is not null");
  });

  it("only exchanges the two keys: it merges with `||` and does not replace the entire configuration", () => {
    expect(text).toContain(
      "set config = config || jsonb_build_object('daily_limit', $3::int, 'interval_minutes', $4::int)",
    );
    expect(text).not.toMatch(/set config\s*=\s*\$/);
  });

  it("anticipates the next sending: the time recorded was the old rhythm, and the sending comes out early while it is in the future", () => {
    expect(text).toContain("next_send_at = least(next_send_at, now())");
  });
});
