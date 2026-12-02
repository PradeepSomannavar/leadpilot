import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { etiquetarProdutoAposEnvio } from "@/lib/agent-engine/agent/etiqueta-apos-envio";
import type { ChannelSendResult } from "@/lib/agent-engine/channel-adapter";
import {
  etiquetaDoCodigo,
  etiquetarNegocioComProdutoApresentado,
} from "@/lib/leads/etiqueta-do-produto-apresentado";

const ORG = "org-1";
const CONTACT = "contato-1";
const CODE = "TENIS-CORRIDA-01";

interface Deal {
  id: string;
  organization_id: string;
  contact_id: string;
  pipeline_id: string;
  status: "open" | "won" | "lost";
  last_activity_at: string | null;
  created_at: string;
  tags: string[] | null;
}

const deal = (over: Partial<Deal> = {}): Deal => ({
  id: "negocio-1",
  organization_id: ORG,
  contact_id: CONTACT,
  pipeline_id: "funil-1",
  status: "open",
  last_activity_at: "2026-09-29T12:00:00Z",
  created_at: "2026-09-28T12:00:00Z",
  tags: [],
  ...over,
});

function database(deals: Deal[], opts: { eventoFalha?: boolean; corridaNoUpdate?: boolean } = {}) {
  const events: Array<{ tipo: string; entidade: string; payload: Record<string, unknown> }> = [];
  const activities: Array<{ lead_id: string; type: string; reason: string; payload: Record<string, unknown> }> = [];
  const queries: Array<{ sql: string; params: unknown[] }> = [];

  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("from crm_leads l")) {
        const [org, contact] = params as [string, string];
        return { rows: deals.filter((n) => n.organization_id === org && n.contact_id === contact) };
      }
      if (sql.includes("update crm_leads")) {
        if (opts.corridaNoUpdate) return { rows: [] };
        const [org, id, label, ceiling] = params as [string, string, string, number];
        const n = deals.find((x) => x.organization_id === org && x.id === id);
        const tags = n?.tags ?? [];
        if (!n || n.status !== "open" || tags.includes(label) || tags.length >= ceiling) return { rows: [] };
        n.tags = [...tags, label];
        return { rows: [{ tags: n.tags }] };
      }
      if (sql.includes("public.emit_event")) {
        if (opts.eventoFalha) throw new Error("emit_event indisponível");
        const [type, entity, , payload] = params as [string, string, string, string];
        events.push({ tipo: type, entidade: entity, payload: JSON.parse(payload) });
        return { rows: [{ emit_event: "evt-1" }] };
      }
      if (sql.includes("from crm_pipelines")) return { rows: [] };
      if (sql.includes("insert into crm_lead_activities")) {
        const p = params as unknown[];
        activities.push({
          lead_id: p[1] as string,
          type: p[3] as string,
          reason: p[9] as string,
          payload: JSON.parse(p[11] as string),
        });
        return { rows: [] };
      }
      if (sql.includes("insert into event_log")) return { rows: [] };
      throw new Error(`consulta não prevista: ${sql.slice(0, 60)}`);
    },
  };
  return { pool, eventos: events, atividades: activities, consultas: queries, negocios: deals };
}

const ENTRY = { organizationId: ORG, contactId: CONTACT, codigo: CODE, agentId: "agente-1", messageId: "msg-1" };

