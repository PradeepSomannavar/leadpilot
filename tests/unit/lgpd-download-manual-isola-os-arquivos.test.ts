import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORDER = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const OTHER_ORDER = "44444444-4444-4444-8444-444444444444";
const PERSONAL = "titular-sintetico@example.test token=segredo-sintetico";

const state = vi.hoisted(() => ({
  result: {} as Record<string, unknown>,
  status: "pending_review",
  negar: false,
  erroPedido: null as { message: string } | null,
  erroAudit: null as { message: string } | null,
  filtros: [] as { tabela: string; coluna: string; valor: unknown }[],
  assinados: [] as { path: string; segundos: number }[],
  opcoesAssinatura: [] as ({ download?: string | boolean } | undefined)[],
  falhas: {} as Record<string, "error" | "throw" | undefined>,
}));

vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: vi.fn(async () =>
    state.negar
      ? { ok: false, response: new Response("negado", { status: 403 }) }
      : { ok: true, user: { idioma: "pt-BR" }, org: { orgId: ORG } },
  ),
}));

interface Answer {
  data: Record<string, unknown> | unknown[] | null;
  error: { message: string } | null;
}
interface Query {
  select: () => Query;
  eq: (column: string, value: unknown) => Query;
  or: () => Query;
  order: () => Query;
  limit: () => Query;
  maybeSingle: () => Promise<Answer>;
  then: (resolve: (answer: Answer) => unknown) => Promise<unknown>;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string): Query => {
      const answer = (): Answer =>
        table === "lgpd_requests"
          ? {
              data: {
                id: ORDER,
                organization_id: ORG,
                contact_id: null,
                status: state.status,
                request_payload: {},
                result: state.result,
              },
              error: state.erroPedido,
            }
          : { data: [], error: state.erroAudit };
      const q: Query = {
        select: () => q,
        eq: (column, value) => {
          state.filtros.push({ tabela: table, coluna: column, valor: value });
          return q;
        },
        or: () => q,
        order: () => q,
        limit: () => q,
        maybeSingle: async () => answer(),
        then: (resolve) => Promise.resolve(answer()).then(resolve),
      };
      return q;
    },
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (
          path: string,
          seconds: number,
          options?: { download?: string | boolean },
        ) => {
          expect(bucket).toBe("lgpd-exports");
          state.assinados.push({ path, segundos: seconds });
          state.opcoesAssinatura.push(options);
          const failure = state.falhas[path];
          if (failure === "throw") throw new Error(PERSONAL);
          return failure === "error"
            ? { data: null, error: { message: PERSONAL } }
            : {
                data: { signedUrl: `https://storage.invalid/${path}?token=sintetico` },
                error: null,
              };
        },
      }),
    },
  }),
}));

import { GET } from "@/app/api/v1/lgpd/requests/[id]/route";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";

const pdf = `${ORG}/${ORDER}/report.pdf`;
const json = `${ORG}/${ORDER}/data.json`;
const ask = () =>
  GET(new NextRequest(`http://localhost/api/v1/lgpd/requests/${ORDER}`), {
    params: Promise.resolve({ id: ORDER }),
  });
const urls = async () => {
  const answer = await ask();
  expect(answer.status).toBe(200);
  const bodyLocal = await answer.json();
  return bodyLocal.data as { signed_pdf_url: string | null; signed_json_url: string | null };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.result = { pdf_path: pdf, json_path: json };
  state.status = "pending_review";
  state.negar = false;
  state.erroPedido = state.erroAudit = null;
  state.filtros = [];
  state.assinados = [];
  state.opcoesAssinatura = [];
  state.falhas = {};
});
afterEach(() => vi.restoreAllMocks());

