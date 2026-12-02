import { describe, expect, it, vi } from "vitest";

import { triggerConfigSchema } from "@/lib/followup/api-schemas";
import { createSupabaseSilenceSweepDb, runSilenceSweep, type SilenceSweepDb } from "@/lib/followup/silence-sweep";

const NOW = new Date("2026-09-27T15:00:00.000Z");
const MIN = 60_000;

describe("silence trigger contract", () => {
  const base = { kind: "silence", params: { threshold_minutes: 10 }, cancel_on_reply: true };
  it("accept the ceiling and refuse what goes outside the range", () => {
    expect(triggerConfigSchema.safeParse({ ...base, params: { threshold_minutes: 10, max_silence_minutes: 60 } }).success).toBe(true);
    expect(triggerConfigSchema.safeParse({ ...base, params: { threshold_minutes: 10, max_silence_minutes: 4 } }).success).toBe(false);
    expect(triggerConfigSchema.safeParse({ ...base, params: { threshold_minutes: 10, max_silence_minutes: 10_081 } }).success).toBe(false);
  });
});

describe("silence sweep with ceiling", () => {
  function sweepDb(max?: number) {
    const loadSilentContactIds = vi.fn(async (org: string, cut: string, segment: string[], since?: string) => [] as string[]);
    const db: SilenceSweepDb = {
      loadActiveSilencePointers: async () => [
        { id: "ptr", organization_id: "org", active_version_id: "v1", threshold_minutes: 10, segments: [], ...(max ? { max_silence_minutes: max } : {}) },
      ],
      loadSilentContactIds,
      loadContatosComRetornoVivo: async () => new Set<string>(),
      loadContatosComInscricaoViva: async () => new Set<string>(),
      loadContactIdsEmCooldown: async () => new Set<string>(),
      loadEncerramentosDoFluxo: async () => new Map(),
      loadContatosComPessoaNoComando: async () => new Set<string>(),
      loadTriggerNode: async () => ({ id: "inicio", pedeAgente: false }),
      insertEnrollment: async () => ({ inserted: true }),
    };
    return { db, loadSilentContactIds };
  }
  const gateDb = { loadEnabledPublishedFollowupAgents: async () => [] };

  it("⭐ with ceiling, only asks for those who spoke after (now − ceiling)", async () => {
    const { db, loadSilentContactIds } = sweepDb(60);
    await runSilenceSweep({ db, gateDb, clock: () => NOW });
    expect(loadSilentContactIds).toHaveBeenCalledWith(
      "org",
      new Date(NOW.getTime() - 10 * MIN).toISOString(),
      [],
      new Date(NOW.getTime() - 60 * MIN).toISOString(),
    );
  });

  it("control: homeless, the reading is as usual", async () => {
    const { db, loadSilentContactIds } = sweepDb();
    await runSilenceSweep({ db, gateDb, clock: () => NOW });
    expect(loadSilentContactIds.mock.calls[0]?.[3]).toBeUndefined();
  });
});


function fakeSupabase(responses: unknown[][]) {
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "then") return (ok: (v: unknown) => unknown) => ok({ data: responses.shift() ?? [], error: null });
        return () => proxy;
      },
    },
  ) as Record<string, unknown>;
  return { from: () => proxy } as never;
}

describe("createSupabaseSilenceSweepDb — the PRODUCTION query", () => {
  const conversation = (contact: string, spokeIn: string) => ({
    id: `conv-${contact}`,
    service_revision: 1,
    current_demanda_id: null,
    demandas: null,
    status: "open",
    contact_id: contact,
    last_inbound_at: spokeIn,
    assignee_kind: null,
    bot_silenced_until: null,
    messages: [
      { organization_id: "org", contact_id: contact, conversation_id: `conv-${contact}`, service_revision: 1, demanda_id: null, demanda_revision: null, sent_at: spokeIn },
    ],
    contacts: { tags: [], is_blocked: false, ai_authorized_at: null, phone_number: null, force_human: false },
    sessao: { metadata: { ai_gate_mode: "open" } },
    organizations: { status: "active" },
  });

  it("⭐ whoever spoke before the ceiling is left out; whoever is in the lane enters", async () => {
    const client = fakeSupabase([
      [
        conversation("na-faixa", new Date(NOW.getTime() - 20 * MIN).toISOString()),
        conversation("antigo", new Date(NOW.getTime() - 3 * 60 * MIN).toISOString()),
        conversation("recente-demais", new Date(NOW.getTime() - 5 * MIN).toISOString()),
      ],
    ]);
    const ids = await createSupabaseSilenceSweepDb(client).loadSilentContactIds(
      "org",
      new Date(NOW.getTime() - 10 * MIN).toISOString(),
      [],
      new Date(NOW.getTime() - 60 * MIN).toISOString(),
    );
    expect(ids).toEqual(["na-faixa"]);
  });

  it("control: without a roof, the old one also enters", async () => {
    const client = fakeSupabase([
      [
        conversation("na-faixa", new Date(NOW.getTime() - 20 * MIN).toISOString()),
        conversation("antigo", new Date(NOW.getTime() - 3 * 60 * MIN).toISOString()),
      ],
    ]);
    const ids = await createSupabaseSilenceSweepDb(client).loadSilentContactIds(
      "org",
      new Date(NOW.getTime() - 10 * MIN).toISOString(),
      [],
    );
    expect(ids.sort()).toEqual(["antigo", "na-faixa"]);
  });
});