describe("the rule — the product presented becomes the business label", () => {
  it("only open business: code in lowercase, with event and timeline", async () => {
    const b = database([deal({ tags: ["cliente-novo"] })]);
    const r = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);

    expect(r).toEqual({ etiquetou: true, leadId: "negocio-1", etiqueta: "tenis-corrida-01", falhasDoRastro: [] });
    expect(b.negocios[0]!.tags).toEqual(["cliente-novo", "tenis-corrida-01"]);


    expect(b.eventos).toEqual([
      {
        tipo: "lead.tag_added",
        entidade: "crm_lead",
        payload: { added_tags: ["tenis-corrida-01"], tags: ["cliente-novo", "tenis-corrida-01"] },
      },
    ]);
    expect(b.atividades).toHaveLength(1);
    expect(b.atividades[0]).toMatchObject({ lead_id: "negocio-1", type: "lead_edited" });
    expect(b.atividades[0]!.reason).toContain("tenis-corrida-01");
  });

  it("all reading and writing is filtered by the organization", async () => {
    const b = database([deal()]);
    await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    const reading = b.consultas.find((c) => c.sql.includes("from crm_leads l"))!;
    expect(reading.sql).toMatch(/l\.organization_id = \$1 and l\.contact_id = \$2/);
    expect(reading.params).toEqual([ORG, CONTACT]);
    const write = b.consultas.find((c) => c.sql.includes("update crm_leads"))!;
    expect(write.sql).toMatch(/where organization_id = \$1 and id = \$2 and status = 'open'/);
    expect(write.params[0]).toBe(ORG);
  });

  it("does not duplicate: the business that already has the tag is not touched or generates an event", async () => {
    const b = database([deal({ tags: ["tenis-corrida-01"] })]);
    const r = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    expect(r).toMatchObject({ etiquetou: false, motivo: "ja_tinha" });
    expect(b.negocios[0]!.tags).toEqual(["tenis-corrida-01"]);
    expect(b.consultas.some((c) => c.sql.includes("update crm_leads"))).toBe(false);
    expect(b.eventos).toHaveLength(0);
  });

  it("does not duplicate two consecutive shipments of the same product", async () => {
    const b = database([deal()]);
    await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    const second = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    expect(second).toMatchObject({ etiquetou: false, motivo: "ja_tinha" });
    expect(b.negocios[0]!.tags).toEqual(["tenis-corrida-01"]);
    expect(b.eventos).toHaveLength(1);
  });

  it("no open deal (only earnings): no label", async () => {
    const b = database([deal({ status: "won" })]);
    const r = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    expect(r).toMatchObject({ etiquetou: false, motivo: "sem_negocio_aberto" });
    expect(b.negocios[0]!.tags).toEqual([]);
  });

  it("two open businesses: don't guess which one", async () => {
    const b = database([
      deal({ id: "negocio-1" }),
      deal({ id: "negocio-2", last_activity_at: "2026-09-29T13:00:00Z" }),
    ]);
    const r = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    expect(r).toMatchObject({ etiquetou: false, motivo: "mais_de_um_negocio_aberto" });
    expect(b.negocios.map((n) => n.tags)).toEqual([[], []]);
  });

  it("on the editor's ceiling of 20 labels: it's nothing more than him", async () => {
    const vinte = Array.from({ length: 20 }, (_, i) => `t${i}`);
    const b = database([deal({ tags: vinte })]);
    const r = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    expect(r).toMatchObject({ etiquetou: false, motivo: "teto_de_etiquetas" });
    expect(b.negocios[0]!.tags).toHaveLength(20);
  });

  it("the thing changed between reading and writing: no event about what was not recorded", async () => {
    const b = database([deal()], { corridaNoUpdate: true });
    const r = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    expect(r).toMatchObject({ etiquetou: false, motivo: "mudou_no_meio" });
    expect(b.eventos).toHaveLength(0);
    expect(b.atividades).toHaveLength(0);
  });

  it("the event fails: the label stays, the timeline leaves, and the failure is returned to the log", async () => {
    const b = database([deal()], { eventoFalha: true });
    const r = await etiquetarNegocioComProdutoApresentado(b.pool as never, ENTRY);
    expect(r.etiquetou).toBe(true);
    if (r.etiquetou) expect(r.falhasDoRastro[0]).toMatch(/^evento: emit_event indisponível/);
    expect(b.negocios[0]!.tags).toEqual(["tenis-corrida-01"]);
    expect(b.atividades).toHaveLength(1);
  });

  it("code that does not fit on a label (40) does not become a cut label", () => {
    expect(etiquetaDoCodigo("  TENIS-CORRIDA-01 ")).toBe("tenis-corrida-01");
    expect(etiquetaDoCodigo("X".repeat(41))).toBeNull();
    expect(etiquetaDoCodigo("   ")).toBeNull();
  });
});



const log = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });
const SENT: ChannelSendResult = { kind: "sent", idempotencyKey: "k", messageId: "msg-1" };
const PORTAO = {
  preview: false,
  produtoApresentado: CODE,
  outcome: SENT,
  tenantId: ORG,
  contactId: CONTACT,
  agentId: "agente-1",
};

