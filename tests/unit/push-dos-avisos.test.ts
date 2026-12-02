import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/notifications/vapid", () => ({ vapidPronto: () => true, vapidPublica: () => "pub", vapidSubject: async () => "mailto:x@y" }));
vi.mock("@/lib/notifications/web_push", () => ({
  enviarPushDaOrg: vi.fn().mockResolvedValue({ sent: 1, gone: 0 }),
  enviarPushAoUsuario: vi.fn().mockResolvedValue({ sent: 1, gone: 0 }),
  enviarPushDaEtapaAQuemVeONegocio: vi.fn().mockResolvedValue({ sent: 1, gone: 0 }),
}));

import { createAdminClient } from "@/lib/supabase/admin";
import { enviarPushDaEtapaAQuemVeONegocio, enviarPushDaOrg } from "@/lib/notifications/web_push";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import { dispatchEvent, registerHandler, type EventRow } from "@/lib/event-log/dispatcher";
import { corpoDoAvisoDeEtapa, tituloDoAvisoDeEtapa } from "@/lib/leads/aviso-de-etapa";
import { PAPEL_MINIMO_DA_CENTRAL } from "@/lib/ai/inbox-destino";

const ORG = "11111111-1111-4111-8111-111111111111";

const filters: Array<[string, string, unknown]> = [];

function database(
  rows: Record<string, Record<string, unknown> | null>,
  errors: Record<string, { message: string; code: string }> = {},
  lists: Record<string, Array<Record<string, unknown>>> = {},
) {
  return {
    from(table: string) {
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          filters.push([table, column, value]);
          return q;
        },
        maybeSingle: async () => ({ data: rows[table] ?? null, error: errors[table] ?? null }),

        then: (resolve: (r: { data: unknown; error: unknown }) => unknown) =>
          resolve({ data: lists[table] ?? [], error: errors[table] ?? null }),
      };
      return q;
    },
  };
}

const event = (event_type: string, payload: Record<string, unknown>): EventRow => ({
  id: "evt", organization_id: ORG, event_type, entity_kind: "agent_inbox_item", entity_id: null,
  payload, metadata: {}, consumed_by: [], attempts: 0, created_at: new Date().toISOString(),
});

beforeEach(() => {
  vi.mocked(enviarPushDaOrg).mockClear();
  vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mockClear();
  filters.length = 0;
});