describe("manual download of LGPD: two signatures without crossing orders", () => {
  it.each(["pending_review", "completed"] as const)(
    "%s requests download of the two attachments with the fixed worker names and a deadline of 72 hours",
    async (status) => {
      state.status = status;
      await urls();
      expect(state.assinados).toEqual([
        { path: pdf, segundos: 259200 },
        { path: json, segundos: 259200 },
      ]);
      expect(state.opcoesAssinatura).toEqual([
        { download: "report.pdf" },
        { download: "data.json" },
      ]);
    },
  );

  it("control: signs the two files issued by the por72h worker, with organization filter and original guard", async () => {
    const r = await urls();
    expect(r.signed_pdf_url).toContain(pdf);
    expect(r.signed_json_url).toContain(json);
    expect(r.signed_pdf_url).not.toBe(r.signed_json_url);
    expect(state.assinados).toEqual([
      { path: pdf, segundos: 259200 },
      { path: json, segundos: 259200 },
    ]);
    expect(state.filtros).toEqual(
      expect.arrayContaining([
        { tabela: "lgpd_requests", coluna: "organization_id", valor: ORG },
        { tabela: "lgpd_requests", coluna: "id", valor: ORDER },
        { tabela: "api_audit_log", coluna: "organization_id", valor: ORG },
      ]),
    );
    expect(requireRole).toHaveBeenCalledWith(
      "admin",
      expect.objectContaining({
        allowPlatformAdmin: "leitura",
        permiteOrgSuspensa: true,
      }),
    );
  });

  it.each([
    [`${OTHER_ORG}/${ORDER}/data.json`, "json_path"],
    [`${ORG}/${OTHER_ORDER}/data.json`, "json_path"],
    [pdf, "json_path"],
    [`${ORG}/${ORDER}/../${OTHER_ORDER}/report.pdf`, "pdf_path"],
  ])("refuses path outside the structure issued by the worker: %s", async (path, field) => {
    state.result[field] = path;
    const r = await urls();
    expect(state.assinados.some((a) => a.path === path && a.path !== pdf)).toBe(false);
    if (field === "json_path") {
      expect(r.signed_json_url).toBeNull();
      expect(r.signed_pdf_url).toContain(pdf);
      expect(state.assinados).toEqual([{ path: pdf, segundos: 259200 }]);
    } else {
      expect(r.signed_pdf_url).toBeNull();
      expect(r.signed_json_url).toContain(json);
    }
  });

  it.each(["error", "throw"] as const)(
    "a %s failure in the PDF does not prevent signing the JSON",
    async (failure) => {
      state.falhas[pdf] = failure;
      const r = await urls();
      expect(r.signed_pdf_url).toBeNull();
      expect(r.signed_json_url).toContain(json);
    },
  );

  it.each(["error", "throw"] as const)("a %s fault in JSON preserves the PDF", async (failure) => {
    state.falhas[json] = failure;
    const r = await urls();
    expect(r.signed_pdf_url).toContain(pdf);
    expect(r.signed_json_url).toBeNull();
  });

  it("legacy without json_path continues with PDF and does not create another file", async () => {
    state.result = { pdf_path: pdf };
    const r = await urls();
    expect(r.signed_pdf_url).toContain(pdf);
    expect(r.signed_json_url).toBeNull();
    expect(state.assinados).toEqual([{ path: pdf, segundos: 259200 }]);
    expect(state.opcoesAssinatura).toEqual([{ download: "report.pdf" }]);
  });

  it("processing and access denied do not sign file", async () => {
    state.status = "processing";
    expect(await urls()).toMatchObject({ signed_pdf_url: null, signed_json_url: null });
    state.negar = true;
    expect((await ask()).status).toBe(403);
    expect(state.assinados).toEqual([]);
  });

  it("subscription failure is technical log, without message, path or URL", async () => {
    state.falhas[pdf] = "error";
    await urls();
    expect(logger.warn).toHaveBeenCalled();
    const logs = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    for (const value of [PERSONAL, pdf, json, "https://"]) expect(logs).not.toContain(value);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("track non-fatal error keeps package and also avoids raw log", async () => {
    state.erroAudit = { message: PERSONAL };
    expect((await urls()).signed_json_url).toContain(json);
    expect(logger.warn).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(PERSONAL);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("reading error does not deliver the bank message to the operator", async () => {
    state.erroPedido = { message: PERSONAL };
    const r = await ask();
    expect(r.status).toBe(500);
    const body = await r.text();
    expect(body).toContain("internal_error");
    expect(body).not.toContain(PERSONAL);
    expect(state.assinados).toEqual([]);
  });
});
