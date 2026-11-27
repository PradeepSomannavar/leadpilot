import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({
    id: "11111111-1111-4111-8111-111111111111",
    idioma: "pt-BR",
  })),
}));

import { PIPE, funilRow, makeDb, negocio } from "@/tests/helpers/stages-db-double";

const STAGE = "e2";
const DAY_MS = 24 * 60 * 60 * 1000;
/** The date as returned by the database, always in ISO format — `closed_at` is `timestamptz`. */
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

const BOARD_DEALS = [
  negocio("ganho-40", STAGE, { status: "won", closed_at: daysAgo(40), position_in_stage: 10 }),
  negocio("ganho-2", STAGE, { status: "won", closed_at: daysAgo(2), position_in_stage: 20 }),
  negocio("perdido-90", STAGE, { status: "lost", closed_at: daysAgo(90), position_in_stage: 30 }),
  negocio("encerrado-sem-data", STAGE, {
    status: "lost",
    closed_at: null,
    position_in_stage: 40,
  }),
  negocio("aberto-40", STAGE, {
    status: "open",
    closed_at: null,
    created_at: daysAgo(40),
    last_activity_at: daysAgo(40),
    position_in_stage: 50,
  }),
  negocio("ganho-2-atividade-velha", STAGE, {
    status: "won",
    closed_at: daysAgo(2),
    last_activity_at: daysAgo(120),
    updated_at: daysAgo(120),
    position_in_stage: 60,
  }),
];

/** Deals that STAY on the board with the cutoff set to 30 days. */
const WITH_CUTOFF = [
  "aberto-40",
  "encerrado-sem-data",
  "ganho-2",
  "ganho-2-atividade-velha",
];

const WITHOUT_CUTOFF = BOARD_DEALS.map((l) => l.id).sort();

function pipelineDb(settings: Record<string, unknown>, leads = BOARD_DEALS) {
  return makeDb({
    pipelines: [funilRow({ id: PIPE, name: "Orders", settings })],
    leads,
  });
}

async function readBoard(qs = ""): Promise<{ status: number; ids: string[] }> {
  const { GET } = await import("./route");
  const res = await GET(
    new NextRequest(`http://localhost/api/v1/pipelines/${PIPE}/board${qs}`),
    { params: Promise.resolve({ id: PIPE }) },
  );
  const body = (await res.json()) as { data?: { leads: Array<{ id: string }> } };
  return { status: res.status, ids: (body.data?.leads ?? []).map((l) => l.id).sort() };
}

describe("GET /board — hiding old closed deals (#2995)", () => {
  it("⭐ a 30-day cutoff hides the deal won 40 days ago and keeps the one won 2 days ago", async () => {
    pipelineDb({ ocultar_encerrados_dias: 30 });

    const { status, ids } = await readBoard();

    expect(status).toBe(200);
    expect(ids).toEqual(WITH_CUTOFF);
    // Assert these explicitly so a failure identifies the bug without comparing lists:
    // both deals appear on the board without the cutoff.
    expect(ids).not.toContain("ganho-40");
    expect(ids).not.toContain("perdido-90");
  });

  it("⭐ the deal requested by `?lead=` stays on the board despite the cutoff so its dossier can open", async () => {
    pipelineDb({ ocultar_encerrados_dias: 30 });

    const { status, ids } = await readBoard("?lead=perdido-90");

    expect(status).toBe(200);
    expect(ids).toEqual([...WITH_CUTOFF, "perdido-90"].sort());
    expect(ids).not.toContain("ganho-40");
  });

  it("⭐ with no cutoff configured, the board returns exactly the same deals as before", async () => {
    pipelineDb({ fields: [], lost_reasons: [] });

    const { status, ids } = await readBoard();

    expect(status).toBe(200);
    expect(ids).toEqual(WITHOUT_CUTOFF);
  });

  it("returns all deals when the cutoff is set to 0 (off)", async () => {
    pipelineDb({ ocultar_encerrados_dias: 0 });

    expect((await readBoard()).ids).toEqual(WITHOUT_CUTOFF);
  });

  it("uses the CLOSE DATE: a deal won 2 days ago stays even if its last activity was 120 days ago", async () => {
    pipelineDb({ ocultar_encerrados_dias: 30 });

    const { ids } = await readBoard();

    expect(ids).toContain("ganho-2-atividade-velha");
  });

  it("always keeps a deal OPEN for 40 days because it still needs attention", async () => {
    pipelineDb({ ocultar_encerrados_dias: 1 });

    const { ids } = await readBoard();

    expect(ids).toContain("aberto-40");
    expect(ids).not.toContain("ganho-2");
  });

  it("the cutoff leaves a pipeline with only an old won deal EMPTY (using the requested pipeline's settings)", async () => {
    pipelineDb({ ocultar_encerrados_dias: 30 }, [BOARD_DEALS[0]!]);

    const { ids } = await readBoard();

    expect(ids).toEqual([]);
  });
});

describe("GET /board — STABLE board order (#3461)", () => {
  it("the board query uses `id` as a tie-breaker after position", () => {
    const source = readFileSync(
      join(process.cwd(), "app/api/v1/pipelines/[id]/board/route.ts"),
      "utf8",
    );
    const code = source
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    expect(code).toMatch(/\.order\("position_in_stage"\)[\s\S]{0,200}\.order\("id"\)/);
  });
});
