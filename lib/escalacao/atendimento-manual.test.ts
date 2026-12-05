import { describe, expect, it, vi } from "vitest";

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  SILENCE_DURATION_MS,
  pauseAiForManualCustomerService,
  pauseAiForManualCustomerServiceDetailed,
  type PauseFailure,
} from "./atendimento-manual";
import { decideEligibility, normalizeTimestamp } from "@/lib/ai/elegibilidade/gate";
import { logger } from "@/lib/logger";

function filesOfIngestion(): string[] {
  const root = join(process.cwd(), "lib");
  const found: string[] = [];
  const consider = (rel: string) => {
    if (existsSync(join(root, rel))) found.push(join("lib", rel));
  };
  for (const direct of readdirSync(root, { withFileTypes: true })) {
    if (!direct.isDirectory()) continue;
    consider(join(direct.name, "ingest.ts"));
    for (const child of readdirSync(join(root, direct.name), { withFileTypes: true })) {
      if (child.isDirectory()) consider(join(direct.name, child.name, "ingest.ts"));
    }
  }
  return found;
}

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";

const T_0 = new Date("2026-09-03T14:00:00.000Z");

function adminStub(
  silencedUntil: string | null,
  failures: { leitura?: string; escrita?: string } = {},
  rowsAffected = 1,
) {
  const updates: Array<Record<string, unknown>> = [];
  const chain = {
    select: () => chain,
    update: (patch: Record<string, unknown>) => {
      updates.push(patch);
      return chain;
    },
    eq: () => chain,
    maybeSingle: () =>
      Promise.resolve(
        failures.leitura
          ? { data: null, error: { message: failures.leitura } }
          : { data: { bot_silenced_until: silencedUntil }, error: null },
      ),
    then: (r: (v: unknown) => unknown) =>
      Promise.resolve({
        data: failures.escrita
          ? null
          : Array.from({ length: rowsAffected }, (_, i) => ({ id: `linha-${i}` })),
        error: failures.escrita ? { message: failures.escrita } : null,
      }).then(r),
  };
  return { admin: { from: vi.fn(() => chain) } as never, updates };
}

/** O instante que a chamada gravou em `bot_silenced_until`. */
function mutedUntil(patch: Record<string, unknown>): Date {
  return new Date(String(patch.bot_silenced_until));
}

function aiSilencedIn(until: Date, when: Date): boolean {
  const d = decideEligibility({
    orgStatus: "active",
    canalDesativado: false,
    modo: "open",
    forceHuman: false,
    contatoInterno: false,
    // #3534: contato comum; a régua da equipe não participa deste isolamento.
    contatoDaEquipe: false,
    aiOptOut: false,
    botSilencedUntil: normalizeTimestamp(until.toISOString()),
    assigneeKind: null,
    iaComDono: false,
    aiAuthorizedAt: null,
    preGoLiveAtivo: false,
    numeroDeTesteAutorizado: false,
    agora: when,
    ttlMs: 21 * 24 * 60 * 60 * 1000,
  });
  return !d.permite && d.motivo === "conversa_silenciada";
}

describe("pausarIaPorAtendimentoManual — both deadline boundaries", () => {
  it("boundary A: conversation IS silenced immediately after human speech", async () => {
    const { admin, updates } = adminStub(null);
    const paused = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    expect(paused).toBe(true);
    expect(updates).toHaveLength(1);

    const oneSecondAfter = new Date(T_0.getTime() + 1000);
    expect(aiSilencedIn(mutedUntil(updates[0]!), oneSecondAfter)).toBe(true);
  });

  it("boundary B: silence EXPIRES and AI resumes automatically", async () => {
    const { admin, updates } = adminStub(null);
    await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    const oneSecondBeforeOfExpire = new Date(T_0.getTime() + SILENCE_DURATION_MS - 1000);
    const oneSecondAfterOfExpire = new Date(T_0.getTime() + SILENCE_DURATION_MS + 1000);
    expect(aiSilencedIn(mutedUntil(updates[0]!), oneSecondBeforeOfExpire)).toBe(true);
    expect(aiSilencedIn(mutedUntil(updates[0]!), oneSecondAfterOfExpire)).toBe(false);
  });

  it("persists EXACTLY now + PRAZO_DO_SILENCIO_MS, never infinity", async () => {
    const { admin, updates } = adminStub(null);
    await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    expect(updates[0]!.bot_silenced_until).not.toBe("infinity");
    expect(mutedUntil(updates[0]!).getTime()).toBe(T_0.getTime() + SILENCE_DURATION_MS);
  });
});

