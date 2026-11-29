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

const LOADED = "2026-09-15T12:00:00.000Z";
/** `updated_at` after the move UPDATE. */
const AFTER_MOVE = "2026-09-15T12:00:01.000Z";
/** `updated_at` after the activity writes to the lead again through the `last_activity_at` trigger. */
const AFTER_ACTIVITY = "2026-09-15T12:00:01.500Z";

function fakeDatabase(
  pipelineSettings: unknown = null,
  stageExtra: Record<string, unknown> = {},
  /** Lead `status` (issue #1538); defaults to open. */
  statusDoLead = "open",
) {
  const database = { updatedAt: LOADED, stageId: STAGE_A, ultimoPatch: null as Record<string, unknown> | null };
  vi.mocked(emitLeadActivity).mockImplementation(async () => {
    database.updatedAt = AFTER_ACTIVITY;
    return { ok: true } as never;
  });

  const lead = () => ({
    id: LEAD_ID,
    organization_id: ORG_ID,
    pipeline_id: PIPELINE_ID,
    stage_id: database.stageId,
    contact_id: null,
    status: statusDoLead,
    updated_at: database.updatedAt,
    custom_fields: {} as Record<string, unknown>,
    won_reason: null,
  });

  const from = (table: string) => {
    if (table === "crm_pipelines") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { settings: pipelineSettings }, error: null }),
      };
      return chain;
    }
    if (table === "crm_stages") {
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
    if (table === "crm_leads") {
      return {
        select: () => {
          const leitura = { eq: () => leitura, maybeSingle: async () => ({ data: lead(), error: null }) };
          return leitura;
        },
        update: (values: { stage_id: string } & Record<string, unknown>) => {
          const write = {
            eq: () => write,
            select: () => write,
            maybeSingle: async () => {
              database.stageId = values.stage_id;
              database.updatedAt = AFTER_MOVE;
              database.ultimoPatch = values;
              return { data: { id: LEAD_ID }, error: null };
            },
          };
          return write;
        },
      };
    }
    throw new Error(`tabela inesperada: ${table}`);
  };

  return { from, rpc: vi.fn(() => Promise.resolve({ error: null })), banco: database };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(createClient).mockResolvedValue(fakeDatabase() as never);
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
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { updated_at: string; stage_id: string } };
    expect(body.data.stage_id).toBe(STAGE_B);
    expect(body.data.updated_at).toBe(AFTER_ACTIVITY);
  });

  const REQUIRED_FIELDS = {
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
    vi.mocked(createClient).mockResolvedValue(fakeDatabase(REQUIRED_FIELDS) as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(422);
    const body = (await response.json()) as {
      error?: { code?: string; details?: { faltando?: { chave: string; rotulo: string }[] } };
    };
    expect(body.error?.code).toBe("required_fields_missing");
    expect(body.error?.details?.faltando).toEqual([
      { chave: "concorrente", rotulo: "Concorrente", tipo: "text" },
    ]);
    // Proof the refusal came BEFORE the update: the stage didn't change.
    const falseValue = fakeDatabase(REQUIRED_FIELDS);
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );
    expect(falseValue.banco.stageId).toBe(STAGE_A);
    expect(falseValue.banco.ultimoPatch).toBeNull();
  });

    it("retry with collected fields: succeeds and writes stage + custom_fields in the SAME update", async () => {
    const falseValue = fakeDatabase(REQUIRED_FIELDS);
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({
        stage_id: STAGE_B,
        position_in_stage: 1500,
        expected_updated_at: LOADED,
        custom_fields: { concorrente: "ACME" },
      }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    // ONE update, with both: the new stage and the filled field.
    expect(falseValue.banco.stageId).toBe(STAGE_B);
    expect(falseValue.banco.ultimoPatch).toMatchObject({
      stage_id: STAGE_B,
      custom_fields: { concorrente: "ACME" },
    });
  });

    it("pipeline without obrigatorio_em behaves exactly as today (control for criterion 3)", async () => {
    // The field has `required: true` (the old asterisk) but NO rule for
    // when to require it: the move still succeeds with an empty field.
    const asteriskOnly = {
      fields: [{ key: "concorrente", label: "Concorrente", type: "text", required: true }],
    };
    vi.mocked(createClient).mockResolvedValue(fakeDatabase(asteriskOnly) as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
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
    const falseValue = fakeDatabase(exigenteNaOrigem);
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_A, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    // The write happened (position changed) — the card wasn't rolled back.
    expect(falseValue.banco.ultimoPatch).toMatchObject({ stage_id: STAGE_A });
  });

    it("same stage in the Won column: `won_reason_required` doesn't block reordering", async () => {
    // The old card in the column has null `won_reason` — requiring ITS reason to
    // reorder would make Won impossible to reorder forever.
    const falseValue = fakeDatabase({ won_reason_required: true }, { is_won: true });
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_A, position_in_stage: 2500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    // And reordering DOESN'T write a reason: no new closure happened.
    expect(falseValue.banco.ultimoPatch?.won_reason).toBeUndefined();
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
    vi.mocked(createClient).mockResolvedValue(fakeDatabase(exigenteNoDestino) as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );
    expect(response.status).toBe(422);
  });
});

describe("POST /move in a pipeline that resumes as a new deal", () => {
    it("closed → open stage returns 409 reabertura_cria_novo and DOES NOT touch the card", async () => {
    const falseValue = fakeDatabase({ reabertura: "novo_negocio" }, {}, "lost");
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string; details?: Record<string, unknown> } };
    expect(body.error.code).toBe("reabertura_cria_novo");
    // The resolution path travels in details, as in the clone's 422.
    expect(body.error.details?.use).toBe("/api/v1/leads/{id}/retomar");
    // No writes: the card remains in its current stage.
    expect(falseValue.banco.stageId).toBe(STAGE_A);
  });

    it("a required stage doesn't open the field dialog before 409: the resume refusal comes first", async () => {
    const pipeline = {
      reabertura: "novo_negocio",
      fields: [
        { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [STAGE_B] } },
      ],
    };
    vi.mocked(createClient).mockResolvedValue(fakeDatabase(pipeline, {}, "lost") as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(409);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("reabertura_cria_novo");
  });

    it("the same scenario in a same_record pipeline resumes as before the issue", async () => {
    const falseValue = fakeDatabase(null, {}, "lost");
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("./route");

    const response = await POST(
      request({ stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(200);
    expect(falseValue.banco.stageId).toBe(STAGE_B);
  });
});

// This test isolates the handler; support authority is exercised in its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
