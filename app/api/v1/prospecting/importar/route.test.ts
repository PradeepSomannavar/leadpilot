// @vitest-environment node
//
// Real multipart (File/FormData) requires the Node realm: jsdom (the project
// default) has its own File/FormData, which NextRequest cannot read. Same
// finding as in `app/api/v1/products/import/route.test.ts`.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";

const deps = vi.hoisted(() => ({
  support: vi.fn(),
  requireRole: vi.fn(),
  validateBearerToken: vi.fn(),
  checkRateLimit: vi.fn(),
  importar: vi.fn(),
  previa: vi.fn(),
  pool: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.requireRole }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: deps.pool }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: deps.checkRateLimit }));
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: deps.validateBearerToken };
});
vi.mock("@/lib/prospecting/store", () => ({
  importarPlanilha: deps.importar,
  previaDaPlanilha: deps.previa,
}));

import { POST } from "./route";
import { audit } from "@/lib/audit";
import { montarPrevia, type LeituraComMotivos } from "@/lib/prospecting/importacao-previa";

const ORG_DA_AUTH = "99999999-9999-4999-8999-999999999999";
const ORG_DO_FORMULARIO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
const FILENAME = "lista-da-maria-silva.csv";

const THREE_ROW_CSV = [
  "empresa;telefone;site",
  "Padaria Um;(11) 99999-0001;https://um.com.br",
  "Padaria Dois;;",
  "Padaria Tres;(11) 99999-0003;",
].join("\n");

function formulario(options: {
  arquivo?: { nome: string; conteudo: string | Uint8Array } | null;
  extras?: Record<string, string>;
  omitir?: string[];
}) {
  const f = new FormData();
  const base: Record<string, string> = {
    request_id: REQUEST_ID,
    name: "Lista da feira",
    niche: "padarias",
    origem_da_lista: "clientes da feira X",
    avaliar_site: "true",
    gerar_previa: "false",
    ...options.extras,
  };
  for (const [k, v] of Object.entries(base)) if (!options.omitir?.includes(k)) f.set(k, v);
  const arq = options.arquivo === undefined ? { nome: FILENAME, conteudo: THREE_ROW_CSV } : options.arquivo;
  if (arq) f.set("file", new File([arq.conteudo as BlobPart], arq.nome));
  return f;
}

