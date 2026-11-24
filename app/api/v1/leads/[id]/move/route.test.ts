import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  registraFalhaDeAtividade: vi.fn(async () => undefined),
}));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const LEAD_ID = "33333333-3333-4333-8333-333333333333";
const PIPELINE_ID = "44444444-4444-4444-8444-444444444444";
const STAGE_A = "55555555-5555-4555-8555-555555555555";
const STAGE_B = "66666666-6666-4666-8666-666666666666";

const CARREGADO = "2026-09-15T12:00:00.000Z";
/** `updated_at` after the move UPDATE. */
const DEPOIS_DO_MOVE = "2026-09-15T12:00:01.000Z";
/** `updated_at` after the activity writes to the lead again through the `last_activity_at` trigger. */
const DEPOIS_DA_ATIVIDADE = "2026-09-15T12:00:01.500Z";

function bancoFalso(
  settingsDoFunil: unknown = null,
  stageExtra: Record<string, unknown> = {},
  /** Lead `status` (issue #1538); defaults to open. */
  statusDoLead = "open",
) {
  const banco = { updatedAt: CARREGADO, stageId: STAGE_A, ultimoPatch: null as Record<string, unknown> | null };
  vi.mocked(emitLeadActivity).mockImplementation(async () => {
    banco.updatedAt = DEPOIS_DA_ATIVIDADE;
    return { ok: true } as never;
  });

  const lead = () => ({
    id: LEAD_ID,
    organization_id: ORG_ID,
    pipeline_id: PIPELINE_ID,
    stage_id: banco.stageId,
    contact_id: null,
    status: statusDoLead,
    updated_at: banco.updatedAt,
    custom_fields: {} as Record<string, unknown>,
    won_reason: null,
  });

  const from = (tabela: string) => {
    if (tabela === "crm_pipelines") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { settings: settingsDoFunil }, error: null }),
      };
      return chain;
    }
    if (tabela === "crm_stages") {
      const chain = {
        select: () => chain,
        eq: (_col: string, id: string) => {
          (chain as { id?: string }).id = id;
          return chain;
        },
        maybeSingle: async () => ({
          data: {
            id: (chain as { id?: string }).id,
            pipeline_id: PIPELINE_ID,
            name: "Stage",
            is_won: false,
            is_lost: false,
            ...stageExtra,
          },
          error: null,
        }),
      };
      return chain;
    }
    if (tabela === "crm_leads") {
      return {
        select: () => {
          const leitura = { eq: () => leitura, maybeSingle: async () => ({ data: lead(), error: null }) };
          return leitura;
        },
        update: (valores: { stage_id: string } & Record<string, unknown>) => {
          const escrita = {
            eq: () => escrita,
            select: () => escrita,
            maybeSingle: async () => {
              banco.stageId = valores.stage_id;
              banco.updatedAt = DEPOIS_DO_MOVE;
              banco.ultimoPatch = valores;
              return { data: { id: LEAD_ID }, error: null };
            },
          };
          return escrita;
        },
      };
    }
    throw new Error(`tabela inesperada: ${tabela}`);
  };

  return { from, rpc: vi.fn(() => Promise.resolve({ error: null })), banco };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(createClient).mockResolvedValue(bancoFalso() as never);
});

