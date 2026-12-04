import { describe, expect, it, vi } from "vitest";

import { runSilenceSweep, type SilencePointer, type SilenceSweepDb } from "./silence-sweep";

function fakeDb(opts: {
  soAutomacao?: Set<string>;
  omitirMetodo?: boolean;
  insert?: SilenceSweepDb["insertEnrollment"];
}): SilenceSweepDb {
  const pointer: SilencePointer = {
    id: "p-1",
    organization_id: "org-1",
    active_version_id: "v-1",
    threshold_minutes: 180,
    segments: [],
  };
  const db: SilenceSweepDb = {
    loadActiveSilencePointers: async () => [pointer],
    loadSilentContactIds: async () => ["so-agradeceu", "lead-frio"],
    loadContatosComRetornoVivo: async () => new Set<string>(),
    loadEncerramentosDoFluxo: async () => new Map(),
    loadContatosComPessoaNoComando: async () => new Set<string>(),
    loadContatosComInscricaoViva: async () => new Set<string>(),
    loadTriggerNode: async () => ({ id: "t-1", pedeAgente: false }),
    loadContactIdsEmCooldown: async () => new Set<string>(),
    insertEnrollment: opts.insert ?? (async () => ({ inserted: true })),
  };
  if (!opts.omitirMetodo) {
    db.loadContatosQueSoResponderamAAutomacao = async (_org, ids) =>
      new Set(ids.filter((id) => (opts.soAutomacao ?? new Set()).has(id)));
  }
  return db;
}

const DEPS_BASE = {
  gateDb: { loadEnabledPublishedFollowupAgents: async () => [] },
  clock: () => new Date("2026-10-28T13:00:00Z"),
};

describe("runSilenceSweep — replies to automation (#3720)", () => {
  it("birthday acknowledgments do NOT enroll; genuinely cold leads do", async () => {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db = fakeDb({ soAutomacao: new Set(["so-agradeceu"]), insert });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_resposta_a_automacao).toBe(1);
    expect(summary.enrolled).toBe(1);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ contact_id: "lead-frio" }));
    expect(insert).not.toHaveBeenCalledWith(expect.objectContaining({ contact_id: "so-agradeceu" }));
  });

  it("guard precedes cooldown so counters report correct reasons", async () => {
    const db = fakeDb({ soAutomacao: new Set(["so-agradeceu"]) });
    db.loadContactIdsEmCooldown = async (_org, _pointer, ids) => new Set(ids);

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_resposta_a_automacao).toBe(1);
    expect(summary.skipped_cooldown).toBe(1);
    expect(summary.enrolled).toBe(0);
  });

  it("legacy adapters without method preserve prior behavior", async () => {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db = fakeDb({ omitirMetodo: true, insert });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_resposta_a_automacao).toBe(0);
    expect(summary.enrolled).toBe(2);
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it("no automation replies means identical flow behavior", async () => {
    const db = fakeDb({ soAutomacao: new Set<string>() });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_resposta_a_automacao).toBe(0);
    expect(summary.enrolled).toBe(2);
  });
});
