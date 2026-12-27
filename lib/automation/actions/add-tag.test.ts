// Adaptado do PR https://github.com/jmpo/DeskcommCRM/pull/89 (projeto sob licença MIT).
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/customer-service/automation-source", () => ({
  originFromAutomationEvent: vi.fn(async () => null),
}));

import { getAction } from "@/lib/automation/actions";
import "@/lib/automation/actions/add-tag";
import type { ActionCtx } from "@/lib/automation/types";


function database(initial: Record<string, string[]>, failureOfReading = false) {
  const rows: Record<string, string[]> = { ...initial };
  const writes: Array<{ tabela: string; tags: string[] }> = [];
  const events: Array<Record<string, unknown>> = [];
  const joins: Array<{ rpc: string; args: Record<string, unknown> }> = [];

  const admin = {
    async rpc(name: string, args: Record<string, unknown>) {
      if (name === "emit_event") {
        events.push(args);
        return { data: null, error: null };
      }
      if (name !== "fn_lead_adicionar_etiquetas" && name !== "fn_contato_adicionar_etiquetas") {
        throw new Error(`banco de mentira: rpc desconhecida ${name}`);
      }
      joins.push({ rpc: name, args });
      if (failureOfReading) return { data: null, error: { message: "indisponível" } };

      const id = String(name === "fn_lead_adicionar_etiquetas" ? args.p_lead : args.p_contato);
      const requested = ((args.p_etiquetas as string[] | undefined) ?? []).map(String);

      if (!(id in rows)) return { data: null, error: null };

      const before = rows[id]!;
      const added = requested.filter((t) => !before.includes(t));
      const table = name === "fn_lead_adicionar_etiquetas" ? "crm_leads" : "contacts";
      if (added.length) {
        rows[id] = [...before, ...added];
        writes.push({ tabela: table, tags: rows[id]! });
      }
      return { data: { tags: rows[id]!, adicionadas: added }, error: null };
    },
  } as unknown as ActionCtx["admin"];
  return { admin, linhas: rows, gravacoes: writes, eventos: events, juncoes: joins };
}

function ctx(
  admin: ActionCtx["admin"],
  context: Record<string, unknown>,
  ruleId: string,
): ActionCtx {
  return {
    admin,
    organizationId: "org-1",
    ruleId,
    ruleName: ruleId,
    event: { id: "ev-1" } as ActionCtx["event"],
    requestId: "req-1",
    context,
  } as ActionCtx;
}

const addTag = () => getAction("add_tag")!;

describe("add_tag merges stored tags", () => {
  it("⭐ two rules for the SAME event: the second preserves the first rule's tag", async () => {
    const { admin, linhas: rows } = database({ "lead-1": [] });

    const photo = { lead: { id: "lead-1", contact_id: "c-1", tags: [] as string[] } };

    await addTag().execute(ctx(admin, structuredClone(photo), "etiqueta-produto"), {
      tags: ["produto-a"],
    });
    await addTag().execute(ctx(admin, structuredClone(photo), "confirmacao"), {
      tags: ["origem-web", "formulario"],
    });

    expect(rows["lead-1"]).toEqual(["produto-a", "origem-web", "formulario"]);
  });

  it("⭐ the action does not build the list: the database function merges the CURRENT row", async () => {


    const { admin, juncoes: joins } = database({ "lead-1": ["do-banco"] });
    await addTag().execute(
      ctx(admin, { lead: { id: "lead-1", tags: ["da-foto-velha"] } }, "r"),
      { tags: ["nova"] },
    );

    expect(joins).toHaveLength(1);
    expect(joins[0]!.rpc).toBe("fn_lead_adicionar_etiquetas");
    expect(joins[0]!.args).toMatchObject({
      p_org: "org-1",
      p_lead: "lead-1",
      p_etiquetas: ["nova"],
    });
  });

  it("the event announces only tags actually added", async () => {
    const { admin, eventos: events } = database({ "lead-1": ["origem-web"] });
    await addTag().execute(ctx(admin, { lead: { id: "lead-1", tags: [] } }, "r"), {
      tags: ["origem-web", "formulario"],
    });

    expect(events[0]?.p_payload).toMatchObject({
      added_tags: ["formulario"],
      tags: ["origem-web", "formulario"],
    });
  });

  it("all tags already present: no write or announcement", async () => {
    const { admin, gravacoes: writes, eventos: events } = database({ "lead-1": ["origem-web", "formulario"] });
    const r = await addTag().execute(ctx(admin, { lead: { id: "lead-1", tags: [] } }, "r"), {
      tags: ["origem-web"],
    });

    expect(r).toMatchObject({ status: "success", detail: { added: [] } });
    expect(writes).toHaveLength(0);
    expect(events).toHaveLength(0);
  });

  it("without a deal in context, tags the CONTACT using the same rule", async () => {
    const { admin, linhas: rows, juncoes: joins } = database({ "contato-1": ["cliente"] });
    await addTag().execute(ctx(admin, { contact: { id: "contato-1", tags: [] } }, "r"), {
      tags: ["origem-web"],
    });

    expect(joins[0]!.rpc).toBe("fn_contato_adicionar_etiquetas");
    expect(rows["contato-1"]).toEqual(["cliente", "origem-web"]);
  });
  it("unavailable reads do not allow writing the old snapshot", async () => {
    const {admin,gravacoes: writes,eventos: events} = database({"lead-1":["atual"]},true);
    const r = await addTag().execute(ctx(admin,{lead:{id:"lead-1",tags:[]}},"r"),{tags:["nova"]});
    expect(r.status).toBe("failed");expect(writes).toHaveLength(0);expect(events).toHaveLength(0);
  });
  it("a missing row produces no write or nonexistent change event", async () => {
    const {admin,gravacoes: writes,eventos: events} = database({});
    const r = await addTag().execute(ctx(admin,{lead:{id:"lead-1",tags:[]}},"r"),{tags:["nova"]});
    expect(r.status).toBe("skipped");expect(writes).toHaveLength(0);expect(events).toHaveLength(0);
  });

  it("the context snapshot carries the stored data", async () => {
    const { admin } = database({ "lead-1": ["atual"] });
    const context = { lead: { id: "lead-1", tags: [] as string[] } };
    await addTag().execute(ctx(admin, context, "r"), { tags: ["nova"] });

    expect(context.lead.tags).toEqual(["atual", "nova"]);
  });
});

