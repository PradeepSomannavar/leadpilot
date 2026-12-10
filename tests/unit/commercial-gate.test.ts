import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { runBeforeSend } from "@/lib/agent-engine/guardrails/before-send";
import type { Logger } from "@/lib/agent-engine/obs/logger";
const ANSWER = "Os óculos custam R$ 299,90.";
const SALES = new Date("2026-07-28T13:00:00Z");

function callsChainReal(args: { body: string; armado: boolean }): {
  run: ReturnType<typeof runBeforeSend>;
  inserts: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
} {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  const inserts = vi.fn().mockResolvedValue({ rows: [{ id: "trace-1" }] });
  const pool = { connect: vi.fn().mockResolvedValue(client), query: inserts } as unknown as pg.Pool;
  const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const send = vi.fn(async () => ({ kind: "sent" as const, idempotencyKey: "k", messageId: "m" }));
  return {
    inserts,
    send,
    run: runBeforeSend({
      pool,
      log,
      tenantId: "00000000-0000-4000-8000-000000000001",
      leadId: "00000000-0000-4000-8000-000000000002",
      jobId: "00000000-0000-4000-8000-000000000003",
      channelSessionId: "00000000-0000-4000-8000-000000000004",
      body: args.body,
      optedOutThisTurn: false,
      crmDailyLimit: null,
      now: SALES,
      rng: () => 0,
      sleep: async () => {},
      ...(args.armado ? { enforceCommercialRestriction: true } : {}),
      send,
    }),
  };
}

describe("the REAL chain blocks commercial response — and only when armed", () => {
  it("armada: vetoes at the right gate and the trace only takes the categories", async () => {
    const { run, inserts, send } = callsChainReal({ body: ANSWER, armado: true });
    const r = await run;
    expect(r.status).toBe("vetoed");
    expect(send).not.toHaveBeenCalled();
    if (r.status !== "vetoed") throw new Error("inalcançável");
    expect(r.gate).toBe("commercial_restriction");
    expect(r.code).toBe("commercial_requires_human");
    expect(r.trace).toContainEqual({
      gate: "commercial_restriction",
      verdict: "veto",
      code: "commercial_requires_human",
      detail: { restricted_kind: "commercial" },
    });
    const sql = String(inserts.mock.calls[0]?.[0] ?? "");
    expect(sql).toMatch(/insert into before_send_traces/);
  });


  it.each(["The price is 30 dollars.", "Total: 299.90 USD", "Hay descuento hoy."])
    ("armed: bars what only the exit strip can take — %s", async (body) => {
      const r = await callsChainReal({ body, armado: true }).run;
      expect(r.status).toBe("vetoed");
    });


  it.each(["O investimento é de 2.500", "Consigo fazer por 1.800 se fechar hoje",
    "Consigo fazer por 1800 se fechar hoje", "Te faço 1800 se fechar hoje", "10 vezes sem juros",
    "Em 12 vezes no cartão", "A mensalidade é 199", "Son 500 pesos"])
    ("armada: price bar without currency — %s", async (body) => {
      const { run, send } = callsChainReal({ body, armado: true });
      const r = await run;
      expect(r.status).toBe("vetoed");
      if (r.status === "vetoed") expect(r.code).toBe("commercial_requires_human");
      expect(send).not.toHaveBeenCalled();
    });

  it.each(["Seu retorno ficou para 15 de outubro de 2026, às 14.30.", "Tome 2 vezes ao dia."])
    ("armada: date and frequency keep coming out — %s", async (body) => {
      expect((await callsChainReal({ body, armado: true }).run).status).toBe("sent");
    });

  it("UNARMED: the SAME body is sent", async () => {
    const r = await callsChainReal({ body: ANSWER, armado: false }).run;
    expect(r.status).toBe("sent");
    expect(r.trace).toContainEqual({ gate: "commercial_restriction", verdict: "pass" });
  });
});

