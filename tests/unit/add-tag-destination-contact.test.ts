import { describe, expect, it, vi } from "vitest";


vi.mock("@/lib/customer-service/automation-source", () => ({
  originFromAutomationEvent: async () => null,
}));

import { actionSchema } from "@/lib/schemas/webhooks";
import { getAction } from "@/lib/automation/actions";
import type { ActionCtx } from "@/lib/automation/types";
import type { EventRow } from "@/lib/event-log/dispatcher";

import "@/lib/automation/actions/add-tag";

const ORG = "11111111-1111-1111-1111-111111111111";
const LEAD = "1ea1-0000-0000-0000-000000000001";
const CONTACT = "c0c0c0c0-0000-0000-0000-000000000001";

type Join = { rpc: string; args: Record<string, unknown> };

function adminFalse(
  contactInDatabase: { id: string; tags?: string[] } | null,
  leadInDatabase: { id: string; tags?: string[] } | null,
) {
  const joins: Join[] = [];
  const events: Record<string, unknown>[] = [];
  const rows: Record<string, string[]> = {};
  if (contactInDatabase) rows[contactInDatabase.id] = contactInDatabase.tags ?? [];
  if (leadInDatabase) rows[leadInDatabase.id] = leadInDatabase.tags ?? [];

  const admin = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "emit_event") {
        events.push(args);
        return { data: null, error: null };
      }
      const ofJoin = name === "fn_contato_adicionar_etiquetas" || name === "fn_lead_adicionar_etiquetas";
      if (!ofJoin) throw new Error(`dublê: rpc desconhecida ${name}`);
      joins.push({ rpc: name, args });

      const id = String(name === "fn_contato_adicionar_etiquetas" ? args.p_contato : args.p_lead);
      if (!(id in rows)) return { data: null, error: null };
      const before = rows[id]!;
      const added = (args.p_etiquetas as string[]).filter((t) => !before.includes(t));
      if (added.length) rows[id] = [...before, ...added];
      return { data: { tags: rows[id]!, adicionadas: added }, error: null };
    },
  };
  return { admin, juncoes: joins, eventos: events, linhas: rows };
}

function contextLocal(options: {
  lead?: { id: string; contact_id?: string; tags?: string[] } | undefined;
  contact?: { id: string; tags?: string[] } | undefined;
  contatoNoBanco?: { id: string; tags?: string[] } | null;
  leadNoBanco?: { id: string; tags?: string[] } | null;
}) {
  const { admin, juncoes: joins, eventos: events, linhas: rows } = adminFalse(
    options.contatoNoBanco ?? null,
    options.leadNoBanco ?? null,
  );
  const context: Record<string, unknown> = {};
  if (options.lead !== undefined) context.lead = options.lead;
  if (options.contact !== undefined) context.contact = options.contact;
  const ctx = {
    admin,
    organizationId: ORG,
    ruleId: "r0r0r0r0-0000-0000-0000-000000000001",
    ruleName: "Etiqueta de origem",
    event: {
      id: "7e7e7e7e-0000-0000-0000-000000000001",
      organization_id: ORG,
      event_type: "lead.created",
      entity_kind: "crm_lead",
      entity_id: LEAD,
      payload: {},
      metadata: {},
      consumed_by: [],
      attempts: 0,
    } as unknown as EventRow,
    context,
    requestId: "rule:r0r0r0r0-0000-0000-0000-000000000001",
  } as unknown as ActionCtx;
  return { ctx, juncoes: joins, eventos: events, linhas: rows };
}

const action = () => getAction("add_tag")!;