describe("add_tag adds Google Ads tags through the same native write", () => {
  const origin = {
    source: "google_ads",
    source_metadata: { ad_platform: "google_ads", utm_campaign: "Consultas", google_campaign_id: "123" },
  };

  it.each([
    ["card", "fn_lead_adicionar_etiquetas", "lead-1", "lead.tag_added"],
    ["contato", "fn_contato_adicionar_etiquetas", "c-1", "contact.tag_added"],
  ])("destination %s preserves organization, literals, idempotency and loop-prevention event", async (destination, rpc, id, event) => {
    const { admin, linhas: rows, juncoes: joins, eventos: events } = database({ "lead-1": ["anterior"], "c-1": ["anterior"] });
    const contextLocal = ctx(admin, { lead: { id: "lead-1", contact_id: "c-1", ...origin } }, "r-google");
    const config = { tags: ["literal {{nao_interpola}}"], google_ads_fields: ["campaign"], destino: destination };

    await addTag().execute(contextLocal, config);
    await addTag().execute(contextLocal, config);

    expect(joins[0]).toMatchObject({ rpc, args: {
      p_org: "org-1",
      p_etiquetas: ["literal {{nao_interpola}}", "Google Ads · campanha: Consultas [123]"],
    } });
    expect(rows[id!]).toEqual(["anterior", "literal {{nao_interpola}}", "Google Ads · campanha: Consultas [123]"]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      p_event_type: event, p_organization_id: "org-1", p_entity_id: id,
      p_payload: { added_tags: ["literal {{nao_interpola}}", "Google Ads · campanha: Consultas [123]"] },
      p_metadata: { caused_by_rule: "r-google" },
    });
  });

  it("creates automatic tags only by explicit choice and ignores empty fields", async () => {
    const { admin, juncoes: joins } = database({ "lead-1": [] });
    const contextLocal = ctx(admin, { lead: { id: "lead-1", ...origin } }, "r");
    expect(await addTag().execute(contextLocal, { tags: [] })).toMatchObject({ status: "skipped", detail: { reason: "no_tags" } });
    expect(await addTag().execute(contextLocal, { tags: [], google_ads_fields: ["account"] })).toMatchObject({ status: "skipped", detail: { reason: "no_tags" } });
    expect(joins).toHaveLength(0);
    await addTag().execute(contextLocal, { tags: [], google_ads_fields: ["campaign"] });
    expect(joins[0]?.args.p_etiquetas).toEqual(["Google Ads · campanha: Consultas [123]"]);
  });

  it("without Google origin, still applies the same literals", async () => {
    const { admin, juncoes: joins } = database({ "lead-1": [] });
    await addTag().execute(ctx(admin, { lead: { id: "lead-1", source: "meta_ads", source_metadata: { utm_campaign: "Consultas" } } }, "r"), {
      tags: ["literal"], google_ads_fields: ["campaign"],
    });
    expect(joins[0]?.args.p_etiquetas).toEqual(["literal"]);
  });

  it("another organization's row still produces no write or event", async () => {
    const { admin, juncoes: joins, eventos: events } = database({});
    const result = await addTag().execute(ctx(admin, { lead: { id: "lead-1", contact_id: "outro-tenant", ...origin } }, "r"), {
      tags: [], google_ads_fields: ["campaign"], destino: "contato",
    });
    expect(result).toMatchObject({ status: "skipped", detail: { reason: "no_contact" } });
    expect(joins[0]?.args).toMatchObject({ p_org: "org-1", p_contato: "outro-tenant" });
    expect(events).toHaveLength(0);
  });
});
