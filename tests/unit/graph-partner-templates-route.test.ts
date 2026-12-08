import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Canais from "@/lib/channels";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(),
  find: vi.fn(),
  ligado: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  upserts: [] as Record<string, unknown>[],
  espelho: [] as Record<string, unknown>[],
  tabelas: {} as Record<string, unknown[]>,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/graph-parceiro/credentials", () => ({
  graphPartnerChannelEnabled: h.ligado,
  resolveGraphPartnerCreds: async () => null,
  graphPartnerGraphBase: () => "https://graph.facebook.com/v22.0",
}));
vi.mock("@/lib/channels/graph-parceiro/session", () => ({ findGraphPartnerSession: h.find }));
vi.mock("@/lib/channels", async (original) => ({
  ...(await original<typeof Canais>()),
  getAdapter: () => ({ templates: { create: h.create, list: h.list, update: h.update, remove: h.remove } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        in: () => q,
        not: () => q,
        order: () => q,


        delete: () => q,
        maybeSingle: async () => ({
          data: { id: "sess-1", provider: "datafy", datafy_phone_number_id: "PN" },
          error: null,
        }),
        upsert: async (row: Record<string, unknown>) => {
          h.upserts.push(row);
          return { error: null };
        },
        then: (ok: (r: unknown) => unknown) =>
          ok({
            data: table === "meta_templates" ? h.espelho : (h.tabelas[table] ?? []),
            error: null,
          }),
      };
      return q;
    },
  }),
}));

import { GET, POST } from "@/app/api/v1/channels/graph-partner/templates/route";

const URL = "https://crm.test/api/v1/channels/graph-partner/templates";
const post = (body: unknown) =>
  POST(new NextRequest(URL, { method: "POST", body: JSON.stringify(body) }));

const BODY = [{ type: "BODY", text: "Olá {{1}}", example: { body_text: [["Ana"]] } }];

beforeEach(() => {
  vi.clearAllMocks();
  h.upserts = [];
  h.espelho = [];
  h.tabelas = {};
  h.ligado.mockReturnValue(true);
  h.role.mockResolvedValue({ ok: true, org: { orgId: "org-da-sessao" }, user: { id: "u-1", idioma: "pt-BR" } });
  h.find.mockResolvedValue({ id: "sess-1", archivedAt: null });
  h.list.mockResolvedValue([
    { name: "boas_vindas", language: "pt_BR", status: "APPROVED", category: "UTILITY", components: BODY },
  ]);
  h.create.mockResolvedValue({});
});

describe("partner channel model route Graph", () => {
  it("turned off during installation: 404 and doesn't even ask for the role", async () => {
    h.ligado.mockReturnValue(false);
    expect((await GET()).status).toBe(404);
    expect((await post({ acao: "sincronizar" })).status).toBe(404);
    expect(h.role).not.toHaveBeenCalled();
    expect(h.find).not.toHaveBeenCalled();
  });

  it("read asks agent; sync and create ask admin", async () => {
    await GET();
    await post({ acao: "sincronizar" });
    expect(h.role.mock.calls.map((c) => c[0])).toEqual(["agent", "admin"]);
  });

  it("rejected paper returns the guard's response and does not touch the platform", async () => {
    h.role.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    expect((await post({ acao: "sincronizar" })).status).toBe(403);
    expect(h.list).not.toHaveBeenCalled();
  });

  it("invalid body is 422 and does not create anything", async () => {
    for (const bodyLocal of [null, {}, { acao: "apagar" }, { acao: "criar", name: "x", language: "pt_BR" }, { acao: "criar", name: "x", language: "pt_BR", category: "OUTRA", components: BODY }]) {
      expect((await post(bodyLocal)).status, JSON.stringify(bodyLocal)).toBe(422);
    }
    expect(h.create).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
  });

  it("⭐ edit and delete target the VARIANT (name + language) and go through management", async () => {
    h.espelho = [{ id: "tpl-1", name: "boas_vindas", language: "pt_BR" }];
    const target = { name: "boas_vindas", language: "pt_BR" };

    const apagado = await post({ acao: "apagar", ...target, confirmado: true });
    expect(apagado.status).toBe(200);
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.remove).toHaveBeenCalledWith({
      organizationId: "org-da-sessao",
      sessionRef: "PN",
      name: "boas_vindas",
      language: "pt_BR",
    });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "template.deleted",
        actorUserId: "u-1",
        organizationId: "org-da-sessao",
        metadata: { name: "boas_vindas", language: "pt_BR" },
      }),
    );

    const edited = await post({ acao: "editar", ...target, components: BODY });
    expect(edited.status).toBe(200);
    expect(h.update).toHaveBeenCalledWith({
      organizationId: "org-da-sessao",
      sessionRef: "PN",
      name: "boas_vindas",
      language: "pt_BR",
      patch: { components: BODY },
    });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.updated", actorUserId: "u-1" }),
    );

    await post({ acao: "apagar", ...target, organization_id: "org-do-atacante", confirmado: true });
    expect(h.remove).toHaveBeenLastCalledWith(
      expect.objectContaining({ organizationId: "org-da-sessao" }),
    );
    expect(h.update.mock.calls[0]![0]).toMatchObject({ organizationId: "org-da-sessao" });

    h.remove.mockClear();
    expect((await post({ acao: "apagar", name: "boas_vindas" })).status).toBe(422);
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("delete model in use responds 409 with where it is, and does not delete", async () => {
    h.espelho = [{ id: "tpl-1", name: "boas_vindas", language: "pt_BR" }];
    h.tabelas.followup_flow_pointers = [
      { name: "Remarketing", active_version_id: null, draft_graph: { t: "tpl-1" } },
    ];
    const r = await post({ acao: "apagar", name: "boas_vindas", language: "pt_BR" });
    expect(r.status).toBe(409);
    const j = (await r.json()) as { error: { code: string; details: { usos: string[] } } };
    expect(j.error.code).toBe("template_in_use");
    expect(j.error.details.usos).toEqual(["Follow-up «Remarketing»"]);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("create uses SESSION organization (not body), audits with author and synchronizes with real hash", async () => {
    const r = await post({
      acao: "criar",
      organization_id: "org-do-atacante",
      name: "boas_vindas",
      language: "pt_BR",
      components: BODY,
    });
    expect(r.status).toBe(200);
    expect(h.create).toHaveBeenCalledWith({
      organizationId: "org-da-sessao",
      sessionRef: "PN",
      draft: { name: "boas_vindas", language: "pt_BR", category: "UTILITY", components: BODY },
    });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.created", actorUserId: "u-1", organizationId: "org-da-sessao" }),
    );
    expect(h.upserts).toHaveLength(1);
    expect(h.upserts[0]).toMatchObject({ organization_id: "org-da-sessao", channel_session_id: "sess-1", waba_id: "PN" });
    expect(h.upserts[0]!.contract_hash).toMatch(/^[0-9a-f]{16,}$/);
  });

  it("GET returns the contract slots, with the key that the sending checks", async () => {
    h.espelho = [
      { name: "boas_vindas", language: "pt_BR", status: "APPROVED", category: "UTILITY", components: BODY, parameter_format: "POSITIONAL", synced_at: "2026-09-23T00:00:00Z" },
    ];
    const r = await GET();
    const json = (await r.json()) as { data: { templates: { slots: { key: string; valueKey: string }[] }[] } };
    expect(json.data.templates[0]!.slots).toEqual([expect.objectContaining({ key: "1", valueKey: "1" })]);
  });
});