describe("destination 'contact' — writes to the contact, preserving the contact's current tags", () => {
  it("adding to the tags that the CONTACT ALREADY has in the bank", async () => {
    const { ctx, juncoes: joins, eventos: events } = contextLocal({
      lead: { id: LEAD, contact_id: CONTACT, tags: ["do-card"] },


      contact: { id: CONTACT, tags: ["desatualizada"] },
      contatoNoBanco: { id: CONTACT, tags: ["antiga"] },
    });

    const result = await action().execute(ctx, { tags: ["nova"], destino: "contato" });

    expect(result.status).toBe("success");
    expect(result.detail).toMatchObject({ added: ["nova"] });


    expect(joins).toHaveLength(1);
    expect(joins[0]).toMatchObject({
      rpc: "fn_contato_adicionar_etiquetas",
      args: { p_org: ORG, p_contato: CONTACT, p_etiquetas: ["nova"] },
    });

    expect(joins.some((j) => j.args.p_lead !== undefined)).toBe(false);
    expect(events[0]).toMatchObject({
      p_event_type: "contact.tag_added",
      p_entity_kind: "contact",
      p_entity_id: CONTACT,
      p_organization_id: ORG,

      p_payload: { added_tags: ["nova"], tags: ["antiga", "nova"] },
      p_metadata: { caused_by_rule: "r0r0r0r0-0000-0000-0000-000000000001" },
    });
  });

  it("repeating the same label does not duplicate or rewrite it for nothing", async () => {
    const { ctx, eventos: events, linhas: rows } = contextLocal({
      lead: { id: LEAD, contact_id: CONTACT, tags: ["do-card"] },
      contatoNoBanco: { id: CONTACT, tags: ["antiga"] },
    });

    const result = await action().execute(ctx, { tags: ["antiga"], destino: "contato" });

    expect(result.status).toBe("success");
    expect(result.detail).toMatchObject({ added: [] });
    expect(rows[CONTACT]).toEqual(["antiga"]);
    expect(events).toHaveLength(0);
  });

  it("without resolvable contact the action is IGNORED — never silently changes destination", async () => {
    const { ctx, juncoes: joins, eventos: events } = contextLocal({

      lead: { id: LEAD, tags: ["do-card"] },
    });

    const result = await action().execute(ctx, { tags: ["nova"], destino: "contato" });

    expect(result.status).toBe("skipped");
    expect(result.detail).toMatchObject({ reason: "no_contact" });
    expect(events).toHaveLength(0);

    expect(joins).toHaveLength(0);
  });
});

describe("no destination — keeps the target card and preserves recorded tags", () => {
  it("old rule (only `tags`) continues to mark the CARD", async () => {
    const { ctx, juncoes: joins, eventos: events } = contextLocal({
      lead: { id: LEAD, contact_id: CONTACT, tags: ["contexto-antigo"] },
      leadNoBanco: { id: LEAD, tags: ["do-card"] },
      contact: { id: CONTACT, tags: ["antiga"] },
      contatoNoBanco: { id: CONTACT, tags: ["antiga"] },
    });

    const result = await action().execute(ctx, { tags: ["nova"] });

    expect(result.status).toBe("success");
    expect(joins).toHaveLength(1);
    expect(joins[0]).toMatchObject({
      rpc: "fn_lead_adicionar_etiquetas",
      args: { p_org: ORG, p_lead: LEAD, p_etiquetas: ["nova"] },
    });
    expect(events[0]).toMatchObject({
      p_event_type: "lead.tag_added",
      p_entity_kind: "crm_lead",
      p_entity_id: LEAD,
      p_payload: { added_tags: ["nova"], tags: ["do-card", "nova"] },
    });
  });

  it("Explicit `destino: \"card\"` is the same path as the default", async () => {
    const { ctx, juncoes: joins, eventos: events } = contextLocal({
      lead: { id: LEAD, contact_id: CONTACT, tags: ["contexto-antigo"] },
      leadNoBanco: { id: LEAD, tags: ["do-card"] },
      contatoNoBanco: { id: CONTACT, tags: ["antiga"] },
    });

    const result = await action().execute(ctx, { tags: ["nova"], destino: "card" });

    expect(result.status).toBe("success");
    expect(joins[0]!.rpc).toBe("fn_lead_adicionar_etiquetas");
    expect(events[0]).toMatchObject({ p_event_type: "lead.tag_added" });
  });

  it("no lead and no contact continues to be `no_target` (nothing has changed there)", async () => {
    const { ctx, juncoes: joins } = contextLocal({});

    const result = await action().execute(ctx, { tags: ["nova"] });

    expect(result.status).toBe("skipped");
    expect(result.detail).toMatchObject({ reason: "no_target" });
    expect(joins).toHaveLength(0);
  });
});

describe("the rule schema stores the destination", () => {
  it("`destino: \"contato\"` survives save parse", () => {
    const pure = actionSchema.parse({ type: "add_tag", config: { tags: ["x"], destino: "contato" } });


    expect((pure.config as Record<string, unknown>).destino).toBe("contato");
  });

  it("rule without destination remains valid and continues WITHOUT the new key", () => {
    const old = actionSchema.parse({ type: "add_tag", config: { tags: ["x"] } });
    expect((old.config as Record<string, unknown>).destino).toBeUndefined();
  });

  it("destination outside the enum is REFUSED — does not become a card silently", () => {
    expect(() =>
      actionSchema.parse({ type: "add_tag", config: { tags: ["x"], destino: "coluna" } }),
    ).toThrow();
  });
});
