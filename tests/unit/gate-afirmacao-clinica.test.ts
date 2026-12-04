import fs from "node:fs";
import path from "node:path";

import type pg from "pg";
import { describe, expect, it, vi } from "vitest";

import { MAX_VETOS_DE_AFIRMACAO_CLINICA } from "@/lib/agent-engine/agent/inbound-turn";
import {
  BEFORE_SEND_GATES,
  clinicalClaimGate,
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

const STATES = "Pela foto, você tem uma micose de unha. Passe uma pomada antifúngica.";

describe("clinicalClaimGate — only armed for those who linked the layer", () => {
  it("armed: vetoes the clinical statement", () => {
    const v = clinicalClaimGate.evaluate(baseCtx({ clinicalClaimEnforced: true, body: STATES }));
    expect(v.pass).toBe(false);
    if (v.pass) throw new Error("inalcançável");
    expect(v.code).toBe("clinical_claim");
    expect(v.reason).toMatch(/say the doctor is the one who evaluates, in a consultation, and offer to book\./);
  });

  it("DISARMED (absent field) is no-op — non-health organization does not feel anything", () => {
    expect(clinicalClaimGate.evaluate(baseCtx({ body: STATES })).pass).toBe(true);
  });

  it("armed + reception routine passes", () => {
    const v = clinicalClaimGate.evaluate(
      baseCtx({
        clinicalClaimEnforced: true,
        body: "You have preferência de dia ou horário? O diagnóstico é feito on consulta.",
      }),
    );
    expect(v.pass).toBe(true);
  });

  it("the detail goes to the trace WITHOUT the text — just the categories", () => {


    const v = clinicalClaimGate.evaluate(baseCtx({ clinicalClaimEnforced: true, body: STATES }));
    if (v.pass) throw new Error("inalcançável");
    expect(v.detail).toEqual({ clinical_kinds: "diagnostico,prescricao" });
    expect(JSON.stringify(v.detail)).not.toMatch(/micose|pomada/);
  });

  it("is in the global chain and is the same exported object", () => {
    expect(BEFORE_SEND_GATES).toContain(clinicalClaimGate);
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
      ...(args.armado ? { enforceClinicalClaim: true } : {}),
      send: async () => ({ kind: "sent", idempotencyKey: "k", messageId: "m" }),
    }),
  };
}

describe("the REAL chain bars clinical assertion — and only when armed", () => {
  it("armada: vetoes at the right gate and the trace only takes the categories", async () => {
    const { run, inserts } = callsChainReal({ body: STATES, armado: true });
    const r = await run;
    expect(r.status).toBe("vetoed");
    if (r.status !== "vetoed") throw new Error("inalcançável");
    expect(r.gate).toBe("clinical_claim");
    expect(r.code).toBe("clinical_claim");
    expect(r.trace).toContainEqual({
      gate: "clinical_claim",
      verdict: "veto",
      code: "clinical_claim",
      detail: { clinical_kinds: "diagnostico,prescricao" },
    });
    const sql = String(inserts.mock.calls[0]?.[0] ?? "");
    expect(sql).toMatch(/insert into before_send_traces/);
  });

  it("UNARMED: the SAME body is sent", async () => {
    const r = await callsChainReal({ body: STATES, armado: false }).run;
    expect(r.status).toBe("sent");
    expect(r.trace).toContainEqual({ gate: "clinical_claim", verdict: "pass" });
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
const SOURCE_PREVIEW = fs.readFileSync(
  path.join(process.cwd(), "lib/agent-engine/agent/preview.ts"),
  "utf8",
);

function bodyExecute(ancora: string, end: string): string {
  const i = SOURCE_INBOUND.indexOf(ancora);
  expect(i, `âncora \`${ancora}\` sumiu do turno`).toBeGreaterThan(-1);
  const j = SOURCE_INBOUND.indexOf(end, i);
  expect(j, `âncora de fim \`${end}\` sumiu`).toBeGreaterThan(i);
  return SOURCE_INBOUND.slice(i, j);
}

describe("gate wiring — organization choice arrives at send_message", () => {
  it("send_message is set by the organization layer, with default off", () => {
    expect(bodyExecute("send_message: tool({", "update_lead_state: tool({")).toMatch(
      /enforceClinicalClaim:\s*camadaLigada\(camadas\.afirmacao_clinica,\s*false\)/,
    );
  });

  it("deterministic follow-up DOES NOT arm — there the veto would be silent drop", () => {
    expect(SOURCE_FOLLOW_UP).not.toMatch(/enforceClinicalClaim/);
  });

  it("send_template DOES NOT arm — the text is from the human and already approved by Meta", () => {
    expect(bodyExecute("send_template: tool({", "search_knowledge: tool({")).not.toMatch(
      /enforceClinicalClaim/,
    );
  });

  it("the fail-safe opens the case and NEVER releases the phrase disarming the gate", () => {


    const body = bodyExecute("send_message: tool({", "update_lead_state: tool({");
    expect(body).toMatch(/chain\.code === 'clinical_claim'/);
    expect(body).toMatch(/clinicalClaimVetoCount \+= 1/);
    expect(body).toMatch(/clinicalClaimVetoCount >= MAX_VETOS_DE_AFIRMACAO_CLINICA/);
    const block = body.slice(body.indexOf("chain.code === 'clinical_claim'"));
    expect(block.slice(0, block.indexOf("internal_vocabulary_leak"))).toMatch(/openCase\(/);
    expect(SOURCE_INBOUND).not.toMatch(/enforceClinicalClaim:\s*false/);
  });

  it("the fail-safe ceiling leaves at least ONE chance for a rewrite", () => {
    expect(MAX_VETOS_DE_AFIRMACAO_CLINICA).toBeGreaterThanOrEqual(2);
  });

  it("the agent's weapon preview is the same as the real shift - otherwise the on-screen test lies", () => {
    expect(SOURCE_PREVIEW).toMatch(/lerCamadasDaOrg/);
    expect(SOURCE_PREVIEW).toMatch(/clinicalClaimEnforced:/);
  });
});
