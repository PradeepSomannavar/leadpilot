import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as Sessao from "@/lib/channels/meta/session";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(),
  sync: vi.fn(),
  sessao: vi.fn(),
  wabaDoNumero: vi.fn(),
  creds: vi.fn(),
  credsParceiro: vi.fn(),
  consultas: [] as string[],
  apagados: [] as string[],
  linhasApagadas: [] as string[],
  espelho: [] as Record<string, unknown>[],
  tabelas: {} as Record<string, unknown[]>,
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/channels/meta/template-sync", () => ({ syncTemplates: h.sync }));
vi.mock("@/lib/channels/meta/session", async (original) => ({
  ...(await original<typeof Sessao>()),
  metaSessionForOrg: h.sessao,
  metaWabaForNumber: h.wabaDoNumero,
}));
vi.mock("@/lib/channels/meta/credentials", () => ({ resolveMetaCreds: h.creds }));
vi.mock("@/lib/channels/graph-parceiro/credentials", () => ({
  resolveGraphPartnerCreds: h.credsParceiro,
  graphPartnerGraphBase: () => "https://cloud.do-parceiro.test/v1",
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      h.consultas.push(table);
      const filters: ((r: Record<string, unknown>) => boolean)[] = [];
      let erasing = false;
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
        is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), q),
        in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), q),
        not: () => q,
        order: () => q,
        limit: () => q,
        delete: () => {
          h.apagados.push(table);
          erasing = true;
          return q;
        },
        maybeSingle: async () => ({ data: null, error: null }),
        upsert: async () => ({ error: null }),
        then: (ok: (r: unknown) => unknown) => {
          if (table !== "meta_templates") return ok({ data: h.tabelas[table] ?? [], error: null });
          const rows = h.espelho.filter((r) => filters.every((f) => f(r)));
          if (erasing) h.linhasApagadas.push(...rows.map((r) => String(r.id)));
          return ok({ data: rows, error: null });
        },
      };
      return q;
    },
  }),
}));

import { GET, POST } from "@/app/api/v1/channels/templates/route";
import { graphPartnerTemplateOps } from "@/lib/channels/graph-parceiro/templates";

const URL_ROUTE = "https://crm.test/api/v1/channels/templates";
const post = (body: unknown) => {

  const text = body === undefined ? undefined : JSON.stringify(body);
  return POST(new NextRequest(URL_ROUTE, { method: "POST", body: text }));
};

const BODY = [{ type: "BODY", text: "Olá {{1}}", example: { body_text: [["Ana"]] } }];
const TARGET = { name: "boas_vindas", language: "pt_BR" };

const AUTHORIZED = {
  ok: true,
  org: { orgId: "org-da-sessao" },
  user: { id: "u-1", idioma: "pt-BR" },
};


const SESSION = {
  id: "sess-oficial-1",
  organizationId: "org-da-sessao",
  wabaId: "WABA-DA-SESSAO",
  phoneNumberId: "PN-DA-SESSAO",
};

const ROW_OFFICIAL = {
  id: "tpl-oficial",
  organization_id: "org-da-sessao",
  channel_session_id: null,
  waba_id: "WABA-DA-SESSAO",
  ...TARGET,
};
const ROW_PARTNER = {
  id: "tpl-parceiro",
  organization_id: "org-da-sessao",
  channel_session_id: "sess-parceiro",
  waba_id: "WABA-DO-PARCEIRO",
  ...TARGET,
};

const fetchOk = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });


