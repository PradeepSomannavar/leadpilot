import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";

import { createSupabaseGatilhoCasoDb } from "./gatilho-caso";
import { createSupabaseGatilhoEtapaDb } from "./gatilho-etapa";
import { createSupabaseGatilhoLeadDb } from "./gatilho-lead";
import { createSupabaseGatilhoRetornoDb } from "./gatilho-retorno";
import { createSupabaseSilenceSweepDb, runSilenceSweep, type SilenceSweepDb } from "./silence-sweep";

const SILENCE = { kind: "silence", params: { threshold_minutes: 60 } };

describe("loadActiveSilencePointers", () => {
  it("excludes service scripts despite silence triggers", async () => {
    const rows = [
      { id: "p-followup", organization_id: "o", active_version_id: "v1", trigger_config: SILENCE, surface: "followup" },
      { id: "p-roteiro", organization_id: "o", active_version_id: "v2", trigger_config: SILENCE, surface: "atendimento" },
    ];
    const chain = {
      select: () => chain,
      eq: () => chain,
      not: async () => ({ data: rows, error: null }),
    };
    const admin = { from: () => chain } as unknown as SupabaseClient;
    const pointers = await createSupabaseSilenceSweepDb(admin).loadActiveSilencePointers();
    expect(pointers.map((p) => p.id)).toEqual(["p-followup"]);
  });
});


function adminWith(trigger: unknown): SupabaseClient {
  const rowsLocal = [
    { id: "p-followup", organization_id: "o", active_version_id: "v1", trigger_config: trigger, surface: "followup" },
    { id: "p-roteiro", organization_id: "o", active_version_id: "v2", trigger_config: trigger, surface: "atendimento" },
  ];
  const chainLocal = {
    select: () => chainLocal,
    eq: () => chainLocal,
    not: async () => ({ data: rowsLocal, error: null }),
  };
  return { from: () => chainLocal } as unknown as SupabaseClient;
}

describe("other clock producers also exclude scripts", () => {
  const STAGE = "11111111-1111-4111-8111-111111111111";
  it.each([
    ["etapa", () => createSupabaseGatilhoEtapaDb(adminWith({ kind: "stage_change", params: { stage_id: STAGE } })).carregaPointersDeEtapa("o")],
    ["caso", () => createSupabaseGatilhoCasoDb(adminWith({ kind: "case_opened" })).carregaPointersDeCaso("o")],
    ["lead", () => createSupabaseGatilhoLeadDb(adminWith({ kind: "lead_created" })).carregaPointersDeLead("o")],
    [
      "retorno",
      () =>
        createSupabaseGatilhoRetornoDb(
          adminWith({ kind: "inbound_after_silence", params: { threshold_minutes: 120 } }),
        ).carregaPointersDeRetorno("o"),
    ],
  ])("trigger kind %s", async (_name, load) => {
    const pointers = (await load()) as Array<{ id: string }>;
    expect(pointers.map((p) => p.id)).toEqual(["p-followup"]);
  });
});

describe("runSilenceSweep", () => {
  it("failed pointers skip while others continue scanning", async () => {
    const insert = vi.fn(async (input: { pointer_id: string }) => {
      if (input.pointer_id === "p-ruim") throw new Error("23514 roteiro de atendimento só roda como coletando");
      return { inserted: true };
    });
    const db: SilenceSweepDb = {
      loadActiveSilencePointers: async () => [
        { id: "p-ruim", organization_id: "org-1", active_version_id: "v1", threshold_minutes: 60, segments: [] },
        { id: "p-bom", organization_id: "org-2", active_version_id: "v2", threshold_minutes: 60, segments: [] },
      ],
      loadSilentContactIds: async () => ["contato"],
      loadContatosComRetornoVivo: async () => new Set<string>(),
      loadEncerramentosDoFluxo: async () => new Map(),
      loadContatosComPessoaNoComando: async () => new Set<string>(),
      loadContatosComInscricaoViva: async () => new Set<string>(),
      loadTriggerNode: async () => ({ id: "t", pedeAgente: false }),
      loadContactIdsEmCooldown: async () => new Set(),
      insertEnrollment: insert,
    };
    const summary = await runSilenceSweep({
      db,
      gateDb: { loadEnabledPublishedFollowupAgents: async () => [] },
      clock: () => new Date("2026-09-23T12:00:00Z"),
    });
    expect(summary.pointers_failed).toBe(1);
    expect(summary.enrolled).toBe(1);
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ pointer_id: "p-bom" }));
  });
});
