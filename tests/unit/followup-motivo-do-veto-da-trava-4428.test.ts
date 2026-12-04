import { describe, expect, it, vi } from "vitest";

import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import {
  MOTIVO_DO_VETO_DA_TRAVA_DE_REPETICAO,
  resultadoDoEnvioDoFollowup,
} from "@/lib/agent-engine/edge/crm/send-ledger";
import { evaluateBeforeSend, type GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import { hashNormalized, normalizeCopy } from "@/lib/agent-engine/spinning/engine";


const GENERIC =
  "The assistant finished this step without sending a message. Review the next step.";

/** AI step body — long enough not to fall under the short-copy exemption. */
const BODY =
  "Oi, Maria! Passando para confirmar se você consegue vir na consulta de amanhã às 15h.";

type RowTraco = {
  vetoed_gate: string | null;
  vetoed_code: string | null;
  trace: unknown;
};

function pool(traco: RowTraco | null, statusDoLedger: string[] = []) {
  return {
    query: vi.fn(async (sql: string) => {
      if (/from send_ledger/.test(sql))
        return { rows: statusDoLedger.map((status) => ({ status })) };
      if (/from before_send_traces/.test(sql)) return { rows: traco === null ? [] : [traco] };
      return { rows: [] };
    }),
  };
}


function traceVeto(count: number | undefined) {
  return [
    { gate: "stop", verdict: "pass" },
    { gate: "pacing", verdict: "pass" },
    {
      gate: "spinning",
      verdict: "veto",
      code: "mass_identical",
      ...(count === undefined ? {} : { detail: { matchCount: count } }),
    },
    { gate: "promise", verdict: "skipped" },
  ];
}

describe("cancellation reason names retry lock (#4428)", () => {
  it("the lock veto arrives at the reason with the count it carries", async () => {
    const r = await resultadoDoEnvioDoFollowup(
      pool({
        vetoed_gate: "spinning",
        vetoed_code: "mass_identical",
        trace: traceVeto(3),
      }) as never,
      "org",
      "job",
    );

    expect(r.kind).toBe("skipped");
    const reason = (r as { kind: "skipped"; reason: string }).reason;
    expect(reason).toMatch(/The repetition safeguard \(anti-ban\) held this send:/);
    expect(reason).toMatch(/3 time\(s\)/);
    expect(reason).not.toContain("{n}");
    expect(reason).not.toBe(GENERIC);
  });
});

describe("the lock veto loads the count in the trace (#4428)", () => {

  const context = (): GateContext => ({
    now: new Date("2026-09-07T15:00:00Z"),
    body: BODY,
    optedOut: false,
    provider: DEFAULT_CHANNEL_PROVIDER,
    messagingWindow: { lastInboundAt: new Date("2026-09-07T14:00:00Z") },
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: {
      knobs: SPINNING_DEFAULTS,

      window: [BODY, BODY, BODY].map((text) => ({
        normalizedText: normalizeCopy(text),
        normalizedHash: hashNormalized(normalizeCopy(text)),
      })),
    },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
  });

  it("gate spinning vetoes matchCount in the detail — without it the reason would not have the number", () => {
    const { veto, trace } = evaluateBeforeSend(context());

    expect(veto?.code).toBe("mass_identical");
    const row = trace.find((entry) => entry.gate === "spinning");
    expect(row?.verdict).toBe("veto");
    expect(row?.detail?.matchCount).toBe(3);
  });
});

describe("the other reasons for cancellation continue with today's text (#4428)", () => {
  it("without a registered veto, the reason is the usual generic one", async () => {
    const r = await resultadoDoEnvioDoFollowup(pool(null) as never, "org", "job");

    expect(r).toEqual({ kind: "skipped", reason: GENERIC });
  });

  it("veto of another lock does not become a reason for repetition", async () => {
    const r = await resultadoDoEnvioDoFollowup(
      pool({
        vetoed_gate: "pacing",
        vetoed_code: "daily_cap",
        trace: [{ gate: "pacing", verdict: "veto", code: "daily_cap" }],
      }) as never,
      "org",
      "job",
    );

    expect(r).toEqual({ kind: "skipped", reason: GENERIC });
  });

  it("vetoed ledger line keeps today's branch text", async () => {
    const r = await resultadoDoEnvioDoFollowup(pool(null, ["vetoed"]) as never, "org", "job");

    expect(r).toEqual({
      kind: "skipped",
      reason: "The sending was refused by the service rules.",
    });
  });

  it("lock veto without counting in trace does not invent number", async () => {
    const r = await resultadoDoEnvioDoFollowup(
      pool({
        vetoed_gate: "spinning",
        vetoed_code: "mass_identical",
        trace: traceVeto(undefined),
      }) as never,
      "org",
      "job",
    );

    expect(r).toEqual({ kind: "skipped", reason: GENERIC });
  });
});
