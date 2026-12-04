import { describe, expect, it, vi } from "vitest";

import { runSilenceSweep, type SilenceSweepDb } from "./silence-sweep";

const ORG = "org-1";
const NUMBER_A = "numero-a";
const NUMBER_B = "numero-b";
const AGENT_A = "agente-a";
const AGENT_B = "agente-b";

interface FakeOpts {
  comCanal: boolean;
}

function fakeDb({ comCanal: withChannel }: FakeOpts): { db: SilenceSweepDb; insert: ReturnType<typeof vi.fn> } {
  const insert = vi.fn(async () => ({ inserted: true }));
  const db: SilenceSweepDb = {
    loadActiveSilencePointers: async () => [
      { id: "fluxo-a", organization_id: ORG, active_version_id: "versao-a", threshold_minutes: 120, segments: [] },
      { id: "fluxo-b", organization_id: ORG, active_version_id: "versao-b", threshold_minutes: 120, segments: [] },
    ],
    loadSilentContactIds: async () => ["contato-a", "contato-b"],
    loadContatosComRetornoVivo: async () => new Set<string>(),
    loadEncerramentosDoFluxo: async () => new Map(),
    loadContatosComPessoaNoComando: async () => new Set<string>(),
    loadContatosComInscricaoViva: async () => new Set<string>(),
    loadTriggerNode: async (_orgId, versionId) => ({ id: `trigger-${versionId}`, pedeAgente: true }),
    loadContactIdsEmCooldown: async () => new Set<string>(),
    insertEnrollment: insert,
  };
  if (withChannel) {


    db.loadCanalDoSilencioso = async () => new Map([
      ["contato-a", NUMBER_A],
      ["contato-b", NUMBER_B],
    ]);
  }
  return { db, insert };
}


const GATE = {
  loadEnabledPublishedFollowupAgents: async () => [
    { agentId: AGENT_A, pointerIds: ["fluxo-a"], channelSessionIds: [NUMBER_A] },
    { agentId: AGENT_B, pointerIds: ["fluxo-b"], channelSessionIds: [NUMBER_B] },
  ],
};

const CLOCK = () => new Date("2026-11-03T12:00:00Z");

describe("#3852 — silence sweep selects agents by conversation channel", () => {
  it("each flow enrolls ONLY its number's silent contacts with its agent", async () => {
    const { db, insert } = fakeDb({ comCanal: true });

    const summary = await runSilenceSweep({ db, gateDb: GATE, clock: CLOCK });

    const enrollments = insert.mock.calls.map(([input]) => input as {
      pointer_id: string;
      contact_id: string;
      agent_id: string | null;
    });


    expect(
      enrollments
        .map((i) => `${i.pointer_id}:${i.contact_id}:${i.agent_id}`)
        .sort(),
    ).toEqual(["fluxo-a:contato-a:agente-a", "fluxo-b:contato-b:agente-b"]);
    expect(summary.enrolled).toBe(2);

    expect(summary.skipped_sem_agente_no_canal).toBe(2);
  });

  it("legacy channel-unaware adapters retain both-flow/both-contact behavior", async () => {
    const { db, insert } = fakeDb({ comCanal: false });

    const summary = await runSilenceSweep({ db, gateDb: GATE, clock: CLOCK });

    expect(insert).toHaveBeenCalledTimes(4);
    expect(summary.enrolled).toBe(4);
    expect(summary.skipped_sem_agente_no_canal).toBe(0);

    const byFlow = new Map<string, Set<string | null>>();
    for (const [inputLocal] of insert.mock.calls) {
      const e = inputLocal as { pointer_id: string; agent_id: string | null };
      const set = byFlow.get(e.pointer_id) ?? new Set();
      set.add(e.agent_id);
      byFlow.set(e.pointer_id, set);
    }
    expect(byFlow.get("fluxo-a")).toEqual(new Set([AGENT_A]));
    expect(byFlow.get("fluxo-b")).toEqual(new Set([AGENT_B]));
  });

  it("known channels without agents never enroll number B's silent contact", async () => {
    const { db, insert } = fakeDb({ comCanal: true });

    const gateOnlyInA = {
      loadEnabledPublishedFollowupAgents: async () => [
        { agentId: AGENT_A, pointerIds: ["fluxo-a", "fluxo-b"], channelSessionIds: [NUMBER_A] },
      ],
    };

    const summary = await runSilenceSweep({ db, gateDb: gateOnlyInA, clock: CLOCK });

    const targets = insert.mock.calls.map(([inputLocal2]) => (inputLocal2 as { contact_id: string }).contact_id);
    expect(targets).toEqual(["contato-a", "contato-a"]);
    expect(summary.skipped_sem_agente_no_canal).toBe(2);
  });
});