describe("without the argument, the string reads the organization constraint (closed failure)", () => {
  const ORG = "00000000-0000-4000-8000-000000000001";
  function chain(layer: boolean | "falha", extra: Partial<Parameters<typeof runBeforeSend>[0]> = {}) {
    const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
    const readings: unknown[][] = [];
    const pool = {
      connect: vi.fn().mockResolvedValue(client),
      query: vi.fn(async (sql: string, values: unknown[]) => {
        if (sql.includes("org_guardrail_layers")) {
          readings.push(values);
          if (layer === "falha") throw new Error("banco fora do ar");
          return { rows: [{ enabled: layer }] };
        }
        return { rows: [{ id: "trace-1" }] };
      }),
    } as unknown as pg.Pool;
    const send = vi.fn(async () => ({ kind: "sent" as const, idempotencyKey: "k", messageId: "m" }));
    const run = runBeforeSend({
      pool,
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
      tenantId: ORG,
      leadId: "00000000-0000-4000-8000-000000000002",
      jobId: "00000000-0000-4000-8000-000000000003",
      channelSessionId: "00000000-0000-4000-8000-000000000004",
      body: ANSWER,
      optedOutThisTurn: false,
      crmDailyLimit: null,
      now: SALES,
      rng: () => 0,
      sleep: async () => {},
      send,
      ...extra,
    });
    return { run, send, leituras: readings, client };
  }



  it.each([
    ["follow-up", {}],
    ["template", { isTemplate: true }],
  ] as const)("%s with price in an org WITH the restriction: does not leave", async (caseValue, extra) => {
    const { run, send, leituras: readings } = chain(true, extra);
    const r = await run;
    expect(r.status).toBe("vetoed");
    if (r.status === "vetoed") expect(r.code).toBe("commercial_requires_human");
    expect(send).not.toHaveBeenCalled();
    expect(readings).toEqual([[ORG, "restricao_comercial"]]);
  });

  it.each([
    ["follow-up", {}],
    ["template", { isTemplate: true }],
  ] as const)("%s with price in an org WITHOUT the restriction: exit", async (caseValue, extra) => {
    const { run, send } = chain(false, extra);
    expect((await run).status).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
  });

  it("reading configuration that fails: blocks", async () => {
    const { run, send } = chain("falha");
    const r = await run;
    expect(r.status).toBe("vetoed");
    if (r.status === "vetoed") expect(r.code).toBe("commercial_requires_human");
    expect(send).not.toHaveBeenCalled();
  });

  it("priceless body does not consult the organization", async () => {
    const { run, leituras: readings } = chain("falha", { body: "Seu horário ficou para dia 15.10 às 14.30." });
    expect((await run).status).toBe("sent");
    expect(readings).toEqual([]);
  });



  it.each(["approvedReply", "meetingDelivery"] as const)("%s with price and layer on: exits without reading the layer", async (via) => {
    const claim = { worker_id: "w", acquired_at: "2026-07-28T12:59:00Z" };
    const scope = { organizationId: ORG, jobId: "00000000-0000-4000-8000-000000000003", jobClaim: claim };
    const policy = via === "approvedReply"
      ? { current: true, context_current: true, contact_id: "00000000-0000-4000-8000-000000000002",
          conversation_id: "00000000-0000-4000-8000-000000000005",
          channel_session_id: "00000000-0000-4000-8000-000000000004",
          draft_id: "00000000-0000-4000-8000-000000000006", body: ANSWER,
          agent_id: "00000000-0000-4000-8000-000000000007" }
      : { current: true, human_command: true, contact_id: "00000000-0000-4000-8000-000000000002",
          channel_session_id: "00000000-0000-4000-8000-000000000004", force_human: null, ai_opt_out: false,
          ai_gate: null, ai_authorized_at: null, assignee_kind: null, bot_silenced_until: null };
    const { run, send, leituras: readings, client } = chain(true, via === "approvedReply" ? { approvedReply: scope } : { meetingDelivery: scope });
    client.query.mockImplementation(async (sql: string) =>
      /fn_reply_delivery_policy|fn_meet_delivery_policy/.test(sql) ? { rows: [{ policy: policy }] } : { rows: [] });
    const r = await run;
    expect(r.status).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
    expect(readings).toEqual([]);
  });

  it("whoever passes the argument rules it (compatibility: the escalation warning passes false)", async () => {
    const { run, leituras: readings } = chain(true, { enforceCommercialRestriction: false });
    expect((await run).status).toBe("sent");
    expect(readings).toEqual([]);
  });
});
