// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { requestWithSize } from "@/tests/helpers/pedido-com-tamanho";

import { ROLE_RANK, type Role } from "@/lib/auth/types";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "99999999-9999-4999-8999-999999999999";
const PIPELINE = "44444444-4444-4444-8444-444444444444";
const STAGE = "66666666-6666-4666-8666-666666666666";
const STAGE_X = "77777777-7777-4777-8777-777777777777";
const LEAD = "22222222-2222-4222-8222-222222222222";
const ATTACHMENT = "88888888-8888-4888-8888-888888888888";
const USER = "55555555-5555-4555-8555-555555555555";
const PATH = `${ORG}/leads/${LEAD}/comprovante/${ATTACHMENT}.pdf`;
const ATTACHMENT_ALHEIO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LOADED = "2026-10-24T10:00:00.000Z";


const SETTINGS_OF_ROUTE = {
  fields: [
    { key: "comprovante", label: "Comprovante", type: "file", obrigatorio_em: { etapas: [] } },
    { key: "laudo", label: "Laudo", type: "file" },
    { key: "concorrente", label: "Concorrente", type: "text" },
  ],
};


const REQUIRES_FILE = {
  fields: [
    { key: "comprovante", label: "Comprovante", type: "file", obrigatorio_em: { etapas: [STAGE_X] } },
  ],
};

interface Result {
  data: unknown;
  error: { message: string } | null;
}

const h = vi.hoisted(() => {
  const db: Record<string, Record<string, unknown>[]> = {};
  const upload = vi.fn();
  const audit = vi.fn();
  const activity = vi.fn();
  const patches: Record<string, unknown>[] = [];


  function queryLocal(table: string) {
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    const executes = (): Result => ({
      data: (db[table] ?? []).filter((row) => filters.every((filter) => filter(row))),
      error: null,
    });
    const first = async (): Promise<Result> => {
      const rows = executes().data as Record<string, unknown>[];
      return { data: rows[0] ?? null, error: null };
    };
    const b: Record<string, unknown> = {
      select: () => b,
      order: () => b,
      limit: () => b,
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        return b;
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => (values as unknown[]).includes(row[column]));
        return b;
      },
      update: (patch: Record<string, unknown>) => {
        patches.push(patch);
        return b;
      },
      maybeSingle: first,
      single: first,
      then: (ok: (r: Result) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve(executes()).then(ok, failure),
    };
    return b;
  }

  return { db, consulta: queryLocal, upload, audit, atividade: activity, patches };
});


let roleOfSession: Role = "agent";

let orgOfSession = ORG;

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async (minimum: Role) => {
    if (ROLE_RANK[roleOfSession] < ROLE_RANK[minimum]) {
      return {
        ok: false,
        response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), {
          status: 403,
          headers: { "content-type": "application/json" },
        }),
      };
    }
    return {
      ok: true,
      user: { id: USER, idioma: "pt-BR" },
      org: { orgId: orgOfSession, name: "Org", role: roleOfSession },
    };
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: h.consulta, rpc: () => Promise.resolve({ error: null }) }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: h.consulta,
    rpc: () => Promise.resolve({ error: null }),
    storage: { from: () => ({ upload: h.upload }) },
  }),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: h.atividade,
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  recordActivityFailure: vi.fn(async () => undefined),
}));
vi.mock("@/lib/customer-service/origem", () => ({ observeServiceOrigin: async () => "humano" }));

import { GET, POST } from "@/app/api/v1/leads/[id]/attachments/route";
import { POST as MOVER } from "@/app/api/v1/leads/[id]/move/route";

const ctxOfDeal = { params: Promise.resolve({ id: LEAD }) };

const list = (query = "") =>
  new NextRequest(`http://localhost/api/v1/leads/${LEAD}/attachments${query}`, { method: "GET" });

const moveOrder = (stage: string) =>
  new NextRequest(`http://localhost/api/v1/leads/${LEAD}/move`, {
    method: "POST",
    body: JSON.stringify({
      stage_id: stage,
      position_in_stage: 2000,
      expected_updated_at: LOADED,
    }),
    headers: { "content-type": "application/json" },
  });

function uploadOrder(fields: { file?: File | null; field_key?: string }) {
  const form = new FormData();
  if (fields.field_key) form.set("field_key", fields.field_key);
  if (fields.file) form.set("file", fields.file);
  return requestWithSize(`http://localhost/api/v1/leads/${LEAD}/attachments`, {
    method: "POST",
    body: form,
  });
}

const attachmentOf = (sobrescrever: Record<string, unknown> = {}) => ({
  id: ATTACHMENT,
  organization_id: ORG,
  lead_id: LEAD,
  field_key: "comprovante",
  file_name: "contrato.pdf",
  file_size: 1024,
  mime_type: "application/pdf",
  storage_path: PATH,
  created_at: LOADED,
  ...sobrescrever,
});


