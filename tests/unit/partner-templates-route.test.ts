import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Canais from "@/lib/channels";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(),
  find: vi.fn(),
  create: vi.fn(),
  list: vi.fn(),
  upserts: [] as Record<string, unknown>[],


  deletes: [] as Array<{ tabela: string; filtros: Array<[string, string, unknown]> }>,
  erroDoDelete: null as { message: string } | null,
  apagadas: 0,
  avisos: [] as Record<string, unknown>[],
  ordem: [] as string[],
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/connect", () => ({ findPartnerSession: h.find }));
vi.mock("@/lib/channels", async (original) => ({
  ...(await original<typeof Canais>()),
  getAdapter: () => ({ templates: { create: h.create, list: h.list } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const q = {
        select: () => q,
        eq: () => q,
        delete: () => {
          const record = { tabela: table, filtros: [] as Array<[string, string, unknown]> };
          h.deletes.push(record);
          h.ordem.push(`delete:${table}`);
          const d = {
            eq: (c: string, v: unknown) => (record.filtros.push(["eq", c, v]), d),
            neq: (c: string, v: unknown) => (record.filtros.push(["neq", c, v]), d),
            then: (ok: (r: unknown) => unknown) => ok({ error: h.erroDoDelete, count: h.apagadas }),
          };
          return d;
        },
        limit: () => q,
        update: () => q,
        insert: async (row: Record<string, unknown>) => {
          if (table === "agent_inbox_items") h.avisos.push(row);
          return { error: null };
        },
        order: () => q,
        maybeSingle: async () => ({

          data:
            table === "agent_inbox_items"
              ? null
              : { id: "sess-1", provider: "zernio", zernio_account_id: "ACC" },
          error: null,
        }),
        upsert: async (row: Record<string, unknown>) => {
          h.upserts.push(row);
          h.ordem.push(`upsert:${table}`);
          return { error: null };
        },
        then: (ok: (r: unknown) => unknown) => ok({ data: [], error: null }),
      };
      return q;
    },
  }),
}));

import { GET, POST } from "@/app/api/v1/channels/partner/templates/route";

const URL = "https://crm.test/api/v1/channels/partner/templates";
const post = (body: unknown) =>
  POST(new NextRequest(URL, { method: "POST", body: JSON.stringify(body) }));

const BODY = [{ type: "BODY", text: "Olá {{1}}", example: { body_text: [["Ana"]] } }];
const ALLOWED = { ok: true, org: { orgId: "org-da-sessao" }, user: { id: "u-1", idioma: "pt-BR" } };
const REFUSED = () => ({ ok: false, response: new Response(null, { status: 403 }) });

beforeEach(() => {
  vi.clearAllMocks();
  h.upserts = [];
  h.deletes = [];
  h.erroDoDelete = null;
  h.apagadas = 0;
  h.avisos = [];
  h.ordem = [];
  h.role.mockResolvedValue(ALLOWED);
  h.find.mockResolvedValue({ id: "sess-1", archivedAt: null });
  h.list.mockResolvedValue([
    { name: "boas_vindas", language: "pt_BR", status: "APPROVED", category: "UTILITY", components: BODY },
  ]);
  h.create.mockResolvedValue({});
});

describe("brokered channel model route", () => {
  it("read asks agent; sync and create ask admin", async () => {
    expect((await GET()).status).toBe(200);
    expect((await post({ acao: "sincronizar" })).status).toBe(200);
    expect(h.role.mock.calls.map((c) => c[0])).toEqual(["agent", "admin"]);
  });

  it("role refused (viewer on POST) returns 403 before looking at connection or body", async () => {
    h.role.mockResolvedValue(REFUSED());

    h.find.mockResolvedValue(null);
    expect((await post({ acao: "apagar" })).status).toBe(403);
    expect((await GET()).status).toBe(403);
    expect(h.find).not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
  });

  it("invalid body is 422 and does not touch the platform", async () => {
    for (const bodyLocal of [
      null,
      {},
      { acao: "apagar" },
      { acao: "criar", name: "x", language: "pt_BR" },
      { acao: "criar", name: "x", language: "pt_BR", category: "OUTRA", components: BODY },
    ]) {
      expect((await post(bodyLocal)).status, JSON.stringify(bodyLocal)).toBe(422);
    }
    expect(h.create).not.toHaveBeenCalled();
    expect(h.list).not.toHaveBeenCalled();
  });

  it("create uses the SESSION organization (not the body) and audits with the author", async () => {
    const r = await post({
      acao: "criar",
      organization_id: "org-do-corpo",
      name: "boas_vindas",
      language: "pt_BR",
      components: BODY,
    });
    expect(r.status).toBe(200);
    expect(h.create).toHaveBeenCalledWith({
      organizationId: "org-da-sessao",
      sessionRef: "ACC",
      draft: { name: "boas_vindas", language: "pt_BR", category: "UTILITY", components: BODY },
    });
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "template.created", actorUserId: "u-1", organizationId: "org-da-sessao" }),
    );
    expect(h.upserts[0]).toMatchObject({ organization_id: "org-da-sessao", channel_session_id: "sess-1" });
  });

  it("⭐ synchronize deletes, before upsert, only models from ANOTHER account in this connection", async () => {
    expect((await post({ acao: "sincronizar" })).status).toBe(200);

    expect(h.deletes).toEqual([
      {
        tabela: "meta_templates",
        filtros: [
          ["eq", "organization_id", "org-da-sessao"],
          ["eq", "channel_session_id", "sess-1"],
          ["neq", "waba_id", "ACC"],
        ],
      },
    ]);
    expect(h.ordem).toEqual(["delete:meta_templates", "upsert:meta_templates"]);
  });

  it("the cleanup that fails does not drop the synchronization — the upsert follows and the route responds 200", async () => {
    h.erroDoDelete = { message: "permission denied" };
    expect((await post({ acao: "sincronizar" })).status).toBe(200);
    expect(h.upserts).toHaveLength(1);
    expect(h.avisos).toHaveLength(1);
  });

  it("synchronizing that you took models from another account will notify you in the Center", async () => {
    h.apagadas = 2;
    expect((await post({ acao: "sincronizar" })).status).toBe(200);
    expect(h.avisos).toHaveLength(1);
    expect(h.avisos[0]).toMatchObject({ organization_id: "org-da-sessao", kind: "channel_template_review" });
  });

  it("synchronizing without anything to remove does not open a warning", async () => {
    expect((await post({ acao: "sincronizar" })).status).toBe(200);
    expect(h.avisos).toEqual([]);
  });

  it("⭐ Sync that took template.deleted audits templates, with reason and count", async () => {
    h.apagadas = 2;
    expect((await post({ acao: "sincronizar" })).status).toBe(200);
    expect(h.audit).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "template.deleted",
        actorUserId: "u-1",
        organizationId: "org-da-sessao",
        resourceType: "channel_session",
        resourceId: "sess-1",
        metadata: { motivo: "conta_trocada", apagados: 2 },
      }),
    );
  });

  it("sync with nothing to remove does not audit deletion", async () => {
    expect((await post({ acao: "sincronizar" })).status).toBe(200);
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("cleaning refused does not audit deletion: no model left", async () => {
    h.erroDoDelete = { message: "service_configuration_invalid" };
    h.apagadas = 2;
    expect((await post({ acao: "sincronizar" })).status).toBe(200);
    expect(h.audit).not.toHaveBeenCalled();
  });
});
