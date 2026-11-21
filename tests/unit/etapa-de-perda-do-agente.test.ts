import { describe, expect, it, vi } from "vitest";

import {
  resolveDestinoDoAgente,
  sincronizaEstagioDoAgente,
  type EstagioCandidato,
} from "@/lib/leads/agent-stage-sync";
import { mirrorLeadStageToCrm, MIRROR_WARN_ONLY } from "@/lib/agent-engine/edge/crm/move-lead-stage";

/** Um pipeline de clínica: avaliação, procedimento e a etapa de PERDA. */
function funilDaClinica(over: Partial<EstagioCandidato> = {}): EstagioCandidato[] {
  return [
    { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "Avaliação", agent_stage_hint: "qualifying", is_archived: false, is_lost: false },
    { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", name: "Procedure", agent_stage_hint: "negotiating", is_archived: false, is_lost: false },
    { id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", name: "Lost", agent_stage_hint: "lost", is_archived: false, is_lost: true },
    ...(over ? [over as EstagioCandidato] : []),
  ];
}

describe("o resolvedor do agente e a etapa de perda (#917)", () => {
  it("etapa de perda: NÃO move — o card fica onde está e o motivo é do humano", () => {
    const destino = resolveDestinoDoAgente(
      funilDaClinica(),
      "lost",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(destino).toEqual({
      move: false,
      motivo: "perda_sem_motivo",
      passo: "lost",
      stageName: "Lost",
    });
  });

  it("etapa COMUM continua movendo (a recusa não virou bloqueio geral)", () => {
    const destino = resolveDestinoDoAgente(
      funilDaClinica(),
      "negotiating",
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(destino).toEqual({
      move: true,
      stageId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      stageName: "Procedure",
    });
  });

  it("é a COLUNA do banco que decide, nunca o nome da etapa", () => {
    // Mesmo nome "Perdido", `is_lost` falso: etapa comum do tenant que se chama
    // assim por razões dele. Recusar pelo nome pararia um movimento legítimo.
    const destino = resolveDestinoDoAgente(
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
    expect(destino.move).toBe(true);
  });
});

describe("o espelho do funil traduz o não-movimento em AÇÃO para o humano (#917)", () => {
  const cfg = { supabase: {} as never } as never;

  it("`perda_sem_motivo` NÃO é warn-only — é o que faz o caller abrir o item de inbox", async () => {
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
    // O rótulo é ELE MESMO (traduzido da tabela do espelho, não o
    // `crm_error` de "motivo não traduzido: ..."), e o detalhe diz o que falta.
    expect(r.reason).toBe("perda_sem_motivo");
    expect(r.detail).toContain("the destination stage closes the deal as lost, and losing requires a reason the assistant can't choose");
  });

  it("a recusa de negócio NÃO é incidente: não vira `crm_error`", async () => {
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

describe("o negócio reaberto que conserva o motivo antigo (#917)", () => {
  const LEAD_REABERTO = {
    id: "lead-reaberto",
    organization_id: "org-1",
    pipeline_id: "pipe-1",
    stage_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    status: "open",
    lost_reason: "price",
    created_at: "2026-01-01T00:00:00Z",
    last_activity_at: null,
  };

  function adminFalso() {
    const escritas: string[] = [];
    const admin = {
      rpc: async () => ({ data: null, error: null }),
      from(tabela: string) {
        const b: Record<string, unknown> = {};
        b.select = () => b;
        b.eq = () => b;
        b.order = () => b;
        b.limit = () => b;
        b.maybeSingle = async () => ({ data: { name: "Avaliação" }, error: null });
        b.update = () => {
          escritas.push(`update ${tabela}`);
          return b;
        };
        b.insert = () => {
          escritas.push(`insert ${tabela}`);
          return b;
        };
        b.then = (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) =>
          Promise.resolve(
            tabela === "crm_leads"
              ? { data: [LEAD_REABERTO], error: null }
              : { data: funilDaClinica(), error: null },
          ).then(ok, erro);
        return b;
      },
    };
    return { admin: admin as never, escritas };
  }

  it("a IA NÃO move — o motivo gravado é da perda ANTERIOR, e ninguém afirmou o desta", async () => {
    const { admin, escritas } = adminFalso();

    const r = await sincronizaEstagioDoAgente(admin, {
      organizationId: "org-1",
      contactId: "contato-1",
      passo: "lost",
    });

    expect(r).toMatchObject({ moveu: false, motivo: "perda_sem_motivo" });
    expect(escritas).toEqual([]);
  });
});
