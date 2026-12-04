// lib/propostas/aviso-de-revisao.test.ts
import { describe, expect, it } from "vitest";

import {
  EVENTO_PROPOSTA_PRONTA_PARA_REVISAO,
  avisarQuePropostaPrecisaDeRevisao,
  resolverAvisoDeRevisaoSeProntaOuEncerrada,
  tituloDoAviso,
} from "./aviso-de-revisao";

interface Opts {
  avisoAbertoExistente?: boolean;
  proposta?: Record<string, unknown> | null;
  contato?: { name: string | null; display_name: string | null } | null;
}

function buildSupabaseMock(opts: Opts) {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const updates: Array<{ table: string; patch: Record<string, unknown> }> = [];
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    chain.select = () => chain;
    chain.eq = () => chain;
    chain.update = (patch: Record<string, unknown>) => {
      updates.push({ table, patch });
      return chain;
    };
    chain.insert = (row: Record<string, unknown>) => {
      inserts.push({ table, row });
      return chain;
    };
    chain.maybeSingle = async () => {
      if (table === "agent_inbox_items") return { data: opts.avisoAbertoExistente ? { id: "aviso-1" } : null, error: null };
      if (table === "crm_proposals") return { data: opts.proposta ?? null, error: null };
      if (table === "contacts") return { data: opts.contato ?? null, error: null };
      return { data: null, error: null };
    };
    return chain;
  };
  return { from, inserts, updates };
}


const READY = {
  template_slug: "site_institucional",
  pricing_status: "catalog",
  secoes_editadas: null,
  briefing_json: {
    client: { name: "Maria", company: "Imobiliária Exemplo" },
    project: { name: "Website", objective: "gerar contatos" },
    scope: { pages_list: "Home, Contato" },
    included: { list: "Layout" },
    excluded: { list: "Hospedagem" },
  },
  total_cents: 100000,
  moeda: "BRL",
  prazo_dias_uteis: 30,
  valid_until: "2026-10-16",
  created_at: "2026-09-26T00:00:00.000Z",
  contact_id: null,
};

describe("tituloDoAviso", () => {
  it("nomeia the proposta and the cliente", () => {
    expect(tituloDoAviso("Site catálogo", "Maria")).toBe("Proposal «Site catálogo» for Maria is ready for review");
  });
  it("without cliente, só the proposta", () => {
    expect(tituloDoAviso("Site catálogo", null)).toBe("Proposal «Site catálogo» is ready for review");
  });
  it("corta título enorme in 80 caracteres", () => {
    expect(tituloDoAviso("x".repeat(300), null)).toBe(`Proposal «${"x".repeat(80)}» is ready for review`);
  });
});

describe("avisarQuePropostaPrecisaDeRevisao", () => {
  it("abre the aviso with warn and título nomeado, and emite the evento", async () => {
    const db = buildSupabaseMock({
      proposta: { titulo: "Site catálogo", lead_id: "lead-1", contact_id: "c-1" },
      contato: { name: "Maria", display_name: null },
    });
    await avisarQuePropostaPrecisaDeRevisao(db as never, "org-1", "prop-1");
    const notice = db.inserts.find((i) => i.table === "agent_inbox_items")?.row;
    expect(notice).toMatchObject({
      organization_id: "org-1",
      kind: "proposta_pronta_para_revisao",
      severity: "warn",
      title: "Proposal «Site catálogo» for Maria is ready for review",
      ref_kind: "proposal",
      ref_id: "prop-1",
      status: "open",
    });
    const event = db.inserts.find((i) => i.table === "event_log")?.row;
    expect(event).toMatchObject({
      organization_id: "org-1",
      event_type: EVENTO_PROPOSTA_PRONTA_PARA_REVISAO,
      entity_kind: "proposal",
      entity_id: "prop-1",
      payload: { proposal_id: "prop-1", lead_id: "lead-1" },
    });
  });

  it("aviso já open: nãthe insere of novo NEM emite evento (preencher field of novo nãthe reabre notificaçãthe)", async () => {
    const db = buildSupabaseMock({ avisoAbertoExistente: true });
    await avisarQuePropostaPrecisaDeRevisao(db as never, "org-1", "prop-1");
    expect(db.inserts).toEqual([]);
  });
});

describe("resolverAvisoDeRevisaoSeProntaOuEncerrada", () => {
  it("resolve when model, preçthe and documento estãthe prontos", async () => {
    const db = buildSupabaseMock({ proposta: READY });
    await resolverAvisoDeRevisaoSeProntaOuEncerrada(db as never, "org-1", "prop-1");
    expect(db.updates).toEqual([
      { table: "agent_inbox_items", patch: { status: "resolved", resolved_at: expect.any(String) } },
    ]);
  });

  it("resolver writes resolved_at how ISO válido (C6)", async () => {
    const db = buildSupabaseMock({ proposta: READY });
    await resolverAvisoDeRevisaoSeProntaOuEncerrada(db as never, "org-1", "prop-1");
    const patch = db.updates[0]?.patch as { resolved_at: string };
    expect(typeof patch.resolved_at).toBe("string");
    expect(Number.isNaN(Date.parse(patch.resolved_at))).toBe(false);
  });

  it("NÃthe resolve with field of the documento vazio, same with model and preçthe ok", async () => {
    const db = buildSupabaseMock({ proposta: { ...READY, prazo_dias_uteis: null } });
    await resolverAvisoDeRevisaoSeProntaOuEncerrada(db as never, "org-1", "prop-1");
    expect(db.updates).toEqual([]);
  });

  it("NÃthe resolve without model confirmado", async () => {
    const db = buildSupabaseMock({ proposta: { ...READY, template_slug: null } });
    await resolverAvisoDeRevisaoSeProntaOuEncerrada(db as never, "org-1", "prop-1");
    expect(db.updates).toEqual([]);
  });

  it("NÃthe resolve with preçthe 'missing'", async () => {
    const db = buildSupabaseMock({ proposta: { ...READY, pricing_status: "missing" } });
    await resolverAvisoDeRevisaoSeProntaOuEncerrada(db as never, "org-1", "prop-1");
    expect(db.updates).toEqual([]);
  });

  it("forcar: resolve without read the proposta", async () => {
    const db = buildSupabaseMock({ proposta: null });
    await resolverAvisoDeRevisaoSeProntaOuEncerrada(db as never, "org-1", "prop-1", { forcar: true });
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]).toEqual({
      table: "agent_inbox_items",
      patch: { status: "resolved", resolved_at: expect.any(String) },
    });
  });
});
