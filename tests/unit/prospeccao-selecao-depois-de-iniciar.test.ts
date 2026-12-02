import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/atendimento/origem", () => ({
  assertServiceBoundarySupabase: vi.fn(),
  beginServiceAtOrigin: vi.fn(),
}));

import { prospectingInputSchema } from "@/lib/prospecting/schema";
import {
  DESCARTAR_DESMARCADAS_SQL,
  FILA_DESMARCAR_SQL,
  FILA_REMARCAR_SQL,
  descartarDesmarcadas,
  selecionarNaFila,
} from "@/lib/prospecting/store";

const ORG = "0b130000-0000-4000-8000-000000000001";
const CAMPAIGN = "0b130000-1111-4000-8000-000000000001";
const COMPANY = "0b130000-2222-4000-8000-000000000001";
const plan = (sql: string) => sql.replace(/\s+/g, " ");

describe("new shares accept only what they need", () => {
  it("select_in_queue accepts list of companies and a boolean", () => {
    expect(
      prospectingInputSchema.safeParse({
        action: "select_in_queue",
        id: CAMPAIGN,
        candidate_ids: [COMPANY],
        selected: false,
      }).success,
    ).toBe(true);
  });

  it("select_in_queue rejects an empty list, no list and an extra field (including the organization in the body)", () => {
    const base = {
      action: "select_in_queue",
      id: CAMPAIGN,
      candidate_ids: [COMPANY],
      selected: true,
    };
    expect(prospectingInputSchema.safeParse({ ...base, candidate_ids: [] }).success).toBe(false);
    expect(
      prospectingInputSchema.safeParse({ action: "select_in_queue", id: CAMPAIGN, selected: true })
        .success,
    ).toBe(false);
    expect(prospectingInputSchema.safeParse({ ...base, organization_id: "outra" }).success).toBe(
      false,
    );
  });

  it("discard_unselected only accepts the campaign id", () => {
    expect(
      prospectingInputSchema.safeParse({ action: "discard_unselected", id: CAMPAIGN }).success,
    ).toBe(true);
    expect(
      prospectingInputSchema.safeParse({ action: "discard_unselected", id: CAMPAIGN, force: true })
        .success,
    ).toBe(false);
    expect(prospectingInputSchema.safeParse({ action: "discard_unselected" }).success).toBe(false);
  });
});

type Row = { status: string; config: Record<string, unknown> | null };
function poolOfLie(campaign: Row | null) {
  const queries: { texto: string; params: unknown[] }[] = [];
  const customer = {
    query: vi.fn(async (text: string, params: unknown[] = []) => {
      queries.push({ texto: text, params });
      if (text.includes("pg_try_advisory_lock")) return { rows: [{ locked: true }] };
      if (text.startsWith("select status")) return { rows: campaign ? [campaign] : [] };
      return { rows: [] };
    }),
    release: vi.fn(),
  };
  return { pool: { connect: async () => customer } as never, consultas: queries };
}
const wrote = (queries: { texto: string }[]) =>
  queries.some((q) => /^(update|delete) prospecting_candidates/.test(q.texto));