describe("pausarIaPorAtendimentoManual — every human message RENEWS silence", () => {
  it("a second message after 30 minutes extends expiry by 30 minutes", async () => {

    const firstExpiry = new Date(T_0.getTime() + SILENCE_DURATION_MS);
    const thirtyMinAfter = new Date(T_0.getTime() + 30 * 60 * 1000);

    const { admin, updates } = adminStub(firstExpiry.toISOString());
    const renewed = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: thirtyMinAfter,
    });

    expect(renewed).toBe(true);
    expect(updates).toHaveLength(1);
    expect(mutedUntil(updates[0]!).getTime()).toBe(
      thirtyMinAfter.getTime() + SILENCE_DURATION_MS,
    );


    expect(aiSilencedIn(mutedUntil(updates[0]!), firstExpiry)).toBe(true);
  });

  it("handoff trace follows renewal; last_handoff_at is the LATEST speech", async () => {
    const thirtyMinAfterLocal = new Date(T_0.getTime() + 30 * 60 * 1000);
    const { admin, updates } = adminStub(new Date(T_0.getTime() + SILENCE_DURATION_MS).toISOString());
    await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: thirtyMinAfterLocal,
    });

    expect(updates[0]!.last_handoff_at).toBe(thirtyMinAfterLocal.toISOString());
    expect(String(updates[0]!.last_handoff_reason)).toMatch(/Manual support through the channel \(reply outside the CRM\)/);
  });
});

describe("pausarIaPorAtendimentoManual — never SHORTENS longer silence", () => {
  it("formal infinity handoff is NEVER shortened", async () => {
    const { admin, updates } = adminStub("infinity");
    const pausedLocal = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });
    expect(pausedLocal).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it("an existing longer window, e.g. 6h, never regresses to default", async () => {
    const fromNowA6h = new Date(T_0.getTime() + 6 * 60 * 60 * 1000).toISOString();
    const { admin, updates } = adminStub(fromNowA6h);
    const pausedLocal2 = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });
    expect(pausedLocal2).toBe(false);
    expect(updates).toHaveLength(0);
  });

  it("EXPIRED silence is extended again on the next day", async () => {
    const alreadyPassed = new Date(T_0.getTime() - 60_000).toISOString();
    const { admin, updates } = adminStub(alreadyPassed);
    const pausedLocal3 = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });
    expect(pausedLocal3).toBe(true);
    expect(mutedUntil(updates[0]!).getTime()).toBe(T_0.getTime() + SILENCE_DURATION_MS);
  });
});

describe("pausarIaPorAtendimentoManual — no-op and failure cases", () => {
  it("does NOT modify ai_authorized_at / force_human / status / assignee_kind", async () => {
    const { admin, updates } = adminStub(null);
    await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });
    const patch = updates[0] ?? {};
    expect(patch).not.toHaveProperty("ai_authorized_at");
    expect(patch).not.toHaveProperty("ai_authorized_reason");
    expect(patch).not.toHaveProperty("force_human");
    expect(patch).not.toHaveProperty("status");
    expect(patch).not.toHaveProperty("assignee_kind");
  });

  it("missing conversation does nothing", async () => {
    const chain = {
      select: () => chain,
      update: () => chain,
      eq: () => chain,
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
    };
    const admin = { from: vi.fn(() => chain) } as never;
    const pausedLocal4 = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });
    expect(pausedLocal4).toBe(false);
  });

  it("READ failure never throws or crashes ingestion", async () => {
    const { admin, updates } = adminStub(null, { leitura: "boom" });
    await expect(
      pauseAiForManualCustomerService(admin, { organizationId: ORG, conversationId: CONV, agora: T_0 }),
    ).resolves.toBe(false);
    expect(updates).toHaveLength(0);
  });

  it("WRITE failure never throws or crashes ingestion", async () => {
    const { admin } = adminStub(null, { escrita: "boom" });
    await expect(
      pauseAiForManualCustomerService(admin, { organizationId: ORG, conversationId: CONV, agora: T_0 }),
    ).resolves.toBe(false);
  });
});

