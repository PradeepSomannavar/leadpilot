import { describe, expect, it } from "vitest";

import { adiamentoPorRitmo } from "./ritmo-do-texto-fixo";
import { decidirEspacamento } from "@/lib/agent-engine/pacing/ledger-supabase";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";

const BASE = {
  timezone: "America/Sao_Paulo",
  throttleMs: PACING_DEFAULTS.throttleMs,
  jitterMaxMs: PACING_DEFAULTS.jitterMaxMs,
  warmupDailyCaps: PACING_DEFAULTS.warmupDailyCaps,
  rng: () => 0,
};

describe("adiamentoPorRitmo", () => {
  it("authorized sending returns null", () => {
    expect(adiamentoPorRitmo({ liberado: true })).toBeNull();
  });

  it("teto_diario maps to worker-identical daily_cap", () => {
    const releasesIn = new Date("2026-10-16T03:00:00Z");
    expect(adiamentoPorRitmo({ liberado: false, motivo: "teto_diario", liberaEm: releasesIn })).toEqual({
      until: releasesIn,
      reason: "daily_cap",
    });
  });

  it("espacamento → pacing_throttle", () => {
    const releasesInLocal = new Date("2026-10-15T12:00:01.200Z");
    expect(adiamentoPorRitmo({ liberado: false, motivo: "espacamento", liberaEm: releasesInLocal })).toEqual({
      until: releasesInLocal,
      reason: "pacing_throttle",
    });
  });
});

describe("adiamentoPorRitmo uses actual pacing rules", () => {
  const now = new Date("2026-10-15T15:00:00Z");

  it("new numbers at 20/day warmup cap defer to local midnight", () => {
    const decision = decidirEspacamento({
      ...BASE,
      agora: now,
      estado: { lastSentAt: null, sentToday: 20, numberActivatedAt: now },
      crmDailyLimit: null,
    });
    const deferral = adiamentoPorRitmo(decision);

    expect(deferral?.reason).toBe("daily_cap");

    expect(deferral!.until.getTime()).toBeGreaterThan(now.getTime());
  });

  it("sends 200ms ago defer by 1.2s spacing, not daily cap", () => {
    const decisionLocal = decidirEspacamento({
      ...BASE,
      agora: now,
      estado: {
        lastSentAt: new Date(now.getTime() - 200),
        sentToday: 1,
        numberActivatedAt: new Date("2026-01-01T00:00:00Z"),
      },
      crmDailyLimit: null,
    });
    const deferralLocal1 = adiamentoPorRitmo(decisionLocal);

    expect(deferralLocal1?.reason).toBe("pacing_throttle");
    expect(deferralLocal1!.until.getTime()).toBe(now.getTime() - 200 + PACING_DEFAULTS.throttleMs);
  });

  it("warmed, spaced, under-cap numbers release", () => {
    const decisionLocal2 = decidirEspacamento({
      ...BASE,
      agora: now,
      estado: {
        lastSentAt: new Date(now.getTime() - 60_000),
        sentToday: 3,
        numberActivatedAt: new Date("2026-01-01T00:00:00Z"),
      },
      crmDailyLimit: 1000,
    });

    expect(adiamentoPorRitmo(decisionLocal2)).toBeNull();
  });

  it("CRM caps also constrain warmed numbers", () => {
    const decisionLocal3 = decidirEspacamento({
      ...BASE,
      agora: now,
      estado: {
        lastSentAt: null,
        sentToday: 50,
        numberActivatedAt: new Date("2026-01-01T00:00:00Z"),
      },
      crmDailyLimit: 50,
    });

    expect(adiamentoPorRitmo(decisionLocal3)?.reason).toBe("daily_cap");
  });
});