function call(n: number) {
  const [url, init] = (fetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[n]!;
  return { url: String(url), init, headers: (init?.headers ?? {}) as Record<string, string> };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.consultas = [];
  h.apagados = [];
  h.linhasApagadas = [];
  h.espelho = [];
  h.tabelas = {};
  h.role.mockResolvedValue(AUTHORIZED);
  h.sessao.mockResolvedValue(SESSION);
  h.wabaDoNumero.mockResolvedValue("WABA-DA-SESSAO");
  h.creds.mockImplementation(
    async (db: unknown, q: { phoneNumberId?: string }) =>
      q?.phoneNumberId === "PN-DA-SESSAO"
        ? {
            phoneNumberId: "PN-DA-SESSAO",
            token: "token-da-sessao",
            graphVersion: "v22.0",
            source: "session",
          }
        : {
            phoneNumberId: q?.phoneNumberId ?? "",
            token: "token-do-ambiente",
            graphVersion: "v22.0",
            source: "env",
          },
  );
  h.sync.mockResolvedValue({ inserted: 0, updated: 0, unchanged: 0, disabled: 0 });
  h.credsParceiro.mockResolvedValue({
    channelSessionId: "sess-parceiro",
    phoneNumberId: "PN-PARCEIRO",
    wabaId: "WABA-DO-PARCEIRO",
    token: "sk_live_do_parceiro",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("direct official channel — create", () => {
  it("⭐ creates in the SESSION WABA, with the session token (not the environment token)", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(fetchOk({ id: "tpl-novo", name: "boas_vindas", status: "PENDING" }));

    const response = await post({ acao: "criar", ...TARGET, category: "UTILITY", components: BODY });

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const { url, init, headers } = call(0);

    expect(url).toContain("graph.facebook.com");
    expect(url).toContain("/WABA-DA-SESSAO/message_templates");
    expect(headers.Authorization).toBe("Bearer token-da-sessao");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toMatchObject({
      name: "boas_vindas",
      language: "pt_BR",
      category: "UTILITY",
      components: BODY,
    });
    expect(h.creds).toHaveBeenLastCalledWith(expect.anything(), {
      organizationId: "org-da-sessao",
      phoneNumberId: "PN-DA-SESSAO",
    });
    expect(h.wabaDoNumero).toHaveBeenCalledWith("org-da-sessao", "PN-DA-SESSAO");

    expect(h.creds.mock.calls.at(-1)![1]).toMatchObject({ organizationId: "org-da-sessao" });

    expect(h.sync).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: "org-da-sessao", wabaId: "WABA-DA-SESSAO" }),
    );
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.created", actorUserId: "u-1" }),
    );
  });

  it("invalid body is 422 and does not touch the platform or the account", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for (const bodyLocal of [
      { acao: "criar", name: "x", language: "pt_BR" },
      { acao: "criar", ...TARGET, category: "OUTRA", components: BODY },
      { acao: "inventada", ...TARGET },
    ]) {
      expect((await post(bodyLocal)).status, JSON.stringify(bodyLocal)).toBe(422);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.sync).not.toHaveBeenCalled();
  });

  it("without `acao` it remains SYNC — the old button does not change", async () => {
    await post({});
    expect(h.sync).toHaveBeenCalledTimes(1);
    expect(h.audit).not.toHaveBeenCalled();
  });
});

describe("direct official channel — edit", () => {
  it("⭐ edit the VARIANT: resolve the id by name+language and POST it to its node", async () => {
    h.espelho = [ROW_OFFICIAL];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        fetchOk({
          data: [
            { id: "777", name: "boas_vindas", language: "pt_BR" },
            { id: "888", name: "boas_vindas", language: "en_US" },
          ],
        }),
      )
      .mockResolvedValueOnce(fetchOk({ success: true, id: "777", name: "boas_vindas" }));

    const NEW = [{ type: "BODY", text: "Oi {{1}}", example: { body_text: [["Ana"]] } }];
    const response = await post({ acao: "editar", ...TARGET, components: NEW });

    expect(response.status).toBe(200);
    expect(h.creds).toHaveBeenLastCalledWith(expect.anything(), {
      organizationId: "org-da-sessao",
      phoneNumberId: "PN-DA-SESSAO",
    });
    const query = call(0);

    expect(query.url).toContain("/WABA-DA-SESSAO/message_templates");
    expect(query.url).toContain("&name=boas_vindas");
    const edit = call(1);

    expect(edit.url).toMatch(/\/777$/);
    expect(edit.init.method).toBe("POST");
    expect(JSON.parse(String(edit.init.body))).toEqual({ components: NEW });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.updated", actorUserId: "u-1" }),
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });
});