describe("Central notice → cell phone", () => {
  it("listen to the warning announcement (migration 0442)", () => {
    expect(webPushInboundHandler.events).toContain("central.aviso_criado");
  });


  it("passage to person: in Spanish, opening the conversation", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: { id: "i2", kind: "handoff", ref_kind: "conversation", ref_id: "c1", title: "Human handoff requested — take over the conversation", body: null },
      organizations: { locale: "es" },
    }) as never);
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i2" }));
    expect(vi.mocked(enviarPushDaOrg).mock.calls[0]![1]).toEqual({
      title: "La IA pasó una conversación al equipo",
      body: "Abre la conversación para responder al cliente.",

      corpoSemPrevia: "Abre la conversación para responder al cliente.",
      tag: "aviso:i2",
      href: "/app/inbox/c1",
      tipo: "handoff",
    });
  });

  it("old clone pass (ref in contact) opens the contact", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: { id: "i3", kind: "handoff", ref_kind: "contact", ref_id: "k1", title: "Handoff", body: null },
      organizations: { locale: "pt-BR" },
    }) as never);
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i3" }));
    expect(vi.mocked(enviarPushDaOrg).mock.calls[0]![1]).toMatchObject({
      title: "The AI handed a conversation to the team",
      href: "/app/contacts/k1",
    });
  });

  it("IA without balance: the Central title and the remedy, leading to credentials", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: {
        id: "i4", kind: "other", ref_kind: "ai_provider_credential", ref_id: "cred-1",
        title: "La IA se quedó sin saldo en el proveedor", body: "…",
      },
      organizations: { locale: "es" },
    }) as never);
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i4" }));
    expect(vi.mocked(enviarPushDaOrg).mock.calls[0]![1]).toEqual({
      title: "La IA se quedó sin saldo en el proveedor",
      body: "Recarga el saldo en la cuenta del proveedor: las respuestas salen solas cuando vuelva.",

      corpoSemPrevia: "Recarga el saldo en la cuenta del proveedor: las respuestas salen solas cuando vuelva.",
      tag: "aviso:i4",
      href: "/app/ai/credentials",
    });
  });

  it("proposal drafted by AI: go to your cell phone OPENING THE PROPOSAL, with the title of the notice and the phrase from the CARD", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: {
        id: "i7", kind: "proposta_pronta_para_revisao", ref_kind: "proposal", ref_id: "prop-1",
        title: "Proposal «Site» for Maria Souza is ready for review",
        body: "A IA rascunhou esta proposta. Confirme o modelo e confira os preços antes de enviar.",
      },
      organizations: { locale: "pt-BR" },
    }) as never);
    const r = await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i7" }));
    expect(r.status).toBe("ok");


    expect(vi.mocked(enviarPushDaOrg).mock.calls[0]![1]).toEqual({


      title: "Proposal «Site» for Maria Souza is ready for review",
      body: "The AI prepared a proposal. Check it before sending.",

      corpoSemPrevia: "The AI prepared a proposal. Check it before sending.",
      tag: "aviso:i7",
      href: "/app/proposals/prop-1",
    });
  });

  it("draft proposal: in the language of the ORGANIZATION, and without trace of the handoff text", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: {
        id: "i8", kind: "proposta_pronta_para_revisao", ref_kind: "proposal", ref_id: "prop-2",
        title: "La propuesta «Sitio» de María Souza está lista para revisión",
        body: "…",
      },
      organizations: { locale: "es" },
    }) as never);
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i8" }));
    const payload = vi.mocked(enviarPushDaOrg).mock.calls[0]![1];
    expect(payload.body).toBe("The AI prepared a proposal. Check it before sending.");

    expect(JSON.stringify(payload)).not.toMatch(/conversación|equipo|responder al cliente/i);
  });

  it("warning that it doesn't ask people, it just stays on the screen", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: { id: "i5", kind: "channel_template_review", ref_kind: null, ref_id: null, title: "Approved template", body: null },
      organizations: { locale: "es" },
    }) as never);
    const r = await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i5" }));
    expect(r.status).toBe("skipped");
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("the declined step mirror (also `other` + business) does NOT become a step push", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: {
        id: "i6", kind: "other", ref_kind: "lead", ref_id: "l1",
        title: "The assistant tried to move a deal — the pipeline requires fields first", body: "…",
      },
      organizations: { locale: "pt-BR" },
    }) as never);
    const r = await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i6" }));
    expect(r.status).toBe("skipped");
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it("the push follows the role of the recipient: the company's notice goes to those who see the Center", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: { id: "i9", kind: "handoff", ref_kind: "conversation", ref_id: "c1", title: "Handoff", body: null, para_user_id: null },
      organizations: { locale: "pt-BR" },
    }) as never);
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i9" }));
    expect(PAPEL_MINIMO_DA_CENTRAL).toBe("agent");
    expect(vi.mocked(enviarPushDaOrg).mock.calls[0]![2]).toEqual({ papelMinimo: PAPEL_MINIMO_DA_CENTRAL });
  });

  describe("ticket with responsible goes only to him", () => {
    const NOTICE = { id: "i20", kind: "handoff", ref_kind: "conversation", ref_id: "c1", title: "Handoff", body: null, para_user_id: null };
    const DO_TIME = { papelMinimo: PAPEL_MINIMO_DA_CENTRAL };
    const conversation = (fields: Record<string, unknown>) => ({ assigned_to_user_id: null, contact_id: "k1", is_group: false, ...fields });
    const deliver = (conv: Record<string, unknown> | null, deals: Array<Record<string, unknown>> = []) => {
      vi.mocked(createAdminClient).mockReturnValue(database(
        { agent_inbox_items: NOTICE, organizations: { locale: "pt-BR" }, conversations: conv },
        {},
        { crm_leads: deals },
      ) as never);
      return webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i20" }));
    };
    const destinations = () => vi.mocked(enviarPushDaOrg).mock.calls.map((c) => c[2]);

    it("assigned conversation: only the attendant, and the business owner does not enter", async () => {
      await deliver(conversation({ assigned_to_user_id: "u-atende" }), [{ owner_user_id: "u-dono" }]);
      expect(destinations()).toEqual([{ papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuarios: ["u-atende"] }]);
      expect(filters).toContainEqual(["conversations", "organization_id", ORG]);
    });

    it("conversation in line with an open owner's business: only the owner", async () => {
      await deliver(conversation({}), [{ owner_user_id: "u-dono" }, { owner_user_id: null }]);
      expect(destinations()).toEqual([{ papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuarios: ["u-dono"] }]);
      expect(filters).toEqual(expect.arrayContaining([
        ["crm_leads", "organization_id", ORG],
        ["crm_leads", "contact_id", "k1"],
        ["crm_leads", "status", "open"],
      ]));
    });

    it("two businesses opened with different owners: both, without repeating", async () => {
      await deliver(conversation({}), [{ owner_user_id: "u-a" }, { owner_user_id: "u-b" }, { owner_user_id: "u-a" }]);
      expect(destinations()).toEqual([{ papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuarios: ["u-a", "u-b"] }]);
    });

    it("without a person responsible, the warning continues to go to the team", async () => {
      await deliver(conversation({}), [{ owner_user_id: null }]);
      expect(destinations()).toEqual([DO_TIME]);
    });

    it("group belongs to the team, even with an attendant", async () => {
      await deliver(conversation({ is_group: true, assigned_to_user_id: "u-atende" }));
      expect(destinations()).toEqual([DO_TIME]);
    });

    it("responsible person without registered cell phone: the notice returns to the team, once", async () => {
      vi.mocked(enviarPushDaOrg).mockResolvedValueOnce({ sent: 0, gone: 0 });
      const r = await deliver(conversation({ assigned_to_user_id: "u-atende" }));
      expect(destinations()).toEqual([{ papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuarios: ["u-atende"] }, DO_TIME]);
      expect(r.detail).toBe("sent:1");
    });

    it("person responsible received: the team is not notified", async () => {
      await deliver(conversation({ assigned_to_user_id: "u-atende" }));
      expect(destinations()).toHaveLength(1);
    });

    it("failure to read conversation does not send to anyone: drain retry decides", async () => {
      vi.mocked(createAdminClient).mockReturnValue(database(
        { agent_inbox_items: NOTICE, organizations: { locale: "pt-BR" } },
        { conversations: { message: "fora do ar", code: "XX000" } },
      ) as never);
      await expect(webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i20" }))).rejects.toThrow("fora do ar");
      expect(destinations()).toEqual([]);
    });

    it("proposal notice linked to the conversation does not change: only the passage restricts", async () => {
      vi.mocked(createAdminClient).mockReturnValue(database({
        agent_inbox_items: { ...NOTICE, kind: "proposta_pronta_para_revisao" },
        organizations: { locale: "pt-BR" },
        conversations: conversation({ assigned_to_user_id: "u-atende" }),
      }) as never);
      await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i20" }));
      expect(destinations()).toEqual([DO_TIME]);
      expect(filters.some(([table]) => table === "conversations")).toBe(false);
    });
  });

  it("notice with recipient goes only to him, with the same minimum paper as the Central", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: { id: "i10", kind: "handoff", ref_kind: "conversation", ref_id: "c1", title: "Handoff", body: null, para_user_id: "u-dono" },
      organizations: { locale: "pt-BR" },
    }) as never);
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i10" }));
    expect(vi.mocked(enviarPushDaOrg).mock.calls[0]![2]).toEqual({
      papelMinimo: PAPEL_MINIMO_DA_CENTRAL,
      soUsuario: "u-dono",
    });
  });

  it("stage notice with recipient goes only to him and WITHOUT value: it did not pass the ruler of those who see the business", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: {
        id: "i11", kind: "other", ref_kind: "lead", ref_id: "l1",
        title: tituloDoAvisoDeEtapa("Pago", "en"), body: corpoDoAvisoDeEtapa("en"), para_user_id: "u-dono",
      },
      organizations: { locale: "pt-BR" },
      crm_leads: { pipeline_id: "p1", value_cents: 125000, currency: "BRL" },
    }) as never);
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i11" }));
    expect(enviarPushDaEtapaAQuemVeONegocio).not.toHaveBeenCalled();
    const [, payload, to] = vi.mocked(enviarPushDaOrg).mock.calls[0]!;
    expect(to).toEqual({ papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuario: "u-dono" });
    expect(payload.title).toBe(tituloDoAvisoDeEtapa("Pago", "en"));
    expect(JSON.stringify(payload)).not.toContain("R$");
  });

  it("warning that disappeared before the drain does not send anything", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ agent_inbox_items: null }) as never);
    const r = await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "ausente" }));
    expect(r.status).toBe("skipped");
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
  });

  it.each([
    { code: "57014", message: "canceling statement due to statement timeout" },
    { code: "PGRST002", message: "Could not query the database for the schema cache" },
  ])("$code fails to read the warning does not become definitive disposal", async (error) => {
    vi.mocked(createAdminClient).mockReturnValue(database({}, { agent_inbox_items: error }) as never);
    registerHandler(webPushInboundHandler);
    const result = await dispatchEvent(event("central.aviso_criado", { item_id: "i1" }), {
      orgParada: false, soHandlers: [webPushInboundHandler.key],
    });



    expect(result).toEqual([{
      consumer_key: webPushInboundHandler.key, status: "error",
      detail: expect.stringContaining(error.message),
    }]);
    expect(enviarPushDaOrg).not.toHaveBeenCalled();
    expect(filters).toContainEqual(["agent_inbox_items", "organization_id", ORG]);
    expect(filters).toContainEqual(["agent_inbox_items", "id", "i1"]);
  });

  it("the reading recovered on the next attempt delivers the warning once", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({}, {
      agent_inbox_items: { code: "57014", message: "statement timeout" },
    }) as never);
    const row = event("central.aviso_criado", { item_id: "i1" });
    await expect(webPushInboundHandler.handle(row)).rejects.toThrow("statement timeout");
    expect(enviarPushDaOrg).not.toHaveBeenCalled();

    vi.mocked(createAdminClient).mockReturnValue(database({
      agent_inbox_items: {
        id: "i1", kind: "handoff", ref_kind: "conversation", ref_id: "c1",
        title: "Handoff", body: null, para_user_id: "u-dono",
      },
      organizations: { locale: "pt-BR" },
    }) as never);
    await expect(webPushInboundHandler.handle({ ...row, attempts: 1 })).resolves.toMatchObject({
      status: "ok", detail: "sent:1",
    });
    expect(enviarPushDaOrg).toHaveBeenCalledTimes(1);
    expect(enviarPushDaOrg).toHaveBeenCalledWith(ORG, expect.objectContaining({
      tag: "aviso:i1", href: "/app/inbox/c1",
    }), { papelMinimo: PAPEL_MINIMO_DA_CENTRAL, soUsuario: "u-dono" });
  });
});
