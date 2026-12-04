import { describe, expect, it, vi } from "vitest";

import {
  resolveDestinoDoAgente,
  sincronizaEstagioDoAgente,
  type EstagioCandidato,
} from "@/lib/leads/agent-stage-sync";
import { mirrorLeadStageToCrm, MIRROR_WARN_ONLY } from "@/lib/agent-engine/edge/crm/move-lead-stage";


function pipelineOfClinic(over: Partial<EstagioCandidato> = {}): EstagioCandidato[] {
  return [
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Avaliação", agent_stage_hint: "qualifying", is_archived: false, is_lost: false },
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Procedure", agent_stage_hint: "negotiating", is_archived: false, is_lost: false },
    { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Lost", agent_stage_hint: "lost", is_archived: false, is_lost: true },
    ...(over ? [over as EstagioCandidato] : []),
  ];
}

describe("the agent resolver and the loss step (#917)", () => {
  it("loss step: DO NOT move — the card stays where it is and the reason is the human", () => {
    const destination = resolveDestinoDoAgente(
      pipelineOfClinic(),
      "lost",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(destination).toEqual({
      move: false,
      motivo: "perda_sem_motivo",
      passo: "lost",
      stageName: "Lost",
    });
  });

  it("COMMON stage continues moving (refusal did not become general blockage)", () => {
    const destination = resolveDestinoDoAgente(
      pipelineOfClinic(),
      "negotiating",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(destination).toEqual({
      move: true,
      stageId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      stageName: "Procedure",
    });
  });

  it("it is the bank's COLUMN that decides, never the name of the stage", () => {


    const destination = resolveDestinoDoAgente(
      [
        {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          name: "Lost",
          agent_stage_hint: "lost",
          is_archived: false,
          is_lost: false,
        },
      ],
      "lost",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(destination.move).toBe(true);
  });
});

describe("the funnel mirror translates non-movement into ACTION for the human (#917)", () => {
  const cfg = { supabase: {} as never } as never;

  it("`perda_sem_motivo` is NOT warn-only — it is what makes the caller open the inbox item", async () => {
    expect(MIRROR_WARN_ONLY.has("perda_sem_motivo" as never)).toBe(false);

    const sync = vi.fn(async () => ({ moveu: false as const, motivo: "perda_sem_motivo" as const }));
    const r = await mirrorLeadStageToCrm(
      {} as never,
      cfg,
      { tenantId: "org", leadId: "contato", toStage: "lost" as never },
      { sync: sync as never },
    );

    expect(r.ok).toBe(false);
    if (r.ok) return;


    expect(r.reason).toBe("perda_sem_motivo");
    expect(r.detail).toContain("the destination stage closes the deal as lost, and losing requires a reason the assistant can't choose");
  });

  it("business refusal is NOT an incident: it does not become `crm_error`", async () => {
    const sync = vi.fn(async () => ({ moveu: false as const, motivo: "perda_sem_motivo" as const }));
    const r = await mirrorLeadStageToCrm(
      {} as never,
      cfg,
      { tenantId: "org", leadId: "contato", toStage: "lost" as never },
      { sync: sync as never },
    );
    expect(r.ok ? null : r.reason).not.toBe("crm_error");
    expect(r.ok ? null : r.reason).not.toBe("crm_unavailable");
  });
});

describe("the reopened business that retains the old motif (#917)", () => {
  const LEAD_REOPENED = {
    id: "lead-reaberto",
    organization_id: "org-1",
    pipeline_id: "pipe-1",
    stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    status: "open",
    lost_reason: "price",
    created_at: "2026-01-01T00:00:00Z",
    last_activity_at: null,
  };

  function adminFalse() {
    const writes: string[] = [];
    const admin = {
      rpc: async () => ({ data: null, error: null }),
      from(table: string) {
        const b: Record<string, unknown> = {};
        b.select = () => b;
        b.eq = () => b;
        b.order = () => b;
        b.limit = () => b;
        b.maybeSingle = async () => ({ data: { name: "Avaliação" }, error: null });
        b.update = () => {
          writes.push(`update ${table}`);
          return b;
        };
        b.insert = () => {
          writes.push(`insert ${table}`);
          return b;
        };
        b.then = (ok: (v: unknown) => unknown, error?: (e: unknown) => unknown) =>
          Promise.resolve(
            table === "crm_leads"
              ? { data: [LEAD_REOPENED], error: null }
              : { data: pipelineOfClinic(), error: null },
          ).then(ok, error);
        return b;
      },
    };
    return { admin: admin as never, escritas: writes };
  }

  it("the AI DOES NOT move — the recorded reason is for the PREVIOUS loss, and no one stated this", async () => {
    const { admin, escritas: writes } = adminFalse();

    const r = await sincronizaEstagioDoAgente(admin, {
      organizationId: "org-1",
      contactId: "contato-1",
      passo: "lost",
    });

    expect(r).toMatchObject({ moveu: false, motivo: "perda_sem_motivo" });
    expect(writes).toEqual([]);
  });
});