describe("pausarIaPorAtendimentoManual — pause must be OBSERVABLE (#534)", () => {
  it("zero updated rows are NOT a pause: warns with rows 0 and returns false", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => {});
    try {
      const { admin, updates } = adminStub(null, {}, 0);
      const pausedLocal5 = await pauseAiForManualCustomerService(admin, {
        organizationId: ORG,
        conversationId: CONV,
        agora: T_0,
      });

      expect(pausedLocal5).toBe(false);
      expect(updates).toHaveLength(2);
      expect(updates[1]).toEqual(updates[0]);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("nenhuma linha afetada"),
        expect.objectContaining({ rows: 0 }),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("one updated row is a real pause: writes and returns true", async () => {
    const { admin, updates } = adminStub(null, {}, 1);
    const pausedLocal6 = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    expect(pausedLocal6).toBe(true);
    expect(updates).toHaveLength(1);
  });
});

function adminWithAdjustment(org: { settings?: unknown; erro?: string; lanca?: boolean }) {
  const updates: Array<Record<string, unknown>> = [];
  const conversation = {
    select: () => conversation,
    update: (patch: Record<string, unknown>) => {
      updates.push(patch);
      return conversation;
    },
    eq: () => conversation,
    maybeSingle: () => Promise.resolve({ data: { bot_silenced_until: null }, error: null }),

    then: (r: (v: unknown) => unknown) =>
      Promise.resolve({ data: [{ id: CONV }], error: null }).then(r),
  };
  const organization = {
    select: () => organization,
    eq: () => organization,
    maybeSingle: () => {
      if (org.lanca) throw new Error("rede caiu");
      return Promise.resolve(
        org.erro
          ? { data: null, error: { message: org.erro } }
          : { data: { settings: org.settings ?? {} }, error: null },
      );
    },
  };
  const admin = {
    from: vi.fn((table: string) => (table === "organizations" ? organization : conversation)),
  } as never;
  return { admin, updates };
}

describe("pausarIaPorAtendimentoManual — deadline belongs to the COMPANY (#2005)", () => {
  it("company with 15-minute preference persists now + 15 minutes; AI resumes afterward", async () => {
    const { admin, updates } = adminWithAdjustment({
      settings: { routing: { manual_reply_silence_minutes: 15 } },
    });
    await pauseAiForManualCustomerService(admin, { organizationId: ORG, conversationId: CONV, agora: T_0 });
    const untilLocal = mutedUntil(updates[0]!);
    expect(untilLocal.getTime()).toBe(T_0.getTime() + 15 * 60 * 1000);
    expect(aiSilencedIn(untilLocal, new Date(T_0.getTime() + 14 * 60 * 1000))).toBe(true);
    expect(aiSilencedIn(untilLocal, new Date(T_0.getTime() + 16 * 60 * 1000))).toBe(false);
  });

  it("unconfigured company uses the 60-minute default", async () => {
    const { admin, updates } = adminWithAdjustment({ settings: { routing: { mode: "manual" } } });
    await pauseAiForManualCustomerService(admin, { organizationId: ORG, conversationId: CONV, agora: T_0 });
    expect(mutedUntil(updates[0]!).getTime()).toBe(T_0.getTime() + SILENCE_DURATION_MS);
  });

  it("preference read ERROR still pauses using default", async () => {
    const { admin, updates } = adminWithAdjustment({ erro: "permission denied" });
    await expect(
      pauseAiForManualCustomerService(admin, { organizationId: ORG, conversationId: CONV, agora: T_0 }),
    ).resolves.toBe(true);
    expect(mutedUntil(updates[0]!).getTime()).toBe(T_0.getTime() + SILENCE_DURATION_MS);
  });

  it("THROWING preference read still pauses using default", async () => {
    const { admin, updates } = adminWithAdjustment({ lanca: true });
    await expect(
      pauseAiForManualCustomerService(admin, { organizationId: ORG, conversationId: CONV, agora: T_0 }),
    ).resolves.toBe(true);
    expect(mutedUntil(updates[0]!).getTime()).toBe(T_0.getTime() + SILENCE_DURATION_MS);
  });

  it("durable pause (#off) skips preference reads and stores infinity", async () => {
    const { admin, updates } = adminWithAdjustment({
      settings: { routing: { manual_reply_silence_minutes: 15 } },
    });
    await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
      duravel: true,
    });
    expect(updates[0]!.bot_silenced_until).toBe("infinity");
    expect((admin as unknown as { from: ReturnType<typeof vi.fn> }).from).not.toHaveBeenCalledWith(
      "organizations",
    );
  });
});

function adminWithRace(opts: { linhasPorEscrita: number[]; existencia?: boolean[] }) {
  const updates: Array<Record<string, unknown>> = [];

  const reads: number[] = [];
  let write = 0;
  const chain = {
    select: () => chain,
    update: (patch: Record<string, unknown>) => {
      updates.push(patch);
      return chain;
    },
    eq: () => chain,
    maybeSingle: () => {
      reads.push(1);
      const exists = opts.existencia?.[reads.length - 1] ?? true;
      return Promise.resolve({
        data: exists ? { bot_silenced_until: null } : null,
        error: null,
      });
    },

    then: (r: (v: unknown) => unknown) => {
      const rowsLocal = opts.linhasPorEscrita[write++] ?? 0;
      return Promise.resolve({
        data: Array.from({ length: rowsLocal }, (_, i) => ({ id: `linha-${i}` })),
        error: null,
      }).then(r);
    },
  };

  const organizationLocal = {
    select: () => organizationLocal,
    eq: () => organizationLocal,
    maybeSingle: () => Promise.resolve({ data: { settings: {} }, error: null }),
  };
  const admin = {
    from: vi.fn((tableLocal: string) => (tableLocal === "organizations" ? organizationLocal : chain)),
  } as never;
  return { admin, updates, leituras: reads };
}

