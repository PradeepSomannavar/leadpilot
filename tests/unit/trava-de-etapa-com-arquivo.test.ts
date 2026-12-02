import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { retomarLeadHandler } from "@/app/api/v1/leads/_handler";
import { ApiError } from "@/lib/api/types";
import { requireRole } from "@/lib/auth/require-role";
import { emitLeadActivity } from "@/lib/leads/activity-emitter";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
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
const STAGE = "55555555-5555-4555-8555-555555555555";
const STAGE_B = "66666666-6666-4666-8666-666666666666";

const LOADED = "2026-09-15T12:00:00.000Z";
const AFTER_MOVE = "2026-09-15T12:00:01.000Z";


const VOUCHER = {
  key: "voucher",
  label: "Voucher da emissão",
  type: "file" as const,
  obrigatorio_em: { etapas: [STAGE_B] },
};


interface DatabaseFalse {
  stageId: string;
  ultimoPatch: Record<string, unknown> | null;
  leiturasDeAnexo: number;
}

function databaseFalse(
  settings: unknown = null,
  options: {

    anexos?: readonly { field_key: string }[];
    stageExtra?: Record<string, unknown>;
  } = {},
): { from: (table: string) => unknown; rpc: () => Promise<{ error: null }>; banco: DatabaseFalse } {
  const attachments = options.anexos ?? [];
  const database: DatabaseFalse = { stageId: STAGE, ultimoPatch: null, leiturasDeAnexo: 0 };
  vi.mocked(emitLeadActivity).mockImplementation(async () => ({ ok: true }) as never);

  const lead = () => ({
    id: LEAD_ID,
    organization_id: ORG_ID,
    pipeline_id: PIPELINE_ID,
    stage_id: database.stageId,
    contact_id: null,
    status: "open",
    updated_at: LOADED,
    custom_fields: {} as Record<string, unknown>,
    won_reason: null,
  });

  const from = (table: string): unknown => {
    if (table === "crm_pipelines") {
      const chain = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => ({ data: { settings }, error: null }),
      };
      return chain;
    }
    if (table === "crm_lead_attachments") {
      database.leiturasDeAnexo += 1;
      const chain = {
        select: () => chain,
        eq: () => chain,
        then: (resolve: (answer: unknown) => unknown) =>
          resolve({ data: attachments.map((row) => ({ ...row })), error: null }),
      };
      return chain;
    }
    if (table === "crm_stages") {
      const chain = {
        select: () => chain,
        eq: (column: string, id: string) => {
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
            ...options.stageExtra,
          },
          error: null,
        }),
      };
      return chain;
    }
    if (table === "crm_leads") {
      return {
        select: () => {
          const reading = { eq: () => reading, maybeSingle: async () => ({ data: lead(), error: null }) };
          return reading;
        },
        update: (values: { stage_id: string } & Record<string, unknown>) => {
          const write = {
            eq: () => write,
            select: () => write,
            maybeSingle: async () => {
              database.stageId = values.stage_id;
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

  return { from, rpc: () => Promise.resolve({ error: null }), banco: database };
}

function request(body: Record<string, unknown>): NextRequest {
  return new NextRequest(`http://localhost/api/v1/leads/${LEAD_ID}/move`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

const MOVE = { stage_id: STAGE_B, position_in_stage: 1500, expected_updated_at: LOADED };

type BodyOfRefusal = {
  error?: {
    code?: string;
    message?: string;
    details?: { faltando?: { chave: string; rotulo: string; tipo?: string }[] };
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  } as never);
  vi.mocked(createClient).mockResolvedValue(databaseFalse() as never);
});

describe("POST /api/v1/leads/[id]/move — the step that requires file", () => {
  it("no attachment in required field: 422 names the field and NOTHING is written", async () => {
    const falseValue = databaseFalse({ fields: [VOUCHER] });
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");

    const response = await POST(request(MOVE), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(422);
    const bodyLocal = (await response.json()) as BodyOfRefusal;
    expect(bodyLocal.error?.code).toBe("required_fields_missing");


    expect(bodyLocal.error?.details?.faltando).toEqual([
      { chave: "voucher", rotulo: "Voucher da emissão", tipo: "file" },
    ]);

    expect(bodyLocal.error?.message).toContain("Voucher da emissão");

    expect(falseValue.banco.leiturasDeAnexo).toBe(1);
    expect(falseValue.banco.stageId).toBe(STAGE);
    expect(falseValue.banco.ultimoPatch).toBeNull();
  });

  it("with the file attached in the field: pass and the step changes", async () => {
    const falseValue = databaseFalse({ fields: [VOUCHER] }, { anexos: [{ field_key: "voucher" }] });
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");

    const response = await POST(request(MOVE), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(200);
    expect(falseValue.banco.stageId).toBe(STAGE_B);
    expect(falseValue.banco.ultimoPatch).toMatchObject({ stage_id: STAGE_B });
  });

  it("attachment in ANOTHER field does not satisfy: the file key is that of the required field", async () => {
    const falseValue = databaseFalse(
      { fields: [VOUCHER] },
      { anexos: [{ field_key: "comprovante" }, { field_key: "contrato" }] },
    );
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");

    const response = await POST(request(MOVE), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(422);
    const bodyLocal = (await response.json()) as BodyOfRefusal;
    expect(bodyLocal.error?.details?.faltando?.map((field) => field.chave)).toEqual(["voucher"]);
  });

  it("`custom_fields` with file key does not replace attachment", async () => {


    const falseValue = databaseFalse({ fields: [VOUCHER] });
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");

    const response = await POST(
      request({ ...MOVE, custom_fields: { voucher: "ok.pdf" } }),
      { params: Promise.resolve({ id: LEAD_ID }) },
    );

    expect(response.status).toBe(422);
    expect(falseValue.banco.ultimoPatch).toBeNull();
  });

  it("file field that the target step does NOT require does not block (control)", async () => {
    const falseValue = databaseFalse({
      fields: [{ ...VOUCHER, obrigatorio_em: { etapas: [STAGE] } }],
    });
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");

    const response = await POST(request(MOVE), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(200);
    expect(falseValue.banco.stageId).toBe(STAGE_B);
  });

  it("required TEXT field keeps blocking, even with the file in place (control)", async () => {


    const falseValue = databaseFalse(
      {
        fields: [
          VOUCHER,
          {
            key: "concorrente",
            label: "Concorrente",
            type: "text",
            obrigatorio_em: { etapas: [STAGE_B] },
          },
        ],
      },
      { anexos: [{ field_key: "voucher" }] },
    );
    vi.mocked(createClient).mockResolvedValue(falseValue as never);
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");

    const response = await POST(request(MOVE), { params: Promise.resolve({ id: LEAD_ID }) });

    expect(response.status).toBe(422);
    const bodyLocal = (await response.json()) as BodyOfRefusal;
    expect(bodyLocal.error?.details?.faltando).toEqual([
      { chave: "concorrente", rotulo: "Concorrente", tipo: "text" },
    ]);
  });

  it("GAIN step that requires the file follows the same rule: without attachment 422, with attachment 200", async () => {


    const gainRequiresFile = {
      fields: [{ key: "voucher", label: "Voucher da emissão", type: "file", obrigatorio_em: { ao_ganhar: true } }],
    };
    const { POST } = await import("@/app/api/v1/leads/[id]/move/route");

    const withoutAttachment = databaseFalse(gainRequiresFile, { stageExtra: { is_won: true } });
    vi.mocked(createClient).mockResolvedValue(withoutAttachment as never);
    const refused = await POST(request(MOVE), { params: Promise.resolve({ id: LEAD_ID }) });
    expect(refused.status).toBe(422);
    expect(((await refused.json()) as BodyOfRefusal).error?.details?.faltando?.[0]?.chave).toBe(
      "voucher",
    );
    expect(withoutAttachment.banco.ultimoPatch).toBeNull();

    const withAttachment = databaseFalse(gainRequiresFile, {
      stageExtra: { is_won: true },
      anexos: [{ field_key: "voucher" }],
    });
    vi.mocked(createClient).mockResolvedValue(withAttachment as never);
    const accepted = await POST(request(MOVE), { params: Promise.resolve({ id: LEAD_ID }) });
    expect(accepted.status).toBe(200);
    expect(withAttachment.banco.stageId).toBe(STAGE_B);
  });
});

describe("the resumption enters the step that requires archive (creation, #3433)", () => {
  const ORIGIN = "77777777-7777-4777-8777-777777777777";
  const StageLocal = "88888888-8888-4888-8888-888888888888";
  const ARRIVED_IN_CREATION = "chegou-na-criacao";

  function databaseOfResume(settings: unknown) {
    const from = (table: string) => {
      const filters: Record<string, unknown> = {};
      const chain = {
        select: () => chain,
        order: () => chain,
        limit: () => chain,
        eq: (columnLocal: string, value: unknown) => {
          filters[columnLocal] = value;
          return chain;
        },
        insert: () => {
          throw new Error(ARRIVED_IN_CREATION);
        },
        maybeSingle: async () => {
          if (table === "crm_leads" && filters.retomado_de_lead_id) return { data: null, error: null };
          if (table === "crm_leads") {
            return {
              data: {
                id: ORIGIN,
                organization_id: ORG_ID,
                pipeline_id: PIPELINE_ID,
                status: "lost",
                title: "Consultation",
                custom_fields: {},
                tags: [],
              },
              error: null,
            };
          }
          if (table === "crm_pipelines") return { data: { settings }, error: null };

          throw new Error(ARRIVED_IN_CREATION);
        },
        then: (resolve: (answer: unknown) => unknown) => {
          if (table === "crm_stages") {
            return resolve({
              data: [
                { id: StageLocal, pipeline_id: PIPELINE_ID, is_won: false, is_lost: false, is_archived: false },
              ],
              error: null,
            });
          }
          throw new Error(`lista inesperada: ${table}`);
        },
      };
      return chain;
    };
    return { from } as never;
  }

  const ctx = {
    organization_id: ORG_ID,
    actor: { type: "user" as const, id: USER_ID },
    requestId: "r-2829-f2",
  };

  it("the required file does NOT refuse resumption; she arrives on the path of creation", async () => {
    const supabase = databaseOfResume({
      fields: [{ ...VOUCHER, obrigatorio_em: { etapas: [StageLocal] } }],
    });

    const error = await retomarLeadHandler(supabase, ctx, ORIGIN).catch((e: unknown) => e);



    expect(error).not.toBeInstanceOf(ApiError);
    expect((error as Error).message).toBe(ARRIVED_IN_CREATION);
  });

  it("required TEXT field keeps refusing to resume (control)", async () => {


    const supabase = databaseOfResume({
      fields: [
        { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [StageLocal] } },
      ],
    });

    const error = await retomarLeadHandler(supabase, ctx, ORIGIN).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("required_fields_missing");
    expect((error as ApiError).details).toMatchObject({ faltando: [{ chave: "concorrente" }] });
  });
});
