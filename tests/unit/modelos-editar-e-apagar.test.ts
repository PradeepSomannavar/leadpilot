import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as Canais from "@/lib/channels";
import { executarGestao, usosDoModelo } from "@/lib/channels/gestao-de-modelos";
import { lerConteudo, montarComponents, paraFormulario } from "@/lib/channels/template-conteudo";


function databaseFalse(tables: Record<string, unknown[]>) {
  const deletes: string[] = [];
  const customer = {
    from(table: string) {
      let erasing = false;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        in: () => q,
        not: () => q,
        neq: () => q,
        order: () => q,
        delete: () => {
          erasing = true;
          deletes.push(table);
          return q;
        },
        upsert: async () => ({ error: null }),
        maybeSingle: async () => ({ data: (tables[table] ?? [])[0] ?? null, error: null }),
        then: (ok: (r: unknown) => unknown) => ok({ data: erasing ? null : (tables[table] ?? []), error: null }),
      };
      return q;
    },
  };
  return { cliente: customer as never, deletes };
}

describe("back and forth of content", () => {
  it("⭐ the form filled from the template reassembles the same components", () => {
    const original = montarComponents({
      body: "Hola {{1}}, sale ₲150.000. ¿Te lo reservamos?",
      footer: "Loja Exemplo",
      exemplos: ["María"],
      cabecalho: { texto: "Oferta", midiaUrl: "" },
      botoes: [
        { tipo: "quick_reply", texto: "Sí, lo quiero" },
        { tipo: "url", texto: "View", url: "https://loja.example/produto" },
        { tipo: "phone_number", texto: "Llamar", telefone: "+5511900000000" },
      ],
    });
    const f = paraFormulario(lerConteudo(original));
    const remontado = montarComponents({
      body: f.corpo,
      footer: f.rodape,
      exemplos: f.exemplos,
      cabecalho: { texto: f.cabecalho, midiaUrl: f.midiaUrl },
      botoes: f.botoes,
    });
    expect(remontado).toEqual(original);
  });
});

describe("where the model is in use", () => {
  it("finds the follow-up that indicates the id and the agent that mentions the name in the prompt", async () => {
    const { cliente: customer } = databaseFalse({
      followup_flow_pointers: [
        { name: "Remarketing", active_version_id: "v1", draft_graph: null },
        { name: "Other", active_version_id: "v2", draft_graph: null },
      ],
      followup_flow_versions: [
        { id: "v1", graph: { nodes: [{ config: { mode: "template", template_id: "tpl-1" } }] } },
        { id: "v2", graph: { nodes: [] } },
      ],
      ai_agents: [{ name: "Vendedor", published_version_id: "a1" }],
      ai_agent_versions: [{ id: "a1", system_prompt: "usá recordatorio_oferta si la ventana cerró" }],
    });
    const usos = await usosDoModelo(customer, "org", { name: "recordatorio_oferta", ids: ["tpl-1"] });
    expect(usos).toEqual([
      { tipo: "fluxo", nome: "Remarketing" },
      { tipo: "agente", nome: "Vendedor" },
    ]);
  });
});