describe("direct official channel — delete", () => {
  it("⭐ delete ONE variant (hsm_id) and remove the mirror line", async () => {
    h.espelho = [ROW_OFFICIAL, ROW_PARTNER];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(fetchOk({ data: [{ id: "5400801403478858", name: "boas_vindas", language: "pt_BR" }] }))
      .mockResolvedValueOnce(fetchOk({ success: true }));

    const response = await post({ acao: "apagar", ...TARGET, confirmado: true });

    expect(response.status).toBe(200);
    expect(h.creds).toHaveBeenLastCalledWith(expect.anything(), {
      organizationId: "org-da-sessao",
      phoneNumberId: "PN-DA-SESSAO",
    });
    const removal = call(1);

    expect(removal.url).toContain("/WABA-DA-SESSAO/message_templates?name=boas_vindas&hsm_id=5400801403478858");
    expect(removal.init.method).toBe("DELETE");
    expect(h.apagados).toContain("meta_templates");


    expect(h.linhasApagadas).toEqual(["tpl-oficial"]);
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.deleted", actorUserId: "u-1" }),
    );
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("delete model IN USE responds 409 with where it is, and does not delete", async () => {
    h.espelho = [ROW_OFFICIAL];
    h.tabelas.followup_flow_pointers = [
      { name: "Remarketing", active_version_id: null, draft_graph: { t: "tpl-oficial" } },
    ];
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await post({ acao: "apagar", ...TARGET });

    expect(response.status).toBe(409);
    const j = (await response.json()) as { error: { code: string; details: { usos: string[] } } };
    expect(j.error.code).toBe("template_in_use");
    expect(j.error.details.usos).toEqual(["Follow-up «Remarketing»"]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.apagados).not.toContain("meta_templates");
  });
});

describe("direct official channel — only THIS connection model", () => {
  it("⭐ edit model OTHER connection is refused and does not touch the platform", async () => {
    h.espelho = [ROW_PARTNER];
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await post({ acao: "editar", ...TARGET, components: BODY });

    expect(response.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
    expect(h.sync).not.toHaveBeenCalled();
  });

  it("⭐ delete model of OTHER connection is refused even confirmed", async () => {
    h.espelho = [ROW_PARTNER];
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await post({ acao: "apagar", ...TARGET, confirmado: true });

    expect(response.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.apagados).not.toContain("meta_templates");
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("the list marks which models belong to THIS connection (the only ones with Edit/Delete)", async () => {
    h.espelho = [
      { ...ROW_OFFICIAL, status: "APPROVED", components: [], parameter_format: "POSITIONAL" },
      { ...ROW_PARTNER, status: "APPROVED", components: [], parameter_format: "POSITIONAL" },
    ];

    const response = await GET();

    expect(response.status).toBe(200);
    const j = (await response.json()) as { data: { templates: { daConexao: boolean }[] } };
    expect(j.data.templates.map((t) => t.daConexao)).toEqual([true, false]);
  });
});

describe("direct official channel — refusals that need to be clear", () => {
  it("⭐ without whatsapp_business_management returns 403 with scope, not 502", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: "(#200) The client does not have whatsapp_business_management permission",
            code: 200,
            type: "OAuthException",
          },
        }),
        { status: 403 },
      ),
    );

    const response = await post({ acao: "criar", ...TARGET, components: BODY });

    expect(response.status).toBe(403);
    const j = (await response.json()) as { error: { code: string; message: string } };
    expect(j.error.message).toContain("whatsapp_business_management");
  });

  it("⭐ connection without WABA to this number does not call the platform (isolation)", async () => {


    h.wabaDoNumero.mockResolvedValue(null);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await post({ acao: "criar", ...TARGET, components: BODY });

    expect(response.status).toBe(409);
    const j = (await response.json()) as { error: { message: string } };
    expect(j.error.message).toMatch(/WABA|conta/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("official connection without recorded number is 409 and does not touch the platform", async () => {
    h.sessao.mockResolvedValue({ ...SESSION, phoneNumberId: null });
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const r = await post({ acao: "criar", ...TARGET, components: BODY });

    expect(r.status).toBe(409);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("no official channel continues 400 `no_meta_channel` (outcome from before)", async () => {
    h.sessao.mockResolvedValue(null);
    const response = await post({ acao: "criar", ...TARGET, components: BODY });
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ error: { message: "no_meta_channel" } });
  });
});

describe("CRITICAL CONTROL — PARTNER channel has not changed", () => {
  it("⭐ the partner continues to list on DELE host, with DELE token", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      fetchOk({ data: [{ name: "pedido_confirmado", language: "pt_BR", status: "APPROVED", components: [] }] }),
    );

    const list = await graphPartnerTemplateOps.list({
      organizationId: "org-da-sessao",
      sessionRef: "PN-PARCEIRO",
    });

    expect(list.map((t) => t.name)).toEqual(["pedido_confirmado"]);
    const { url, headers } = call(0);
    expect(url).toContain("cloud.do-parceiro.test");
    expect(url).toContain("/WABA-DO-PARCEIRO/message_templates");
    expect(headers.Authorization).toBe("Bearer sk_live_do_parceiro");

    expect(h.credsParceiro).toHaveBeenCalledWith(expect.anything(), {
      organizationId: "org-da-sessao",
      phoneNumberId: "PN-PARCEIRO",
    });
    expect(h.creds).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("direct official channel — limits and examples BEFORE the platform", () => {
  const bodyOf = (n: number, exemplo?: string[][]) => [
    { type: "BODY", text: "a".repeat(n), ...(exemplo ? { example: { body_text: exemplo } } : {}) },
  ];

  it("⭐ 1500 character body is 422 naming `corpo`, and Meta is NOT called", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await post({ acao: "criar", ...TARGET, category: "UTILITY", components: bodyOf(1500) });

    expect(response.status).toBe(422);
    const j = (await response.json()) as {
      error: { code: string; message: string; details: Record<string, unknown> };
    };
    expect(j.error.details).toMatchObject({ campo: "corpo", atual: 1500, limite: 1024 });

    expect(j.error.message).toContain("body");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(h.sync).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("⭐ variable without example is 422 pointing to the NUMBER of the variable", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await post({
      acao: "criar",
      ...TARGET,
      components: [
        { type: "BODY", text: "Olá {{1}}, seu pedido {{2}} saiu", example: { body_text: [["Ana"]] } },
      ],
    });

    expect(response.status).toBe(422);
    const j = (await response.json()) as {
      error: { message: string; details: Record<string, unknown> };
    };
    expect(j.error.details).toMatchObject({ campo: "exemploDaVariavel", variavel: 2 });

    expect(j.error.message).toContain("2");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("border: 1024 passes and arrives at Meta; 1025 doesn't leave here", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(fetchOk({ id: "tpl-novo", name: "boas_vindas", status: "PENDING" }));

    const ok1024 = await post({ acao: "criar", ...TARGET, components: bodyOf(1024) });
    expect(ok1024.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const not1025 = await post({ acao: "criar", ...TARGET, components: bodyOf(1025) });
    expect(not1025.status).toBe(422);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("editing is blocked by the SAME path — and before resolving the id in the Meta", async () => {
    h.espelho = [ROW_OFFICIAL];
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const response = await post({
      acao: "editar",
      ...TARGET,
      components: [{ type: "FOOTER", text: "b".repeat(61) }],
    });

    expect(response.status).toBe(422);
    const j = (await response.json()) as { error: { details: Record<string, unknown> } };
    expect(j.error.details).toMatchObject({ campo: "rodape", atual: 61, limite: 60 });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("button with text above 25 is 422 with the button index", async () => {
    const response = await post({
      acao: "criar",
      ...TARGET,
      components: [
        { type: "BODY", text: "Olá" },
        {
          type: "BUTTONS",
          buttons: [
            { type: "QUICK_REPLY", text: "Ok" },
            { type: "QUICK_REPLY", text: "c".repeat(26) },
          ],
        },
      ],
    });

    expect(response.status).toBe(422);
    const j = (await response.json()) as { error: { details: Record<string, unknown> } };
    expect(j.error.details).toMatchObject({ campo: "textoDoBotao", botao: 2, limite: 25 });
  });

  it("the happy path continues 200 — body with variable And example passes", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(fetchOk({ id: "tpl-novo", status: "PENDING" }));

    const response = await post({ acao: "criar", ...TARGET, components: BODY });

    expect(response.status).toBe(200);
    expect(h.sync).toHaveBeenCalledTimes(1);
  });
});