function request(body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}/move`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

describe("POST /api/v1/leads/[id]/move", () => {
    it("returns the FINAL updated_at, after the activity written by the move itself", async () => {
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    const corpo = (await response.json()) as { data: { updated_at: string; stage_id: string } };
    expect(corpo.data.stage_id).toBe(STAGE_B);
    expect(corpo.data.updated_at).toBe(DEPOIS_DA_ATIVIDADE);
  });

  const CAMPOS_EXIGIDOS = {
    fields: [
      {
        key: "concorrente",
        label: "Concorrente",
        type: "text",
        obrigatorio_em: { etapas: [STAGE_B] },
      },
    ],
  };

    it("stage requires a missing field: 422 with missing fields, and NOTHING is written", async () => {
    vi.mocked(createClient).mockResolvedValue(bancoFalso(CAMPOS_EXIGIDOS) as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(422);
    const corpo = (await response.json()) as {
      error?: { code?: string; details?: { faltando?: { chave: string; rotulo: string }[] } };
    };
    expect(corpo.error?.code).toBe("required_fields_missing");
    expect(corpo.error?.details?.faltando).toEqual([
      { chave: "concorrente", rotulo: "Concorrente", tipo: "text" },
    ]);
    // Proof the refusal came BEFORE the update: the stage didn't change.
    const falso = bancoFalso(CAMPOS_EXIGIDOS);
    vi.mocked(createClient).mockResolvedValue(falso as never);
    await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );
    expect(falso.banco.stageId).toBe(STAGE_A);
    expect(falso.banco.ultimoPatch).toBeNull();
  });

    it("retry with collected fields: succeeds and writes stage + custom_fields in the SAME update", async () => {
    const falso = bancoFalso(CAMPOS_EXIGIDOS);
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({
        stage_id: STAGE_B,
        position_in_stage: 1500,
        expected_updated_at: CARREGADO,
        custom_fields: { concorrente: "ACME" },
      }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    // ONE update, with both: the new stage and the filled field.
    expect(falso.banco.stageId).toBe(STAGE_B);
    expect(falso.banco.ultimoPatch).toMatchObject({
      stage_id: STAGE_B,
      custom_fields: { concorrente: "ACME" },
    });
  });

    it("pipeline without obrigatorio_em behaves exactly as today (control for criterion 3)", async () => {
    // The field has `required: true` (the old asterisk) but NO rule for
    // when to require it: the move still succeeds with an empty field.
    const soAsterisco = {
      fields: [{ key: "concorrente", label: "Concorrente", type: "text", required: true }],
    };
    vi.mocked(createClient).mockResolvedValue(bancoFalso(soAsterisco) as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );
    expect(response.status).toBe(200);
  });

    it("same stage succeeds: reordering within a column that requires a field doesn't trigger the rule", async () => {
    const exigenteNaOrigem = {
      fields: [
        {
          key: "concorrente",
          label: "Concorrente",
          type: "text",
          obrigatorio_em: { etapas: [STAGE_A] },
        },
      ],
    };
    const falso = bancoFalso(exigenteNaOrigem);
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_A, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    // The write happened (position changed) — the card wasn't rolled back.
    expect(falso.banco.ultimoPatch).toMatchObject({ stage_id: STAGE_A });
  });

    it("same stage in the Won column: `won_reason_required` doesn't block reordering", async () => {
    // The old card in the column has null `won_reason` — requiring ITS reason to
    // reorder would make Won impossible to reorder forever.
    const falso = bancoFalso({ won_reason_required: true }, { is_won: true });
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_A, position_in_stage: 2500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    // And reordering DOESN'T write a reason: no new closure happened.
    expect(falso.banco.ultimoPatch?.won_reason).toBeUndefined();
  });

    it("a real stage change remains blocked by the rule (the shortcut doesn't become a hole)", async () => {
    // The requirement is on the DESTINATION stage — that's the one the card enters.
    const exigenteNoDestino = {
      fields: [
        {
          key: "concorrente",
          label: "Concorrente",
          type: "text",
          obrigatorio_em: { etapas: [STAGE_B] },
        },
      ],
    };
    vi.mocked(createClient).mockResolvedValue(bancoFalso(exigenteNoDestino) as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );
    expect(response.status).toBe(422);
  });
});

describe("POST /move in a pipeline that resumes as a new deal", () => {
    it("closed → open stage returns 409 reabertura_cria_novo and DOES NOT touch the card", async () => {
    const falso = bancoFalso({ reabertura: "novo_negocio" }, {}, "lost");
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(409);
    const corpo = (await response.json()) as { error: { code: string; details?: Record<string, unknown> } };
    expect(corpo.error.code).toBe("reabertura_cria_novo");
    // The resolution path travels in details, as in the clone's 422.
    expect(corpo.error.details?.use).toBe("/api/v1/leads/{id}/retomar");
    // No writes: the card remains in its current stage.
    expect(falso.banco.stageId).toBe(STAGE_A);
  });

    it("a required stage doesn't open the field dialog before 409: the resume refusal comes first", async () => {
    const funil = {
      reabertura: "novo_negocio",
      fields: [
        { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [STAGE_B] } },
      ],
    };
    vi.mocked(createClient).mockResolvedValue(bancoFalso(funil, {}, "lost") as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(409);
    const corpo = (await response.json()) as { error: { code: string } };
    expect(corpo.error.code).toBe("reabertura_cria_novo");
  });

    it("the same scenario in a same_record pipeline resumes as before the issue", async () => {
    const falso = bancoFalso(null, {}, "lost");
    vi.mocked(createClient).mockResolvedValue(falso as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: CARREGADO }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    expect(falso.banco.stageId).toBe(STAGE_B);
  });
});

// This test isolates the handler; support authority is exercised in its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