function seed(options: { anexos?: Record<string, unknown>[]; settings?: unknown } = {}) {
  for (const key of Object.keys(h.db)) delete h.db[key];
  h.db.crm_leads = [
    {
      id: LEAD,
      organization_id: ORG,
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      status: "open",
      contact_id: null,
      updated_at: LOADED,
      custom_fields: {},
      won_reason: null,
    },
  ];
  h.db.crm_stages = [
    { id: STAGE, pipeline_id: PIPELINE, organization_id: ORG, name: "Income", is_won: false, is_lost: false },
    { id: STAGE_X, pipeline_id: PIPELINE, organization_id: ORG, name: "Documentação", is_won: false, is_lost: false },
  ];
  h.db.crm_pipelines = [{ id: PIPELINE, organization_id: ORG, settings: options.settings ?? REQUIRES_FILE }];
  h.db.organizations = [{ id: ORG, currency: "BRL" }];
  h.db.crm_lead_attachments = options.anexos ?? [attachmentOf()];
}

beforeEach(() => {
  roleOfSession = "agent";
  orgOfSession = ORG;
  seed();
  h.patches.length = 0;
  h.upload.mockReset().mockResolvedValue({ error: null });
  h.audit.mockReset().mockResolvedValue(undefined);
  h.atividade.mockReset().mockResolvedValue({ ok: true });
});

describe("attachment list does not cross organizations (#3431)", () => {
  it("A7: lead from another organization responds 404 (neither 200 nor 403)", async () => {
    roleOfSession = "viewer";
    orgOfSession = ORG_B;

    const res = await GET(list(), ctxOfDeal);

    expect(res.status).toBe(404);
    const body = (await res.json()) as { data?: { files?: unknown[] } };
    expect(body.data?.files).toBeUndefined();
  });

  it("R2: attachment from ANOTHER organization, with the same lead_id, does not enter the list", async () => {
    seed({
      settings: SETTINGS_OF_ROUTE,
      anexos: [
        attachmentOf(),
        attachmentOf({ id: ATTACHMENT_ALHEIO, organization_id: ORG_B, file_name: "intruso.pdf", file_size: 10 }),
      ],
    });

    const res = await GET(list(), ctxOfDeal);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { files?: { id: string; name: string }[] } };
    expect(body.data?.files).toHaveLength(1);
    expect(body.data?.files?.[0]?.name).toBe("contrato.pdf");
  });

  it("R1: with two fields, the `field_key` request returns only its attachment", async () => {
    seed({
      settings: SETTINGS_OF_ROUTE,
      anexos: [
        attachmentOf(),
        attachmentOf({ id: ATTACHMENT_ALHEIO, field_key: "laudo", file_name: "laudo.pdf", file_size: 2048 }),
      ],
    });

    const res = await GET(list("?field_key=comprovante"), ctxOfDeal);

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data?: { files?: { id: string }[] } };
    expect(body.data?.files).toHaveLength(1);
    expect(body.data?.files?.[0]?.id).toBe(ATTACHMENT);
  });
});

describe("upload refuses before Storage (#3431)", () => {
  it("R3: POST without file is 422 and nothing goes to Storage", async () => {
    seed({ settings: SETTINGS_OF_ROUTE });

    const res = await POST(await uploadOrder({ field_key: "comprovante" }), ctxOfDeal);

    expect(res.status).toBe(422);
    expect(h.upload).not.toHaveBeenCalled();
  });

  it("R4: format outside the list is 415 (PDF and image only)", async () => {
    seed({ settings: SETTINGS_OF_ROUTE });

    const res = await POST(
      await uploadOrder({
        field_key: "comprovante",
        file: new File(["conteudo"], "planilha.csv", { type: "text/csv" }),
      }),
      ctxOfDeal,
    );

    expect(res.status).toBe(415);
    expect(h.upload).not.toHaveBeenCalled();
  });
});

describe("moves it along the route charges the file (#3433)", () => {
  it("C1: move to demanding step NO attachment: 422, and nothing is written", async () => {
    seed({ anexos: [] });

    const res = await MOVER(moveOrder(STAGE_X), ctxOfDeal);

    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error?: { code?: string; details?: { faltando?: { chave: string; tipo?: string }[] } };
    };
    expect(body.error?.code).toBe("required_fields_missing");
    expect(body.error?.details?.faltando).toEqual([
      { chave: "comprovante", rotulo: "Comprovante", tipo: "file" },
    ]);

    expect(h.patches.some((patch) => patch.stage_id === STAGE_X)).toBe(false);
  });

  it("C2: move to the demanding step WITH the attachment in the business: passes and the step changes", async () => {
    const res = await MOVER(moveOrder(STAGE_X), ctxOfDeal);

    expect(res.status).toBe(200);
    expect(h.patches[0]).toMatchObject({ stage_id: STAGE_X });
  });
});
