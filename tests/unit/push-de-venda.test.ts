import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/notifications/vapid", () => ({
  vapidPronto: () => true,
  vapidPublica: () => "pub",
  vapidSubject: async () => "mailto:x@y",
}));
vi.mock("@/lib/notifications/web_push", () => ({
  enviarPushDaOrg: vi.fn().mockResolvedValue({ sent: 1, gone: 0 }),
  enviarPushAoUsuario: vi.fn().mockResolvedValue({ sent: 1, gone: 0 }),
  enviarPushAQuemVeAConversa: vi.fn().mockResolvedValue({ sent: 1, gone: 0 }),
  enviarPushDaEtapaAQuemVeONegocio: vi.fn().mockResolvedValue({ sent: 1, gone: 0 }),
}));

import type { EventRow } from "@/lib/event-log/dispatcher";
import { traduzir } from "@/lib/i18n/dicionario";
import { corpoDoAvisoDeEtapa, tituloDoAvisoDeEtapa } from "@/lib/leads/aviso-de-etapa";
import { formatValorDoNegocio } from "@/lib/money";
import { webPushInboundHandler } from "@/lib/notifications/push.handler";
import {
  entradasDeHoje,
  escopoDoPapel,
  ganhosDeHoje,
  inicioDoDia,
  linhaDoDia,
  modoDeVisibilidade,
  tituloComValor,
  valorDoNegocio,
} from "@/lib/notifications/push-de-venda";
import {
  enviarPushAQuemVeAConversa,
  enviarPushAoUsuario,
  enviarPushDaEtapaAQuemVeONegocio,
  enviarPushDaOrg,
} from "@/lib/notifications/web_push";
import { createAdminClient } from "@/lib/supabase/admin";

const ORG = "11111111-1111-4111-8111-111111111111";

const plan = (text: string | null) => text?.replace(/\s/g, " ") ?? null;

type Row = Record<string, unknown>;

function database(unique: Record<string, Row | null>, lists: Record<string, Row[]> = {}) {
  const filters: Array<[string, string, string, unknown]> = [];
  return {
    filtros: filters,
    from(table: string) {
      const q: Record<string, unknown> = {};
      const passes: Array<(l: Row) => boolean> = [];
      const notes = (op: string) => (col: string, val: unknown) => {
        filters.push([table, op, col, val]);
        return q;
      };
      Object.assign(q, {
        select: () => q,
        eq: (col: string, val: unknown) => {
          if (col === "owner_user_id") passes.push((l) => l.owner_user_id === val);
          return notes("eq")(col, val);
        },
        or: (expr: string) => {
          const branches = expr.split(",").map((r) => r.split("."));
          passes.push((l) => branches.some(([c, op, v]) => (op === "is" ? l[c!] == null : l[c!] === v)));
          return notes("or")(expr, undefined);
        },
        is: notes("is"),
        gte: notes("gte"),
        in: notes("in"),
        limit: () => q,
        maybeSingle: async () => ({ data: unique[table] ?? null, error: null }),
        then: (ok: (v: unknown) => unknown) =>
          ok({ data: (lists[table] ?? []).filter((l) => passes.every((f) => f(l))), error: null }),
      });
      return q;
    },
  };
}


const ALL_SEE = { visibility_mode: "all" };

const event = (event_type: string, payload: Record<string, unknown>, entity_kind = "lead"): EventRow => ({
  id: "evt",
  organization_id: ORG,
  event_type,
  entity_kind,
  entity_id: null,
  payload,
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date().toISOString(),
});

beforeEach(() => {
  vi.mocked(enviarPushDaOrg).mockClear();
  vi.mocked(enviarPushAoUsuario).mockClear();
  vi.mocked(enviarPushAQuemVeAConversa).mockClear();
  vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mockClear();
});

