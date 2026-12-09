// @vitest-environment node





































import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ error: null }) }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/customer-service/origem", () => ({ observeServiceOrigin: async () => "humano" }));

import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { requiredFieldsRejection, validateRequiredFields } from "@/lib/leads/campos-exigidos";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";


const REQUIRES_FILE = {
  fields: [
    { key: "comprovante", label: "Comprovante", type: "file", obrigatorio_em: { etapas: [STAGE] } },
  ],
};


const REQUIRES_TEXT_AND_FILE = {
  fields: [
    { key: "concorrente", label: "Concorrente", type: "text", obrigatorio_em: { etapas: [STAGE] } },
    { key: "comprovante", label: "Comprovante", type: "file", obrigatorio_em: { etapas: [STAGE] } },
  ],
};

const DESTINATION = { stageId: STAGE, desfecho: null };

const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "user-1" },
  requestId: "req-1",
};

const payloadBase = {
  pipeline_id: PIPELINE,
  stage_id: STAGE,
  title: "Negócio numa etapa que pede documento",
  tags: [],
  source: "manual",
};

type Answer = { data: unknown; error: { message: string } | null };

function supabaseFake(responder: (table: string, metodo: string, order: number) => Answer) {
  const orders: Record<string, number> = {};
  const inserted: Record<string, unknown>[] = [];

  const next = (table: string, metodo: string): Answer => {
    const key = `${table}:${metodo}`;
    orders[key] = (orders[key] ?? 0) + 1;
    return responder(table, metodo, orders[key]);
  };

  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    const chain = () => q;
    for (const name of ["select", "eq", "neq", "is", "order", "limit"]) q[name] = chain;
    q.insert = (row: Record<string, unknown>) => {
      inserted.push(row);
      return q;
    };
    q.update = () => q;
    q.maybeSingle = async () => next(table, "maybeSingle");
    q.single = async () => {
      const r = next(table, "single");
      return r.data === null && r.error === null
        ? { data: { ...inserted.at(-1), id: "ffffffff-ffff-4fff-8fff-ffffffffffff" }, error: null }
        : r;
    };
    q.then = (ok: (v: Answer) => void) => {
      ok(next(table, "lista"));
    };
    return q;
  };

  return { cliente: { from } as never, inseridos: inserted };
}


function creation(settings: unknown) {
  return supabaseFake((table, metodo) => {
    if (table === "crm_stages" && metodo === "maybeSingle") {
      return { data: { id: STAGE, pipeline_id: PIPELINE, organization_id: ORG }, error: null };
    }
    if (table === "crm_pipelines" && metodo === "maybeSingle") {
      return { data: { settings }, error: null };
    }
    if (table === "organizations" && metodo === "maybeSingle") {
      return { data: { currency: "BRL" }, error: null };
    }
    return { data: null, error: null };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the pure ruler — `semAnexosAinda` skips ONLY the file field", () => {
  it("with `semAnexosAinda`, the required file field is not charged", () => {
    const missing = validateRequiredFields({
      lead: { custom_fields: {} },
      settingsDoFunil: REQUIRES_FILE,
      destino: DESTINATION,
      motivoDeGanho: null,
      semAnexosAinda: true,
    }).faltando;

    expect(missing).toEqual([]);
  });

  it("CONTROL: without the option, the SAME ruler continues returning the file", () => {
    const missing = validateRequiredFields({
      lead: { custom_fields: {} },
      settingsDoFunil: REQUIRES_FILE,
      destino: DESTINATION,
      motivoDeGanho: null,
    }).faltando;

    expect(missing.map((field) => field.chave)).toEqual(["comprovante"]);
  });

  it("CONTROL: MOVE continues to charge the file — empty missing, attachment passed", () => {
    const withoutAttachment = validateRequiredFields({
      lead: { custom_fields: {} },
      settingsDoFunil: REQUIRES_FILE,
      destino: DESTINATION,
      motivoDeGanho: null,
      camposComAnexo: new Set<string>(),
    }).faltando;
    expect(withoutAttachment.map((field) => field.chave)).toEqual(["comprovante"]);

    const withAttachment = validateRequiredFields({
      lead: { custom_fields: {} },
      settingsDoFunil: REQUIRES_FILE,
      destino: DESTINATION,
      motivoDeGanho: null,
      camposComAnexo: new Set<string>(["comprovante"]),
    }).faltando;
    expect(withAttachment).toEqual([]);
  });
});

describe("createLeadHandler — create in a step that requires a file", () => {
  it("creates the business directly at the stage that requires the file (it was 422 with no way out)", async () => {
    const { cliente: customer, inseridos: inserted } = creation(REQUIRES_FILE);

    await createLeadHandler(customer, ctx, payloadBase);

    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ stage_id: STAGE, title: payloadBase.title });
  });

  it("CONTROL: required and unfilled TEXT field continues to refuse", async () => {
    const { cliente: customer, inseridos: inserted } = creation(REQUIRES_TEXT_AND_FILE);

    const error = await createLeadHandler(customer, ctx, payloadBase).catch((e: unknown) => e);

    const missing = [{ chave: "concorrente", rotulo: "Concorrente", tipo: "text" as const }];
    expect(error).toMatchObject({
      name: "ApiError",
      status: 422,
      code: "required_fields_missing",
      details: { faltando: missing },
    });

    expect((error as Error).message).toBe(requiredFieldsRejection(missing, undefined).mensagem);
    expect(inserted).toHaveLength(0);
  });

  it("with text AND file required, refusal of creation cites ONLY the text", async () => {
    const { cliente: customer } = creation(REQUIRES_TEXT_AND_FILE);

    const error = await createLeadHandler(customer, ctx, payloadBase).catch((e: unknown) => e);

    const details = (error as { details: { faltando: { chave: string; tipo?: string }[] } }).details;
    expect(details.faltando.map((field) => field.chave)).toEqual(["concorrente"]);

    expect(details.faltando.some((field) => field.tipo === "file")).toBe(false);
  });
});