describe("executarGestao", () => {
  const scope = { orgId: "org", sessionId: "sess", sessionRef: "ACC" };
  const ops = () => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(async () => ({})), remove: vi.fn(async () => {}) });

  it("⭐ delete model in use DOES NOT delete without confirmation — returns where", async () => {
    const { cliente: customer, deletes } = databaseFalse({
      meta_templates: [{ id: "tpl-1" }],
      followup_flow_pointers: [{ name: "Remarketing", active_version_id: null, draft_graph: { x: "tpl-1" } }],
      ai_agents: [],
    });
    const o = ops();
    const r = await executarGestao(o as never, customer, scope, { acao: "apagar", name: "x", language: "es", confirmado: false });
    expect(r).toEqual({ ok: false, codigo: "em_uso", usos: [{ tipo: "fluxo", nome: "Remarketing" }] });
    expect(o.remove).not.toHaveBeenCalled();
    expect(deletes).toEqual([]);
  });

  it("with confirmation, erase it on the platform and remove it from the mirror", async () => {
    const { cliente: customer, deletes } = databaseFalse({ meta_templates: [{ id: "tpl-1" }] });
    const o = ops();
    const r = await executarGestao(o as never, customer, scope, { acao: "apagar", name: "x", language: "es", confirmado: true });
    expect(r).toEqual({ ok: true, acao: "apagar" });
    expect(o.remove).toHaveBeenCalledWith({ organizationId: "org", sessionRef: "ACC", name: "x", language: "es" });
    expect(deletes).toEqual(["meta_templates"]);
  });

  it("edit sends only the components, with model name and language", async () => {
    const { cliente: customer } = databaseFalse({});
    const o = ops();
    const components = [{ type: "BODY", text: "nuevo" }];
    await executarGestao(o as never, customer, scope, { acao: "editar", name: "x", language: "es", components });
    expect(o.update).toHaveBeenCalledWith({ organizationId: "org", sessionRef: "ACC", name: "x", language: "es", patch: { components } });
  });
});


const h = vi.hoisted(() => ({
  role: vi.fn(),
  audit: vi.fn(),
  find: vi.fn(),
  list: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  tabelas: {} as Record<string, unknown[]>,
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/channels/connect", () => ({ findPartnerSession: h.find }));
vi.mock("@/lib/channels", async (original) => ({
  ...(await original<typeof Canais>()),
  getAdapter: () => ({ templates: { create: vi.fn(), list: h.list, update: h.update, remove: h.remove } }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const base = databaseFalse(h.tabelas).cliente as unknown as { from: (t: string) => Record<string, unknown> };
    return {
      from: (t: string) => {
        const q = base.from(t);
        if (t === "channel_sessions") {
          q.maybeSingle = async () => ({ data: { id: "sess-1", provider: "zernio", zernio_account_id: "ACC" }, error: null });
        }
        return q;
      },
    };
  },
}));

import { POST } from "@/app/api/v1/channels/partner/templates/route";

const post = (body: unknown) =>
  POST(new NextRequest("https://crm.test/api/v1/channels/partner/templates", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  h.role.mockResolvedValue({ ok: true, org: { orgId: "org" }, user: { id: "u-1", idioma: "pt-BR" } });
  h.find.mockResolvedValue({ id: "sess-1", archivedAt: null });
  h.list.mockResolvedValue([]);
  h.update.mockResolvedValue({});
  h.remove.mockResolvedValue(undefined);
  h.tabelas = { meta_templates: [{ id: "tpl-1" }], ai_agents: [] };
});

describe("template route — edit and delete", () => {
  it("edit and delete ask admin, how to create", async () => {
    await post({ acao: "editar", name: "x", language: "es", components: [{ type: "BODY", text: "a" }] });
    expect(h.role).toHaveBeenCalledWith("admin", expect.anything());
  });

  it("edit calls the platform and audits template.updated", async () => {
    const r = await post({ acao: "editar", name: "x", language: "es", components: [{ type: "BODY", text: "a" }] });
    expect(r.status).toBe(200);
    expect(h.update).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "template.updated", actorUserId: "u-1" }));
  });

  it("⭐ delete model in use responds 409 with usage and does not delete", async () => {
    h.tabelas.followup_flow_pointers = [{ name: "Remarketing", active_version_id: null, draft_graph: { t: "tpl-1" } }];
    const r = await post({ acao: "apagar", name: "x", language: "es" });
    expect(r.status).toBe(409);
    const j = (await r.json()) as { error: { code: string; details: { usos: string[] } } };
    expect(j.error.code).toBe("template_in_use");
    expect(j.error.details.usos).toEqual(["Follow-up «Remarketing»"]);
    expect(h.remove).not.toHaveBeenCalled();
  });

  it("delete confirmed calls the platform and audits template.deleted", async () => {
    const r = await post({ acao: "apagar", name: "x", language: "es", confirmado: true });
    expect(r.status).toBe(200);
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "template.deleted" }));
  });
});