describe("the parts of the text", () => {
  it("value comes from business, and business without value or without currency has no value", () => {
    expect(valorDoNegocio({ value_cents: 125_000, currency: "BRL" })).toEqual({ cents: 125_000, moeda: "BRL" });
    expect(valorDoNegocio({ value_cents: "125000", currency: "MXN" })).toEqual({ cents: 125_000, moeda: "MXN" });
    expect(valorDoNegocio({ value_cents: 0, currency: "BRL" })).toBeNull();
    expect(valorDoNegocio({ value_cents: 125_000, currency: null })).toBeNull();
    expect(valorDoNegocio(null)).toBeNull();
  });

  it("the title gains value after it, in the currency of the deal — and without value it remains as it was", () => {
    expect(tituloComValor("Negócio entrou em «Pago»", { cents: 125_000, moeda: "BRL" })).toBe(
      `Negócio entrou em «Pago» · ${formatValorDoNegocio(125_000, "BRL")}`,
    );
    expect(plan(formatValorDoNegocio(125_000, "BRL"))).toBe("R$ 1.250,00");
    expect(tituloComValor("Negócio entrou em «Pago»", null)).toBe("Negócio entrou em «Pago»");
  });


  it("'today' starts at midnight in your organization's time zone, not UTC", () => {

    expect(inicioDoDia(new Date("2026-09-25T02:00:00Z"), "America/Sao_Paulo").toISOString()).toBe(
      "2026-09-24T03:00:00.000Z",
    );

    expect(() => inicioDoDia(new Date(), "Lua/Crateras")).not.toThrow();
  });
});

describe("the sum of the day", () => {
  it("step: counts unique trades with the SAME notice and adds only the currency of this", async () => {
    const db = database(
      {},
      {
        agent_inbox_items: [{ ref_id: "l1" }, { ref_id: "l2" }, { ref_id: "l2" }, { ref_id: "l3" }],
        crm_leads: [
          { value_cents: 100_000, currency: "BRL" },
          { value_cents: 50_000, currency: "BRL" },
          { value_cents: 9_900, currency: "USD" },
        ],
      },
    );
    const since = new Date("2026-09-25T03:00:00Z");
    const r = await entradasDeHoje(db as never, ORG, "Negócio entrou em «Pago»", "BRL", since);
    expect(r).toEqual({ quantidade: 3, totalCents: 150_000 });

    expect(db.filtros).toContainEqual(["agent_inbox_items", "eq", "organization_id", ORG]);
    expect(db.filtros).toContainEqual(["agent_inbox_items", "eq", "title", "Negócio entrou em «Pago»"]);
    expect(db.filtros).toContainEqual(["agent_inbox_items", "gte", "created_at", since.toISOString()]);
    expect(db.filtros).toContainEqual(["crm_leads", "eq", "organization_id", ORG]);
    expect(db.filtros).toContainEqual(["crm_leads", "in", "id", ["l1", "l2", "l3"]]);
  });

  it("earnings: the business won since midnight, from the organization", async () => {
    const db = database({}, { crm_leads: [{ value_cents: 100_000, currency: "BRL" }, { value_cents: 100_000, currency: "BRL" }] });
    const since = new Date("2026-09-25T03:00:00Z");
    expect(await ganhosDeHoje(db as never, ORG, "BRL", since, null)).toEqual({ quantidade: 2, totalCents: 200_000 });
    expect(db.filtros).toContainEqual(["crm_leads", "eq", "organization_id", ORG]);
    expect(db.filtros).toContainEqual(["crm_leads", "eq", "status", "won"]);
    expect(db.filtros).toContainEqual(["crm_leads", "gte", "closed_at", since.toISOString()]);
  });

  it("reading that fails returns null — the push exits without the summary, it never fails to exit", async () => {
    const broken = { from: () => { throw new Error("rede"); } };
    expect(await entradasDeHoje(broken as never, ORG, "t", "BRL", new Date())).toBeNull();
    expect(await ganhosDeHoje(broken as never, ORG, "BRL", new Date(), null)).toBeNull();
  });
});

describe("the ruler of who can see the business (fn_can_view_lead)", () => {
  it("the recorded mode: absent is the default, and an extraneous value restricts it to itself", () => {
    expect(modoDeVisibilidade(null)).toBe("own_and_unassigned");
    expect(modoDeVisibilidade({})).toBe("own_and_unassigned");
    expect(modoDeVisibilidade({ visibility_mode: "all" })).toBe("all");
    expect(modoDeVisibilidade({ visibility_mode: "own" })).toBe("own");
    expect(modoDeVisibilidade({ visibility_mode: "tudo" })).toBe("own");
  });

  it("management sees the organization; the attendant, just his (and the ownerless one in standard mode)", () => {
    for (const role of ["viewer", "manager", "admin"]) expect(escopoDoPapel(role, "own", "u")).toBeNull();
    expect(escopoDoPapel("agent", "all", "u")).toBeNull();
    expect(escopoDoPapel("agent", "own_and_unassigned", "u")).toEqual({ dono: "u", semDono: true });
    expect(escopoDoPapel("agent", "own", "u")).toEqual({ dono: "u", semDono: false });
    expect(escopoDoPapel(null, "own_and_unassigned", "u")).toEqual({ dono: "u", semDono: true });
  });
});