describe("pausarIaPorAtendimentoManualDetalhado — zero rows: race versus missing conversation (#534)", () => {
  it("(a) zero rows then successful retry: records pause with ONE extra write", async () => {
    const { admin, updates, leituras: readsLocal } = adminWithRace({ linhasPorEscrita: [0, 1] });

    const result = await pauseAiForManualCustomerServiceDetailed(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    expect(result).toEqual({ pausada: true, gravada: true });

    expect(updates).toHaveLength(2);
    expect(updates[1]).toEqual(updates[0]);

    expect(readsLocal).toHaveLength(2);
  });

  it("(b) zero rows TWICE for an existing conversation: reports race failure", async () => {
    const { admin, updates } = adminWithRace({ linhasPorEscrita: [0, 0] });

    const resultLocal = await pauseAiForManualCustomerServiceDetailed(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    expect(resultLocal).toEqual({ pausada: false, motivo: "corrida_persistente" });

    expect(updates).toHaveLength(2);
  });

  it("(c) missing conversation: distinct reason without retrying writes", async () => {
    const { admin, updates, leituras: readsLocal2 } = adminWithRace({
      linhasPorEscrita: [],
      existencia: [false, false],
    });

    const resultLocal2 = await pauseAiForManualCustomerServiceDetailed(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    expect(resultLocal2).toEqual({ pausada: false, motivo: "conversa_inexistente" });

    expect(updates).toHaveLength(0);

    expect(readsLocal2).toHaveLength(2);
  });

  it("(f) reread finds missing conversation: read race, ONE write", async () => {
    const { admin, updates } = adminWithRace({
      linhasPorEscrita: [1],
      existencia: [false, true],
    });

    const resultLocal3 = await pauseAiForManualCustomerServiceDetailed(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
    });

    expect(resultLocal3).toEqual({ pausada: true, gravada: true });
    expect(updates).toHaveLength(1);
  });

  it("(d) callers receiving failure must NOT assume AI paused", async () => {
    const notices: PauseFailure[] = [];
    const { admin } = adminWithRace({ linhasPorEscrita: [0, 0] });

    const pausedLocal7 = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      canal: "teste",
      agora: T_0,
      avisar: (failure) => {
        notices.push(failure);
      },
    });

    expect(pausedLocal7).toBe(false);

    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      organizationId: ORG,
      conversationId: CONV,
      canal: "teste",
      motivo: "corrida_persistente",
    });
  });

  it("(d2) missing conversation also warns with its OWN reason", async () => {
    const noticesLocal: PauseFailure[] = [];
    const { admin } = adminWithRace({ linhasPorEscrita: [], existencia: [false, false] });

    const pausedLocal8 = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
      avisar: (failureLocal) => {
        noticesLocal.push(failureLocal);
      },
    });

    expect(pausedLocal8).toBe(false);
    expect(noticesLocal.map((a) => a.motivo)).toEqual(["conversa_inexistente"]);
  });

  it("(d3) happy path emits NO warning; warnings indicate failures", async () => {
    const noticesLocal2: PauseFailure[] = [];
    const { admin } = adminWithRace({ linhasPorEscrita: [1] });

    const pausedLocal9 = await pauseAiForManualCustomerService(admin, {
      organizationId: ORG,
      conversationId: CONV,
      agora: T_0,
      avisar: (failureLocal2) => {
        noticesLocal2.push(failureLocal2);
      },
    });

    expect(pausedLocal9).toBe(true);
    expect(noticesLocal2).toHaveLength(0);
  });

  it("(d4) EVERY ingestion call supplies a warning; none ignores false", () => {
    const withPause = filesOfIngestion().filter((rel) =>
      /pausarIa(PorAtendimentoManual|Duravelmente)\(/.test(read(rel)),
    );
    expect(withPause.length, "nenhum ponto de chamada encontrado na ingestão").toBeGreaterThanOrEqual(3);
    for (const rel of withPause) {
      const text = read(rel);
      const calls = text.match(/pausarIa(PorAtendimentoManual|Duravelmente)\(/g) ?? [];
      const noticesLocal3 = text.match(/avisar:/g) ?? [];
      expect(calls.length, `${rel} não chama a pausa?`).toBeGreaterThan(0);

      expect(noticesLocal3.length, `${rel}: chamada de pausa sem aviso`).toBe(calls.length);

      expect(text, rel).toContain("ai.pausa_nao_gravada");
    }
  });
});
