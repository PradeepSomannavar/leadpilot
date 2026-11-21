import { describe, expect, it, vi } from "vitest";

import { runSilenceSweep, type SilenceSweepDb } from "./silence-sweep";

function fakeDb(opts: {
  contatosEmCooldown: Set<string>;
  insert?: SilenceSweepDb["insertEnrollment"];
}): SilenceSweepDb {
  return {
    loadActiveSilencePointers: async () => [
      {
        id: "p-1",
        organization_id: "org-1",
        active_version_id: "v-1",
        threshold_minutes: 120,
        segments: [],
      },
    ],
    loadSilentContactIds: async () => ["contato-a", "contato-b"],
    loadContatosComRetornoVivo: async () => new Set<string>(),
    // Pausa de reentrada e pessoa no comando: neutros aqui.
    loadEncerramentosDoFluxo: async () => new Map(),
    loadContatosComPessoaNoComando: async () => new Set<string>(),
    loadContatosComInscricaoViva: async () => new Set<string>(),
    loadTriggerNode: async () => ({ id: "t-1", pedeAgente: false }),
    loadContactIdsEmCooldown: async () => opts.contatosEmCooldown,
    insertEnrollment: opts.insert ?? (async () => ({ inserted: true })),
  };
}

const DEPS_BASE = {
  gateDb: { loadEnabledPublishedFollowupAgents: async () => [] },
  clock: () => new Date("2026-09-25T12:00:00Z"),
};

describe("runSilenceSweep — cooldown pós-conclusão", () => {
  it("contato em cooldown não é reinscrito; o outro, silencioso e livre, é", async () => {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db = fakeDb({ contatosEmCooldown: new Set(["contato-a"]), insert });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_cooldown).toBe(1);
    expect(summary.enrolled).toBe(1);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ contact_id: "contato-b" }));
  });

  it("nenhum contato em cooldown → todos passam para insertEnrollment normalmente", async () => {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db = fakeDb({ contatosEmCooldown: new Set(), insert });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_cooldown).toBe(0);
    expect(summary.enrolled).toBe(2);
    expect(insert).toHaveBeenCalledTimes(2);
  });

  it("todos os contatos silenciosos em cooldown → nenhuma chamada a insertEnrollment (sem gasto)", async () => {
    const insert = vi.fn(async () => ({ inserted: true }));
    const db = fakeDb({ contatosEmCooldown: new Set(["contato-a", "contato-b"]), insert });

    const summary = await runSilenceSweep({ db, ...DEPS_BASE });

    expect(summary.skipped_cooldown).toBe(2);
    expect(summary.enrolled).toBe(0);
    expect(insert).not.toHaveBeenCalled();
  });
});