describe("the push that reaches the cell phone", () => {

  it.each([[{}], [{ visibility_mode: "own" }]])(
    "stage that notifies in a closed portfolio (%j): the manager who SEES the business receives the value and the «Today in this stage»",
    async (settings) => {
      const db = database(
        {
          agent_inbox_items: {
            id: "i3", kind: "other", ref_kind: "lead", ref_id: "l1",
            title: tituloDoAvisoDeEtapa("Pago", "en"), body: corpoDoAvisoDeEtapa("en"),
          },
          organizations: { locale: "pt-BR", settings },
          crm_leads: { pipeline_id: "p1", value_cents: 125_000, currency: "BRL", owner_user_id: "u-outro" },
        },
        {
          agent_inbox_items: [{ ref_id: "l1" }, { ref_id: "l9" }],
          crm_leads: [{ value_cents: 125_000, currency: "BRL" }, { value_cents: 25_000, currency: "BRL" }],
        },
      );
      vi.mocked(createAdminClient).mockReturnValue(db as never);
      await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i3" }, "agent_inbox_item"));

      const sent = [
        ...vi.mocked(enviarPushDaOrg).mock.calls.map((c) => c[1]),
        ...vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mock.calls.map((c) => c[2].ampla),
      ];
      expect(sent.map((p) => plan(p.title))).toContain("Deal entered «Pago» · R$ 1.250,00");

      const [, leadId, texts, role] = vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mock.calls[0]!;
      expect([leadId, role]).toEqual(["l1", "agent"]);

      expect(plan(texts.ampla.title)).toBe("Deal entered «Pago» · R$ 1.250,00");
      expect(plan(texts.ampla.body)).toBe("Today in this stage: 2 (R$ 1.500,00)");
      expect(texts.ampla.corpoSemPrevia).toBe(corpoDoAvisoDeEtapa("en"));
      expect(db.filtros).toContainEqual(["crm_leads", "eq", "organization_id", ORG]);
    },
  );

  it("the SAME warning, worthless, for those who DON'T see the deal — other people's wallets don't leak", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database(
        {
          agent_inbox_items: {
            id: "i5", kind: "other", ref_kind: "lead", ref_id: "l1",
            title: tituloDoAvisoDeEtapa("Pago", "en"), body: corpoDoAvisoDeEtapa("en"),
          },
          organizations: { locale: "pt-BR", settings: {} },
          crm_leads: { pipeline_id: "p1", value_cents: 125_000, currency: "BRL", owner_user_id: "u-dono" },
        },
        { agent_inbox_items: [{ ref_id: "l1" }] },
      ) as never,
    );
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i5" }, "agent_inbox_item"));
    const texts = vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mock.calls[0]![2];
    expect(texts.semValor).toMatchObject({
      title: "Deal entered «Pago»",
      body: corpoDoAvisoDeEtapa("en"),
      corpoSemPrevia: corpoDoAvisoDeEtapa("en"),
    });
    expect(plan(JSON.stringify(texts.semValor))).not.toContain("R$");
  });

  it("the OWNER outside of 'all' takes the value of his business, but not the sum of the day (it belongs to the organization)", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database(
        {
          agent_inbox_items: {
            id: "i6", kind: "other", ref_kind: "lead", ref_id: "l1",
            title: tituloDoAvisoDeEtapa("Pago", "en"), body: corpoDoAvisoDeEtapa("en"),
          },
          organizations: { locale: "pt-BR", settings: {} },
          crm_leads: { pipeline_id: "p1", value_cents: 125_000, currency: "BRL", owner_user_id: "u-dono" },
        },
        {
          agent_inbox_items: [{ ref_id: "l1" }, { ref_id: "l9" }],
          crm_leads: [{ value_cents: 125_000, currency: "BRL" }, { value_cents: 25_000, currency: "BRL" }],
        },
      ) as never,
    );
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i6" }, "agent_inbox_item"));
    const texts = vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mock.calls[0]![2];
    expect(plan(texts.daCarteira.title)).toBe("Deal entered «Pago» · R$ 1.250,00");
    expect(texts.daCarteira.body).toBe(corpoDoAvisoDeEtapa("en"));
    expect(plan(JSON.stringify(texts.daCarteira))).not.toContain("Hoje nesta etapa");
  });

  it("business without value completed: the title does not earn «R$ 0» and the body does not invent sum", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database({
        agent_inbox_items: {
          id: "i7", kind: "other", ref_kind: "lead", ref_id: "l1",
          title: tituloDoAvisoDeEtapa("Pago", "en"), body: corpoDoAvisoDeEtapa("en"),
        },
        organizations: { locale: "pt-BR", settings: {} },
        crm_leads: { pipeline_id: "p1", value_cents: 0, currency: "BRL", owner_user_id: "u-dono" },
      }) as never,
    );
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i7" }, "agent_inbox_item"));
    const texts = vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mock.calls[0]![2];
    expect(texts.ampla.title).toBe("Deal entered «Pago»");
    expect(texts.ampla.body).toBe(corpoDoAvisoDeEtapa("en"));
    expect(texts.daCarteira).toEqual(texts.semValor);
    expect(plan(JSON.stringify(texts))).not.toContain("R$ 0");
  });

  it("in 'all' the owner's text is that of the management: what reaches the cell phone is today's text, without change", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database(
        {
          agent_inbox_items: {
            id: "i8", kind: "other", ref_kind: "lead", ref_id: "l1",
            title: tituloDoAvisoDeEtapa("Pago", "en"), body: corpoDoAvisoDeEtapa("en"),
          },
          organizations: { locale: "pt-BR", settings: ALL_SEE },
          crm_leads: { pipeline_id: "p1", value_cents: 125_000, currency: "BRL", owner_user_id: "u-dono" },
        },
        {
          agent_inbox_items: [{ ref_id: "l1" }, { ref_id: "l9" }],
          crm_leads: [{ value_cents: 125_000, currency: "BRL" }, { value_cents: 25_000, currency: "BRL" }],
        },
      ) as never,
    );
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i8" }, "agent_inbox_item"));
    const texts = vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mock.calls[0]![2];
    expect(texts.daCarteira).toEqual(texts.ampla);
    expect(plan(texts.ampla.body)).toBe("Today in this stage: 2 (R$ 1.500,00)");
  });

  it("stage that warns of no value and no summary: the text from before, intact", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database({
        agent_inbox_items: {
          id: "i2", kind: "other", ref_kind: "lead", ref_id: "l1",
          title: tituloDoAvisoDeEtapa("Pago", "en"), body: corpoDoAvisoDeEtapa("en"),
        },
        organizations: { locale: "pt-BR" },
        crm_leads: { pipeline_id: "p1", value_cents: 0, currency: "BRL" },
      }) as never,
    );
    await webPushInboundHandler.handle(event("central.aviso_criado", { item_id: "i2" }, "agent_inbox_item"));
    expect(vi.mocked(enviarPushDaEtapaAQuemVeONegocio).mock.calls[0]![2].ampla).toMatchObject({
      title: "Deal entered «Pago»",
      body: corpoDoAvisoDeEtapa("en"),
    });
  });

  it("lead.won: the value in the title and the day next to the deal, in the organization's language", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database(
        {
          organizations: { locale: "es", timezone: "America/Sao_Paulo", settings: ALL_SEE },
          crm_leads: { title: "Pedido da Ana", owner_user_id: "u-dono", pipeline_id: "p1", value_cents: 125_000, currency: "BRL" },
        },
        {
          crm_leads: [
            { value_cents: 125_000, currency: "BRL", owner_user_id: "u-dono" },
            { value_cents: 75_000, currency: "BRL", owner_user_id: "u-outro" },
          ],
        },
      ) as never,
    );
    await webPushInboundHandler.handle(event("lead.won", { lead_id: "l1" }));
    const [org, user, payload] = vi.mocked(enviarPushAoUsuario).mock.calls[0]!;
    expect([org, user]).toEqual([ORG, "u-dono"]);
    expect(payload).toMatchObject({
      title: "Lead won · R$ 1.250,00",
      body: "Pedido da Ana · Won today: 2 (R$ 2.000,00)",
      corpoSemPrevia: "Pedido da Ana",
      href: "/app/pipelines/p1",
    });
  });

  it.each([
    ["agent", {}, "Won today: 2 (R$ 1.350,00)"],
    ["agent", { visibility_mode: "own" }, "Won today: 1 (R$ 1.250,00)"],
    ["manager", {}, "Won today: 3 (R$ 2.100,00)"],
  ])("lead.won for a %s (%j): only adds the gains he would see on the screen", async (role, settings, row) => {
    vi.mocked(createAdminClient).mockReturnValue(
      database(
        {
          organizations: { locale: "pt-BR", settings },
          user_organizations: { role: role },
          crm_leads: { title: "Pedido da Ana", owner_user_id: "u-dono", pipeline_id: "p1", value_cents: 125_000, currency: "BRL" },
        },
        {
          crm_leads: [
            { value_cents: 125_000, currency: "BRL", owner_user_id: "u-dono" },
            { value_cents: 75_000, currency: "BRL", owner_user_id: "u-outro" },
            { value_cents: 10_000, currency: "BRL", owner_user_id: null },
          ],
        },
      ) as never,
    );
    await webPushInboundHandler.handle(event("lead.won", { lead_id: "l1" }));
    const payload = vi.mocked(enviarPushAoUsuario).mock.calls[0]![2];
    expect(plan(payload.title)).toBe("Lead won · R$ 1.250,00");
    expect(plan(payload.body)).toBe(`Pedido da Ana · ${row}`);
    expect(payload.corpoSemPrevia).toBe("Pedido da Ana");
  });

  it("lead.won: MANAGEMENT receives the gain from business that is not theirs, with the sum of the entire day", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database(
        {
          organizations: { locale: "pt-BR", settings: {} },
          crm_leads: { title: "Pedido da Ana", owner_user_id: "u-dono", pipeline_id: "p1", value_cents: 125_000, currency: "BRL" },
        },
        {
          crm_leads: [
            { value_cents: 125_000, currency: "BRL", owner_user_id: "u-dono" },
            { value_cents: 75_000, currency: "BRL", owner_user_id: "u-outro" },
            { value_cents: 10_000, currency: "BRL", owner_user_id: null },
          ],
        },
      ) as never,
    );
    await webPushInboundHandler.handle(event("lead.won", { lead_id: "l1" }));
    const [org, payload, who] = vi.mocked(enviarPushDaOrg).mock.calls[0]!;
    expect(org).toBe(ORG);
    expect(payload).toMatchObject({
      title: "Lead won · R$ 1.250,00",
      body: "Pedido da Ana · Won today: 3 (R$ 2.100,00)",
      corpoSemPrevia: "Pedido da Ana",
    });

    expect(who).toEqual({ papelMinimo: "manager", excetoUsuario: "u-dono" });
  });

  it("business lead.won WITHOUT an owner: whoever manages receives it, and no one is left with a notice without a recipient", async () => {
    vi.mocked(createAdminClient).mockReturnValue(
      database(
        {
          organizations: { locale: "pt-BR", settings: {} },
          crm_leads: { title: "Pedido da Ana", owner_user_id: null, pipeline_id: "p1", value_cents: 125_000, currency: "BRL" },
        },
        { crm_leads: [{ value_cents: 125_000, currency: "BRL", owner_user_id: null }] },
      ) as never,
    );
    await webPushInboundHandler.handle(event("lead.won", { lead_id: "l1" }));
    expect(vi.mocked(enviarPushDaOrg)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(enviarPushDaOrg).mock.calls[0]![2]).toEqual({ papelMinimo: "manager", excetoUsuario: undefined });
    expect(vi.mocked(enviarPushAoUsuario)).not.toHaveBeenCalled();
  });

  it.each([
    ["lead.assigned", "Lead assigned to you"],
    ["lead.lost", "Lead lost"],
  ])("%s: the title is in the organization's language", async (type, titulo) => {
    vi.mocked(createAdminClient).mockReturnValue(
      database({
        organizations: { locale: "es" },
        crm_leads: { title: "Pedido da Ana", owner_user_id: "u-dono", pipeline_id: "p1" },
      }) as never,
    );
    await webPushInboundHandler.handle(event(type, { lead_id: "l1", to_user_id: "u-dono" }));
    expect(vi.mocked(enviarPushAoUsuario).mock.calls[0]![2]).toMatchObject({ title: titulo, body: "Pedido da Ana" });
  });

  it("mention and group message: the title appears in the organization's language", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ organizations: { locale: "es" } }) as never);
    await webPushInboundHandler.handle(
      event("user.mentioned", { to_user_id: "u-1", conversation_id: "c1", body_preview: "nota" }, "conversation_note"),
    );
    await webPushInboundHandler.handle(
      event("message.group_received", { conversation_id: "c2", body_preview: "oi", type: "text" }, "message"),
    );
    const titles = vi.mocked(enviarPushAQuemVeAConversa).mock.calls.map((c) => c[2].title);
    expect(titles).toEqual(["You were mentioned", "New message in the group"]);
  });
});
