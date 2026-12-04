import fs from "node:fs";
import path from "node:path";

import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { MAX_VETOS_DE_VOCABULARIO_INTERNO } from "@/lib/agent-engine/agent/inbound-turn";
import {
  BEFORE_SEND_GATES,
  internalVocabularyGate,
  runBeforeSend,
  type GateContext,
} from "@/lib/agent-engine/guardrails/before-send";
import type { Logger } from "@/lib/agent-engine/obs/logger";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";

function baseCtx(overrides: Partial<GateContext> = {}): GateContext {
  return {
    now: new Date("2026-08-04T12:00:00Z"),
    body: "",
    optedOut: false,
    provider: "waha",
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
    ...overrides,
  };
}

describe("internalVocabularyGate — weapon only where there is a model to teach", () => {
  it("vetoes leakage measured when armed", () => {
    const v = internalVocabularyGate.evaluate(
      baseCtx({
        internalVocabularyEnforced: true,
        body: "seu perfil atual é agent, e essa alteração exige permissão de manager",
      }),
    );
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("internal_vocabulary_leak");
  });

  it("DISARMED (missing field) is no-op — the default cannot silence anyone", () => {
    const v = internalVocabularyGate.evaluate(
      baseCtx({ body: "chamei crm_list_webhook_sources e não achei nada" }),
    );
    expect(v.pass).toBe(true);
  });

  it("armed + legitimate speech = pass (the repo's approved model phrase)", () => {
    const v = internalVocabularyGate.evaluate(
      baseCtx({
        internalVocabularyEnforced: true,
        body:
          "A etapa «Retorno pos-cirurgico» ainda não existe no funil, mas não consigo " +
          "criá-la por aqui. Peça para alguém do time adicioná-la no fim do funil.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("the reason for the veto says EXIT and NAME the term, not just the problem", () => {
    const v = internalVocabularyGate.evaluate(
      baseCtx({ internalVocabularyEnforced: true, body: "chamei crm_list_webhook_sources e não achei" }),
    );
    if (v.pass) throw new Error("inalcançável");
    expect(v.reason).toContain("crm_list_webhook_sources");
    expect(v.reason).toMatch(/REWRITE the SAME message swapping the technical term for its EFFECT on their life:/);
  });

  it("the detail goes to the trace WITHOUT the term — just count and category", () => {
    const v = internalVocabularyGate.evaluate(
      baseCtx({ internalVocabularyEnforced: true, body: "erro no webhook do crm_list_leads" }),
    );
    if (v.pass) throw new Error("inalcançável");


    expect(v.detail).toEqual({ leaked_count: 2, leaked_kinds: "arquitetura,snake_case,tool" });
    expect(JSON.stringify(v.detail)).not.toContain("crm_list_leads");
  });

  it("is in the global chain and is the same exported object", () => {

    expect(BEFORE_SEND_GATES).toContain(internalVocabularyGate);
  });
});

const SALES = new Date("2026-07-28T13:00:00Z");

function callsChainReal(args: { body: string; armado: boolean }): {
  run: ReturnType<typeof runBeforeSend>;
  inserts: ReturnType<typeof vi.fn>;
} {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  const inserts = vi.fn().mockResolvedValue({ rows: [{ id: "trace-1" }] });
  const pool = { connect: vi.fn().mockResolvedValue(client), query: inserts } as unknown as pg.Pool;
  const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return {
    inserts,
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
      ...(args.armado ? { enforceInternalVocabulary: true } : {}),
      send: async () => ({ kind: "sent", idempotencyKey: "k", messageId: "m" }),
    }),
  };
}

const VAZA = "chamei crm_list_webhook_sources e não achei nada";

describe("the REAL chain stops the leak — and only when armed", () => {
  it("armada: vetoes at the right gate and the trace line leads to the category", async () => {
    const { run, inserts } = callsChainReal({ body: VAZA, armado: true });
    const r = await run;
    expect(r.status).toBe("vetoed");
    if (r.status !== "vetoed") throw new Error("inalcançável");
    expect(r.gate).toBe("internal_vocabulary");
    expect(r.code).toBe("internal_vocabulary_leak");

    expect(r.trace).toContainEqual({
      gate: "internal_vocabulary",
      verdict: "veto",
      code: "internal_vocabulary_leak",
      detail: { leaked_count: 1, leaked_kinds: "snake_case,tool" },
    });
    const trace = inserts.mock.calls.find((c) => /insert into before_send_traces/.test(String(c[0])));
    expect(trace, "nenhum insert em before_send_traces").toBeDefined();
    expect(trace?.[1]).toContain("internal_vocabulary_leak");
  });

  it("UNARMED: the SAME body is sent — the flag decides, and it arrives", async () => {
    const r = await callsChainReal({ body: VAZA, armado: false }).run;
    expect(r.status).toBe("sent");
    expect(r.trace).toContainEqual({ gate: "internal_vocabulary", verdict: "pass" });
  });
});

const SOURCE_INBOUND = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"),
  "utf8",
);
const SOURCE_FOLLOW_UP = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/followup-turn.ts"),
  "utf8",
);


function bodyExecute(ancora: string, end: string): string {
  const i = SOURCE_INBOUND.indexOf(ancora);
  expect(i, `âncora \`${ancora}\` sumiu do turno`).toBeGreaterThan(-1);
  const j = SOURCE_INBOUND.indexOf(end, i);
  expect(j, `âncora de fim \`${end}\` sumiu`).toBeGreaterThan(i);
  return SOURCE_INBOUND.slice(i, j);
}

describe("gate wiring — armed on the agent, disarmed where the veto would be silence", () => {
  it("send_message ARMS the gate", () => {
    expect(bodyExecute("send_message: tool({", "update_lead_state: tool({"))
      .toMatch(/enforceInternalVocabulary:\s*true/);
  });

  it("deterministic follow-up DOES NOT arm — there the veto is a silent drop", () => {


    expect(SOURCE_FOLLOW_UP).not.toMatch(/enforceInternalVocabulary/);
  });

  it("send_template DOES NOT arm — the text is from the human and already approved by Meta", () => {


    expect(bodyExecute("send_template: tool({", "search_knowledge: tool({"))
      .not.toMatch(/enforceInternalVocabulary/);
  });

  it("fail-safe exists: counts vetoes and, when persisting, releases DISARMING only this gate", () => {


    const body = bodyExecute("send_message: tool({", "update_lead_state: tool({");
    expect(body).toMatch(/chain\.code === 'internal_vocabulary_leak'/);
    expect(body).toMatch(/internalVocabularyVetoCount \+= 1/);
    expect(body).toMatch(/internalVocabularyVetoCount < MAX_VETOS_DE_VOCABULARIO_INTERNO/);
    expect(body).toMatch(/runBeforeSend\(\{[\s\S]*?enforceInternalVocabulary: false/);
  });

  it("fail-safe ceiling leaves at least ONE chance for rewrite before releasing", () => {


    expect(MAX_VETOS_DE_VOCABULARIO_INTERNO).toBeGreaterThanOrEqual(2);
  });
});
