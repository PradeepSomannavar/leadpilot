import { beforeEach, describe, expect, it, vi } from "vitest";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));
vi.mock("@/lib/atendimento/origem", () => ({
  observeServiceOrigin: vi.fn(async () => null),
}));
const rpcDoAdmin = vi.hoisted(() =>
  vi.fn((_funcao: string, _args: unknown) => Promise.resolve({ error: null })),
);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({ rpc: rpcDoAdmin })),
}));

import { moveLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const FUNIL = "44444444-4444-4444-8444-444444444444";
const ETAPA_A = "55555555-5555-4555-8555-555555555555";
const ETAPA_B = "66666666-6666-4666-8666-666666666666";

const CARREGADO = "2026-09-15T12:00:00.000Z";
/** O `updated_at` logo depois do UPDATE que move a etapa. */
const DEPOIS_DO_MOVE = "2026-09-15T12:00:01.000Z";
/** O `updated_at` depois que o gatilho de `last_activity_at` escreve no lead de novo. */
const DEPOIS_DA_ATIVIDADE = "2026-09-15T12:00:01.500Z";

/** Banco falso com a cascata real: gravar a atividade troca o `updated_at`. */
function bancoFalso(
  statusDepoisDoUpdate = "open",
  settingsDoFunil: unknown = null,
  /** Colunas extras da etapa de destino (`is_won`, por exemplo). */
  stageExtra: Record<string, unknown> = {},
) {
  const banco = { updatedAt: CARREGADO, stageId: ETAPA_A, status: "open" };
  vi.mocked(emitLeadActivity).mockImplementation(async () => {
    banco.updatedAt = DEPOIS_DA_ATIVIDADE;
    return { ok: true } as never;
  });

  const lead = () => ({
    id: LEAD,
    organization_id: ORG,
    pipeline_id: FUNIL,
    stage_id: banco.stageId,
    contact_id: null,
    status: banco.status,
    lost_reason: null,
    updated_at: banco.updatedAt,
    custom_fields: {} as Record<string, unknown>,
    won_reason: null,
  });

  const from = (tabela: string) => {
    if (tabela === "crm_pipelines") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: { settings: settingsDoFunil }, error: null });
      return chain;
    }
    if (tabela === "crm_stages") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = (_col: string, id: string) => {
        chain.id = id;
        return chain;
      };
      chain.order = () => chain;
      chain.limit = () => chain;
      chain.maybeSingle = async () => ({
        data: {
          id: chain.id,
          organization_id: ORG,
          pipeline_id: FUNIL,
          name: "Stage",
          is_lost: false,
          ...stageExtra,
        },
        error: null,
      });
      return chain;
    }
    if (tabela === "crm_lead_activities") {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.order = () => chain;
      chain.limit = async () => ({ data: [], error: null });
      return chain;
    }
    if (tabela === "crm_leads") {
      return {
        select: () => {
          const leitura: Record<string, unknown> = {};
          leitura.eq = () => leitura;
          leitura.order = () => leitura;
          leitura.limit = () => leitura;
          leitura.maybeSingle = async () => ({ data: lead(), error: null });
          return leitura;
        },
        update: (valores: { stage_id: string }) => {
          const escrita: Record<string, unknown> = {};
          escrita.eq = () => escrita;
          escrita.select = () => escrita;
          escrita.maybeSingle = async () => {
            banco.stageId = valores.stage_id;
            banco.updatedAt = DEPOIS_DO_MOVE;
            // O que `trg_crm_lead_close_on_stage` (BEFORE) escreve na mesma linha.
            banco.status = statusDepoisDoUpdate;
            return { data: lead(), error: null };
          };
          return escrita;
        },
      };
    }
    throw new Error(`tabela inesperada: ${tabela}`);
  };

  return { from };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-1",
  idioma: "en",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("moveLeadHandler", () => {
  it("devolve o updated_at FINAL, depois da atividade que o próprio move grava", async () => {
    const devolvido = (await moveLeadHandler(bancoFalso() as never, ctx, LEAD, {
      to_stage_id: ETAPA_B,
      position_in_stage: 1500,
    })) as { stage_id: string; updated_at: string };

    expect(devolvido.stage_id).toBe(ETAPA_B);
    expect(devolvido.updated_at).toBe(DEPOIS_DA_ATIVIDADE);
  });

  const CAMPOS_EXIGIDOS = {
    fields: [
      {
        key: "concorrente",
        label: "Concorrente",
        type: "text",
        obrigatorio_em: { etapas: [ETAPA_B] },
      },
    ],
  };

  it("etapa que exige campo vazio: ApiError 422 required_fields_missing com o faltando", async () => {
    await expect(
      moveLeadHandler(bancoFalso("open", CAMPOS_EXIGIDOS) as never, ctx, LEAD, {
        to_stage_id: ETAPA_B,
      }),
    ).rejects.toMatchObject({
      status: 422,
      code: "required_fields_missing",
      details: { faltando: [{ chave: "concorrente", rotulo: "Concorrente" }] },
    });
  });

  it("funil sem obrigatorio_em continua movendo (controle do critério 3)", async () => {
    const devolvido = (await moveLeadHandler(
      bancoFalso("open", {
        fields: [{ key: "concorrente", label: "Concorrente", type: "text", required: true }],
      }) as never,
      ctx,
      LEAD,
      { to_stage_id: ETAPA_B },
    )) as { stage_id: string };

    expect(devolvido.stage_id).toBe(ETAPA_B);
  });

  it("o evento `lead.stage_changed` leva o status que o gatilho do UPDATE escreveu", async () => {
    await moveLeadHandler(bancoFalso("won") as never, ctx, LEAD, {
      to_stage_id: ETAPA_B,
    });

    expect(rpcDoAdmin).toHaveBeenCalledWith(
      "emit_event",
      expect.objectContaining({
        p_event_type: "lead.stage_changed",
        p_payload: expect.objectContaining({ status: "won" }),
      }),
    );
  });

  const EXIGENTE_NAS_DUAS = {
    fields: [
      {
        key: "concorrente",
        label: "Concorrente",
        type: "text",
        obrigatorio_em: { etapas: [ETAPA_A, ETAPA_B] },
      },
    ],
  };

  it("mesma etapa passa: reordenar dentro da coluna exigente não cai na régua", async () => {
    const devolvido = (await moveLeadHandler(
      bancoFalso("open", EXIGENTE_NAS_DUAS) as never,
      ctx,
      LEAD,
      { to_stage_id: ETAPA_A, position_in_stage: 1500 },
    )) as { stage_id: string };

    // A escrita aconteceu (a posição muda) — o negócio não foi devolvido.
    expect(devolvido.stage_id).toBe(ETAPA_A);
  });

  it("a mudança de etapa de verdade continua barrada (o atalho não vira buraco)", async () => {
    await expect(
      moveLeadHandler(bancoFalso("open", EXIGENTE_NAS_DUAS) as never, ctx, LEAD, {
        to_stage_id: ETAPA_B,
      }),
    ).rejects.toMatchObject({ status: 422, code: "required_fields_missing" });
  });

  it("mesma etapa na coluna Ganho: `won_reason_required` não trava a reordenação", async () => {
    // O negócio antigo da coluna tem `won_reason` nulo — exigir o motivo DELE ao
    // reordenar tornaria o ganho impossível de reordenar para sempre.
    const devolvido = (await moveLeadHandler(
      bancoFalso("open", { won_reason_required: true }, { is_won: true }) as never,
      ctx,
      LEAD,
      { to_stage_id: ETAPA_A, position_in_stage: 2500 },
    )) as { stage_id: string };

    expect(devolvido.stage_id).toBe(ETAPA_A);
  });
});