describe("the gate after shipping", () => {
  it("message SENT with product: label the real deal (real rule, fake bank)", async () => {
    const b = database([deal()]);
    const l = log();
    await etiquetarProdutoAposEnvio(b.pool as never, l, PORTAO);
    expect(b.negocios[0]!.tags).toEqual(["tenis-corrida-01"]);
    expect(l.info).toHaveBeenCalledWith(
      "negócio etiquetado com o produto apresentado",
      expect.objectContaining({ lead_id: "negocio-1", etiqueta: "tenis-corrida-01" }),
    );
  });

  it("the label carries the message that presented the product and the agent", async () => {
    const tag = vi.fn(async () => ({ etiquetou: false as const, motivo: "ja_tinha" as const }));
    await etiquetarProdutoAposEnvio({} as never, log(), PORTAO, tag);
    expect(tag).toHaveBeenCalledWith(
      {},
      { organizationId: ORG, contactId: CONTACT, codigo: CODE, agentId: "agente-1", messageId: "msg-1" },
    );
  });

  it("replay of already accepted submission (`already_sent`) also label — does not duplicate, the rule guarantees", async () => {
    const tag = vi.fn(async () => ({ etiquetou: false as const, motivo: "ja_tinha" as const }));
    await etiquetarProdutoAposEnvio({} as never, log(), {
      ...PORTAO,
      outcome: { kind: "already_sent", idempotencyKey: "k", messageId: null },
    }, tag);
    expect(tag).toHaveBeenCalledOnce();
  });

  it("in PREVIOUS no label", async () => {
    const tag = vi.fn();
    await etiquetarProdutoAposEnvio({} as never, log(), { ...PORTAO, preview: true }, tag as never);
    expect(tag).not.toHaveBeenCalled();
  });

  it("no product in shipping no label", async () => {
    const tag = vi.fn();
    await etiquetarProdutoAposEnvio({} as never, log(), { ...PORTAO, produtoApresentado: null }, tag as never);
    expect(tag).not.toHaveBeenCalled();
  });

  it("what didn't come out doesn't label: queue, block, failure, channel out", async () => {
    const notLeft: ChannelSendResult[] = [
      { kind: "queued", idempotencyKey: "k", messageId: null },
      { kind: "blocked", idempotencyKey: "k" },
      { kind: "failed", idempotencyKey: "k", messageId: null },
      { kind: "unavailable", reason: "sessão caiu" },
    ];
    for (const outcome of notLeft) {
      const tag = vi.fn();
      await etiquetarProdutoAposEnvio({} as never, log(), { ...PORTAO, outcome }, tag as never);
      expect(tag, outcome.kind).not.toHaveBeenCalled();
    }
  });

  it("error when tagging DOES NOT launch — the message has already gone out and the model cannot read 'failed'", async () => {
    const l = log();
    const tag = vi.fn(async () => {
      throw new Error("connection terminated");
    });
    await expect(
      etiquetarProdutoAposEnvio({} as never, l, PORTAO, tag as never),
    ).resolves.toBeUndefined();
    expect(l.warn).toHaveBeenCalledWith(
      "falha ao etiquetar o negócio com o produto apresentado (segue)",
      { error: "connection terminated" },
    );
  });
});



const SOURCE = readFileSync(join(process.cwd(), "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
const bodySend = (() => {
  const i = SOURCE.indexOf("send_message: tool({");
  const j = SOURCE.indexOf("update_lead_state: tool({", i);
  expect(i).toBeGreaterThan(-1);
  expect(j).toBeGreaterThan(i);
  return SOURCE.slice(i, j);
})();

describe("the wiring in send_message", () => {
  it("the gate runs AFTER sending it through the chain and BEFORE returning the result to the model", () => {
    const send = bodySend.indexOf("const outcome = chain.outcome;");
    const portao = bodySend.indexOf("await etiquetarProdutoAposEnvio(pool, runLog, {");
    const returns = bodySend.indexOf("switch (outcome.kind) {");
    expect(send).toBeGreaterThan(-1);
    expect(portao).toBeGreaterThan(send);
    expect(returns).toBeGreaterThan(portao);
  });

  it("the gate receives the preview, the resolved product and the channel's outcome", () => {
    const call = bodySend.slice(bodySend.indexOf("await etiquetarProdutoAposEnvio("));
    const args = call.slice(0, call.indexOf("});"));
    expect(args).toContain("preview: Boolean(preview)");
    expect(args).toContain("produtoApresentado,");
    expect(args).toContain("outcome,");
    expect(args).toContain("contactId: leadId");
  });

  it("the product only counts as displayed after the code has resolved a product from the catalog", () => {
    const prepare = bodySend.indexOf("prepararFotosDoProduto(");
    const refusal = bodySend.indexOf("if (!preparadas.ok)");
    const brand = bodySend.indexOf("produtoApresentado = produto_codigo.trim();");
    expect(prepare).toBeGreaterThan(-1);
    expect(refusal).toBeGreaterThan(prepare);
    expect(brand).toBeGreaterThan(refusal);
  });
});