function post(form: FormData, headers: Record<string, string> = {}) {
  return pedidoComTamanho("http://localhost/api/v1/prospecting/importar", {
    method: "POST",
    headers,
    body: form,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.checkRateLimit.mockResolvedValue({ allowed: true });
  deps.pool.mockReturnValue({});
  deps.requireRole.mockImplementation(async (role: string) =>
    role === "admin"
      ? { ok: true, org: { orgId: ORG_DA_AUTH }, user: { id: "user-1", idioma: "pt" } }
      : { ok: false, response: new Response(null, { status: 403 }) },
  );
  // The mocked import responds like the real one: the response carries the SAME
  // classification as preview (the service recalculates inside the lock).
  deps.importar.mockImplementation(
    async (
      _pool: unknown,
      _org: string,
      _requestId: string,
      _fields: unknown,
      spreadsheet: LeituraComMotivos,
    ) => {
      const previa = montarPrevia(spreadsheet, {
        contatos: new Set<string>(),
        suprimidos: new Set<string>(),
      });
      return {
        campaign: { id: CAMPAIGN },
        inseridos: previa.entram.length,
        ja_na_base: previa.fora.length,
        classesPuras: { "sem-site": 1 },
        repetida: false,
        fora: previa.fora,
        resumo: previa.resumo,
        total_linhas: previa.total_linhas,
      };
    },
  );
  // A lightweight real preview: without sources, accepted spreadsheet rows pass through.
  deps.previa.mockImplementation(async (_db: unknown, _org: string, spreadsheet: LeituraComMotivos) =>
    montarPrevia(spreadsheet, { contatos: new Set<string>(), suprimidos: new Set<string>() }),
  );
});

describe("POST /api/v1/prospecting/importar", () => {
  it("support session without write permission returns its 403 and touches nothing", async () => {
    deps.support.mockResolvedValueOnce(new Response(null, { status: 403 }));
    const res = await POST(await post(formulario({})));
    expect(res.status).toBe(403);
    expect(deps.requireRole).not.toHaveBeenCalled();
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("failed authentication returns its response", async () => {
    deps.requireRole.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 401 }) });
    const res = await POST(await post(formulario({})));
    expect(res.status).toBe(401);
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("a non-admin receives 403", async () => {
    deps.requireRole.mockImplementationOnce(async () => ({
      ok: false,
      response: new Response(null, { status: 403 }),
    }));
    const res = await POST(await post(formulario({})));
    expect(res.status).toBe(403);
    expect(deps.requireRole).toHaveBeenCalledWith("admin", expect.anything());
  });

  it("a token (dsk_) receives 403 and imports nothing", async () => {
    deps.validateBearerToken.mockResolvedValue({
      organizationId: ORG_DA_AUTH,
      scopes: ["mcp:read", "mcp:write"],
      role: "admin",
      actor: { type: "api_token", id: "tok-1" },
      apiTokenId: "tok-1",
    });
    const res = await POST(await post(formulario({}), { authorization: "Bearer dsk_abc" }));
    expect(res.status).toBe(403);
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("without a file: returns 422", async () => {
    const res = await POST(await post(formulario({ arquivo: null })));
    expect(res.status).toBe(422);
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it(".pdf: returns 422", async () => {
    const res = await POST(await post(formulario({ arquivo: { nome: "lista.pdf", conteudo: "%PDF" } })));
    expect(res.status).toBe(422);
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("a file larger than 2 MB returns 422 before reading its contents", async () => {
    const large = new Uint8Array(2 * 1024 * 1024 + 1);
    const res = await POST(await post(formulario({ arquivo: { nome: "grande.csv", conteudo: large } })));
    expect(res.status).toBe(422);
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("a declared oversized body returns 413 without reading the form", async () => {
    const req = await post(formulario({}), { "content-length": String(3 * 1024 * 1024) });
    const readForm = vi.spyOn(req, "formData");
    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(readForm).not.toHaveBeenCalled();
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("a missing or invalid required field returns 422", async () => {
    for (const form of [
      formulario({ omitir: ["origem_da_lista"] }),
      formulario({ extras: { name: "A" } }),
      formulario({ extras: { request_id: "nao-e-uuid" } }),
      formulario({ extras: { avaliar_site: "talvez" } }),
    ]) {
      const res = await POST(await post(form));
      expect(res.status).toBe(422);
    }
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("an extra form field (organization_id) returns 422 and cannot set the organization", async () => {
    const res = await POST(await post(formulario({ extras: { organization_id: ORG_DO_FORMULARIO } })));
    expect(res.status).toBe(422);
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("a 3-row CSV with 1 missing phone returns 200; organization comes from AUTH and rejection includes the row", async () => {
    const res = await POST(await post(formulario({})));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const { data } = await res.json();
    expect(data).toMatchObject({
      campaign_id: CAMPAIGN,
      inseridos: 2,
      // Campaign `skipped_count` counts EVERY row read but not imported,
      // including spreadsheet rejections, as in search (`items.length - inserted`).
      ja_na_base: 1,
      total_recusadas: 1,
      repetida: false,
    });
    expect(data.recusadas).toEqual([
      { linha: 3, telefone: null, codigo: "sem_telefone", motivo: "No phone." },
    ]);

    expect(deps.importar).toHaveBeenCalledTimes(1);
    const [, org, requestId, fields, spreadsheet] = deps.importar.mock.calls[0]!;
    expect(org).toBe(ORG_DA_AUTH);
    expect(requestId).toBe(REQUEST_ID);
    expect(fields).toMatchObject({
      name: "Lista da feira",
      niche: "padarias",
      origem_da_lista: "clientes da feira X",
      avaliar_site: true,
      gerar_previa: false,
      linhas: 3,
    });
    expect(fields).not.toHaveProperty("arquivo");
    // The fifth argument is the parsed SPREADSHEET (candidate + row), not a
    // bare list: import needs row numbers for contact/LGPD classification and rejection reasons.
    expect(spreadsheet.candidatos.map((c: { prospect: { phone: string } }) => c.prospect.phone)).toEqual([
      "+5511999990001",
      "+5511999990003",
    ]);
    expect(spreadsheet.candidatos.map((c: { linha: number }) => c.linha)).toEqual([2, 4]);
  });

  it("gerar_previa without avaliar_site becomes false", async () => {
    await POST(await post(formulario({ extras: { avaliar_site: "false", gerar_previa: "true" } })));
    expect(deps.importar.mock.calls[0]![3]).toMatchObject({ avaliar_site: false, gerar_previa: false });
  });

  it("audits once with counts and WITHOUT the filename", async () => {
    await POST(await post(formulario({})));
    expect(audit).toHaveBeenCalledTimes(1);
    const call = vi.mocked(audit).mock.calls[0]![0];
    expect(call).toMatchObject({
      action: "prospecting.changed",
      organizationId: ORG_DA_AUTH,
      actorUserId: "user-1",
      resourceType: "prospecting",
      resourceId: CAMPAIGN,
      metadata: {
        operation: "importar_planilha",
        linhas: 3,
        inseridos: 2,
        ja_na_base: 1,
        recusadas: 1,
        motivos: { sem_telefone: 1 },
        classes_puras: { "sem-site": 1 },
      },
    });
    const text = JSON.stringify(call);
    expect(text).not.toContain(FILENAME);
    expect(text).not.toContain("maria");
    expect(text).not.toContain("Padaria");
  });

  it("a repeated submission (repetida: true) is not audited", async () => {
    deps.importar.mockResolvedValueOnce({
      campaign: { id: CAMPAIGN },
      inseridos: 2,
      ja_na_base: 0,
      classesPuras: {},
      repetida: true,
      fora: [],
      resumo: {},
      total_linhas: 2,
    });
    const res = await POST(await post(formulario({})));
    expect(res.status).toBe(200);
    expect((await res.json()).data.repetida).toBe(true);
    expect(audit).not.toHaveBeenCalled();
  });

  it("no valid rows returns 422 with rejected rows in details", async () => {
    const res = await POST(
      await post(
        formulario({
          arquivo: { nome: "vazia.csv", conteudo: "empresa;telefone\nSem Fone;\nOutra;123\n" },
        }),
      ),
    );
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.details.total_recusadas).toBe(2);
    expect(body.error.details.recusadas[0]).toEqual({
      linha: 2,
      telefone: null,
      codigo: "sem_telefone",
      motivo: "No phone.",
    });
    expect(body.error.details.resumo.sem_telefone).toBe(1);
    expect(body.error.details.resumo.telefone_invalido).toBe(1);
    expect(deps.importar).not.toHaveBeenCalled();
  });

  it("a spreadsheet without a phone column returns 422 with the detected columns", async () => {
    const res = await POST(
      await post(formulario({ arquivo: { nome: "x.csv", conteudo: "empresa;cidade\nA Ltda;Rio\n" } })),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toContain("empresa, cidade");
  });

  it("more than 500 rows returns 422 and writes nothing", async () => {
    const rows = Array.from({ length: 501 }, (_, i) => `Empresa ${i};(11) 9${String(i).padStart(4, "0")}-0000`);
    const res = await POST(
      await post(formulario({ arquivo: { nome: "grande.csv", conteudo: ["empresa;telefone", ...rows].join("\n") } })),
    );
    expect(res.status).toBe(422);
    expect((await res.json()).error.message).toContain("500");
    expect(deps.importar).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/prospecting/importar — preview", () => {
  it("previa=true checks and returns counts WITHOUT importing or auditing", async () => {
    const res = await POST(await post(formulario({ extras: { previa: "true" } })));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({
      previa: true,
      entram: 2,
      total_recusadas: 1,
      total_linhas: 3,
    });
    expect(data).not.toHaveProperty("campaign_id");
    expect(data.resumo.sem_telefone).toBe(1);
    expect(deps.importar).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });

  it("preview includes each row's reason: CRM contact and LGPD suppression", async () => {
    deps.previa.mockImplementationOnce(
      async (_db: unknown, _org: string, spreadsheet: LeituraComMotivos) =>
        montarPrevia(spreadsheet, {
          contatos: new Set(["+5511999990001"]),
          suprimidos: new Set(["+5511999990003"]),
        }),
    );
    const res = await POST(await post(formulario({ extras: { previa: "true" } })));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.entram).toBe(0);
    expect(data.total_recusadas).toBe(3);
    expect(data.recusadas).toEqual([
      { linha: 2, telefone: "+5511999990001", codigo: "contato_do_crm", motivo: "Already a CRM contact." },
      { linha: 3, telefone: null, codigo: "sem_telefone", motivo: "No phone." },
      {
        linha: 4,
        telefone: "+5511999990003",
        codigo: "suprimido_lgpd",
        motivo: "Deleted at the data subject's request (LGPD).",
      },
    ]);
    expect(data.resumo).toMatchObject({ contato_do_crm: 1, suprimido_lgpd: 1 });
  });

  it("real import returns 422 with each row's reason when nothing can be imported", async () => {
    deps.previa.mockImplementationOnce(
      async (_db: unknown, _org: string, spreadsheet: LeituraComMotivos) =>
        montarPrevia(spreadsheet, {
          contatos: new Set<string>(),
          suprimidos: new Set(["+5511999990001", "+5511999990003"]),
        }),
    );
    const res = await POST(await post(formulario({})));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.details.recusadas[0].codigo).toBe("suprimido_lgpd");
    expect(deps.importar).not.toHaveBeenCalled();
  });
});
