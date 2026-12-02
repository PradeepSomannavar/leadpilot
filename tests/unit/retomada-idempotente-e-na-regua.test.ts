import { describe, expect, it } from "vitest";

import { retomarLeadHandler } from "@/app/api/v1/leads/_handler";
import { ApiError } from "@/lib/api/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const ORIGIN = "33333333-3333-4333-8333-333333333333";
const STAGE = "66666666-6666-4666-8666-666666666666";
const ALREADY_RETOMADO = "77777777-7777-4777-8777-777777777777";

function databaseFalse(options: { settings?: Record<string, unknown>; retomadaAberta?: boolean }) {
  const inserts: unknown[] = [];
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    const chain = {
      select: () => chain,
      order: () => chain,
      limit: () => chain,
      eq: (col: string, v: unknown) => {
        filters[col] = v;
        return chain;
      },
      insert: (row: unknown) => {
        inserts.push(row);
        throw new Error("insert não esperado neste teste");
      },
      maybeSingle: async () => {
        if (table === "crm_leads" && filters.retomado_de_lead_id) {
          return {
            data: options.retomadaAberta ? { id: ALREADY_RETOMADO, retomado_de_lead_id: ORIGIN } : null,
            error: null,
          };
        }
        if (table === "crm_leads") {
          return {
            data: {
              id: ORIGIN,
              organization_id: ORG,
              pipeline_id: PIPELINE,
              status: "lost",
              title: "Consultation",
              custom_fields: {},
              tags: [],
            },
            error: null,
          };
        }
        if (table === "crm_pipelines") return { data: { settings: options.settings ?? {} }, error: null };
        throw new Error(`maybeSingle inesperado: ${table}`);
      },
      then: (resolve: (r: unknown) => unknown) => {
        if (table === "crm_stages") {
          return resolve({
            data: [{ id: STAGE, pipeline_id: PIPELINE, is_won: false, is_lost: false, is_archived: false }],
            error: null,
          });
        }
        throw new Error(`lista inesperada: ${table}`);
      },
    };
    return chain;
  };
  return { supabase: { from } as never, inserts };
}

const ctx = { organization_id: ORG, actor: { type: "user" as const, id: "u1" }, requestId: "r1" };

describe("retomarLeadHandler", () => {
  it("second resumption of the same origin returns the one that is already open, without creating another", async () => {
    const { supabase, inserts } = databaseFalse({ retomadaAberta: true });
    const lead = await retomarLeadHandler(supabase, ctx, ORIGIN);
    expect(lead.id).toBe(ALREADY_RETOMADO);
    expect(inserts).toEqual([]);
  });

  it("stage that requires a field that the new business will not have: 422 with missing, nothing created", async () => {
    const { supabase, inserts } = databaseFalse({
      settings: {
        fields: [
          { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [STAGE] } },
        ],
      },
    });
    const error = await retomarLeadHandler(supabase, ctx, ORIGIN).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(422);
    expect((error as ApiError).code).toBe("required_fields_missing");
    expect((error as ApiError).details).toMatchObject({ faltando: [{ chave: "concorrente" }] });
    expect(inserts).toEqual([]);
  });
});