describe("selectNaFila: only with the campaign paused", () => {
  it("campaign that does not exist: 404, without writing", async () => {
    const { pool, consultas: queries } = poolOfLie(null);
    await expect(selecionarNaFila(pool, ORG, CAMPAIGN, [COMPANY], false)).rejects.toMatchObject({
      status: 404,
    });
    expect(wrote(queries)).toBe(false);
  });

  it.each(["running", "draft", "completed"])("campaign %s: 409, without writing", async (status) => {
    const { pool, consultas: queries } = poolOfLie({ status, config: { funnel_entry: "on_send" } });
    await expect(selecionarNaFila(pool, ORG, CAMPAIGN, [COMPANY], false)).rejects.toMatchObject({
      status: 409,
    });
    expect(wrote(queries)).toBe(false);
  });

  it("paused without configuration: 409, without writing", async () => {
    const { pool, consultas: queries } = poolOfLie({ status: "paused", config: null });
    await expect(selecionarNaFila(pool, ORG, CAMPAIGN, [COMPANY], true)).rejects.toMatchObject({
      status: 409,
    });
    expect(wrote(queries)).toBe(false);
  });

  it("unmark uses the unmark command, with organization, campaign, ids and operator reason", async () => {
    const { pool, consultas: queries } = poolOfLie({
      status: "paused",
      config: { funnel_entry: "on_send" },
    });
    await selecionarNaFila(pool, ORG, CAMPAIGN, [COMPANY], false);
    const q = queries.find((c) => c.texto === FILA_DESMARCAR_SQL);
    expect(q?.params).toEqual([ORG, CAMPAIGN, [COMPANY], "Not selected by the operator."]);
  });

  it("marking takes `true` for those who create the company only upon sending, and `false` for the old mode or without the key", async () => {
    const modo = async (config: Record<string, unknown>) => {
      const { pool, consultas: queries } = poolOfLie({ status: "paused", config });
      await selecionarNaFila(pool, ORG, CAMPAIGN, [COMPANY], true);
      return queries.find((c) => c.texto === FILA_REMARCAR_SQL)?.params[4];
    };
    expect(await modo({ funnel_entry: "on_send" })).toBe(true);
    expect(await modo({ funnel_entry: "on_start" })).toBe(false);
    expect(await modo({}), "configuração gravada antes da chave existir é o modo antigo").toBe(
      false,
    );
  });
});

describe("discardUnchecked: draft only or paused", () => {
  it.each(["running", "completed"])("campaign %s: 409, without writing", async (status) => {
    const { pool, consultas: queries } = poolOfLie({ status, config: null });
    await expect(descartarDesmarcadas(pool, ORG, CAMPAIGN)).rejects.toMatchObject({ status: 409 });
    expect(wrote(queries)).toBe(false);
  });

  it.each(["draft", "paused"])(
    "campaign %s: deletes with organization, campaign and operator reason",
    async (status) => {
      const { pool, consultas: queries } = poolOfLie({ status, config: null });
      await descartarDesmarcadas(pool, ORG, CAMPAIGN);
      expect(queries.find((c) => c.texto === DESCARTAR_DESMARCADAS_SQL)?.params).toEqual([
        ORG,
        CAMPAIGN,
        "Not selected by the operator.",
      ]);
    },
  );
});

describe("the text of the commands loads the guards in the where itself", () => {
  it("uncheck: only `queued`, from the organization and the campaign", () => {
    const t = plan(FILA_DESMARCAR_SQL);
    expect(t).toContain("where organization_id=$1 and campaign_id=$2");
    expect(t).toContain("status='queued'");
  });

  it("mark: only those who the operator removed — `skipped`, `selected=false` and the exact reason —, and the old way only returns those who already have a conversation", () => {
    const t = plan(FILA_REMARCAR_SQL);
    expect(t).toContain("where organization_id=$1 and campaign_id=$2");
    expect(t).toContain("status='skipped' and selected=false and error=$4");
    expect(t).toContain("($5::boolean or conversation_id is not null)");
  });

  it("exclude: nothing that has ever become a CRM record and never the suppression line", () => {
    const t = plan(DESCARTAR_DESMARCADAS_SQL);
    expect(t).toContain("where organization_id=$1 and campaign_id=$2");
    expect(t).toContain("selected=false");
    expect(t).toContain("contact_id is null and lead_id is null and conversation_id is null");
    expect(t).toContain("suppression_salt is null");
  });
});

describe("sending only takes what is in the queue (worker reading)", () => {
  const worker = fs.readFileSync(
    path.resolve(__dirname, "../../lib/prospecting/worker.ts"),
    "utf8",
  );

  it("the next submission candidate leaves `status='queued'`, so the skipped is never reached", () => {
    const i = worker.indexOf("select * from prospecting_candidates");
    expect(
      i,
      "o worker precisa continuar escolhendo o próximo candidato por consulta",
    ).toBeGreaterThan(-1);
    expect(worker.slice(i, i + 220)).toContain("status='queued'");
  });
});
