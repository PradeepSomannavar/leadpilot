import { describe, expect, it } from "vitest";

import {
  ORDER_TICKET_LINK_TARGET,
  wonDealOrderTicket,
  RACE_CANCELLATION_REASON,
  WON_DEAL_ORDER_TICKET_LINK,
} from "./deal-won-service-order";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";
const CONTACT = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";
const ORDER = "66666666-6666-4666-8666-666666666666";


const DESCRIPTION = "Pedido · Vendas";

type RecordRow = Record<string, unknown>;


function reply(data: unknown, error: { message: string } | null = null) {
  return {
    then(ok: (v: unknown) => unknown, errorLocal?: (e: unknown) => unknown) {
      return Promise.resolve({ data, error }).then(ok, errorLocal);
    },
  };
}

function databaseFake(options: {
  vinculos?: RecordRow[];

  itens?: RecordRow[];

  comandaExistente?: RecordRow | null;

  falhaVinculo?: { message: string; code: string } | null;
  vinculoSoAposConflito?: RecordRow[];

  falhaCancelamento?: { message: string } | null;
  falhaRpc?: boolean;
  numero?: number;

  regras?: RecordRow[];
} = {}) {
  const writes: { tabela: string; dados: RecordRow }[] = [];
  const rpcs: { fn: string; args: RecordRow }[] = [];
  const selections: { tabela: string; filtros: RecordRow }[] = [];
  const updates: { tabela: string; dados: RecordRow; filtros: RecordRow }[] = [];

  const chain = (table: string) => {
    const state: { filtros: RecordRow; inserido: RecordRow | null; atualizado: boolean } = {
      filtros: {},
      inserido: null,
      atualizado: false,
    };
    const resolveLocal = () => {
      if (state.atualizado) return reply(null, options.falhaCancelamento ?? null);
      if (state.inserido) {
        if (table === "crm_lead_links" && options.falhaVinculo) {
          return reply(null, options.falhaVinculo);
        }
        if (table === "sales") {
          return reply({ id: ORDER, number: options.numero ?? 7, status: "open" });
        }
        return reply({ id: `${table}-novo` });
      }
      if (table === "crm_lead_links") {
        if (options.vinculoSoAposConflito) {

          const alreadyRead = selections.filter((s) => s.tabela === "crm_lead_links").length > 1;
          return reply(alreadyRead ? (options.vinculoSoAposConflito[0] ?? null) : null);
        }
        return reply(options.vinculos?.[0] ?? null);
      }

      if (table === "sale_items") return reply(options.itens?.[0] ?? null);
      if (table === "sales") {
        return reply(options.comandaExistente ?? { id: ORDER, number: options.numero ?? 7 });
      }
      if (table === "organizations") return reply({ currency: "BRL" });
      if (table === "commission_rules") return reply(options.regras ?? []);
      throw new Error(`consulta inesperada no teste: ${table}`);
    };
    const c: Record<string, unknown> = {};
    Object.assign(c, {
      select: () => {

        selections.push({ tabela: table, filtros: state.filtros });
        return c;
      },
      eq: (column: string, value: unknown) => {
        state.filtros[column] = value;
        return c;
      },
      limit: () => c,
      update: (dataLocal: RecordRow) => {
        state.atualizado = true;
        updates.push({ tabela: table, dados: dataLocal, filtros: state.filtros });
        return c;
      },
      insert: (dataLocal2: RecordRow) => {
        state.inserido = dataLocal2;
        writes.push({ tabela: table, dados: dataLocal2 });
        return c;
      },
      maybeSingle: async () => resolveLocal(),
      single: async () => resolveLocal(),
      then: (ok: (v: unknown) => unknown, errorLocal2?: (e: unknown) => unknown) =>
        Promise.resolve(resolveLocal()).then(ok, errorLocal2),
    });
    return c;
  };

  const supabase = {
    from: (tableLocal: string) => chain(tableLocal),
    rpc: (fn: string, args: RecordRow) => {
      rpcs.push({ fn, args });
      if (options.falhaRpc) return reply(null, { message: "sequência indisponível" });
      return reply((options.numero ?? 7) as number);
    },
  };

  return { supabase: supabase as never, escritas: writes, rpcs, selecoes: selections, atualizacoes: updates };
}

const input = (overwrite: Partial<Parameters<typeof wonDealOrderTicket>[1]> = {}) => ({
  organizationId: ORG,
  leadId: LEAD,
  contactId: CONTACT,
  valorCents: 150_000,
  descricao: DESCRIPTION,
  userId: USER,
  ...overwrite,
});

describe("comandaDoGanho", () => {
  it("won items use attendant commission percentage or zero", async () => {
    const withValue = databaseFake({
      regras: [{ attendant_user_id: USER, event_type_id: null, percent: 12.5 }],
    });
    await wonDealOrderTicket(withValue.supabase, input());
    expect(withValue.escritas.find((e) => e.tabela === "sale_items")?.dados).toMatchObject({
      commission_percent: 12.5,
    });

    const without = databaseFake();
    await wonDealOrderTicket(without.supabase, input());
    expect(without.escritas.find((e) => e.tabela === "sale_items")?.dados).toMatchObject({
      commission_percent: 0,
    });
  });

  it("valued deals open linked orders using deal amount and contact", async () => {
    const fake = databaseFake();

    const outcome = await wonDealOrderTicket(fake.supabase, input());

    expect(outcome).toEqual({
      estado: "criado",
      comandaId: ORDER,
      numero: 7,
      valorCents: 150_000,
    });

    const order = fake.escritas.find((e) => e.tabela === "sales");
    expect(order?.dados).toMatchObject({
      organization_id: ORG,
      contact_id: CONTACT,
      number: 7,
      currency: "BRL",
      attendant_user_id: USER,
      created_by_user_id: USER,
    });



    const item = fake.escritas.find((e) => e.tabela === "sale_items");
    expect(item?.dados).toMatchObject({
      organization_id: ORG,
      sale_id: ORDER,
      description: DESCRIPTION,
      quantity: 1,
      unit_price_cents: 150_000,
      total_cents: 150_000,
      attendant_user_id: USER,
    });

    const link = fake.escritas.find((e) => e.tabela === "crm_lead_links");
    expect(link?.dados).toMatchObject({
      organization_id: ORG,
      lead_id: LEAD,
      target_kind: ORDER_TICKET_LINK_TARGET,
      target_id: ORDER,
      link_kind: WON_DEAL_ORDER_TICKET_LINK,
      created_by_user_id: USER,
      metadata: { origem: "ganho_no_kanban", value_cents: 150_000, number: 7 },
    });


    expect((link?.dados as { metadata: RecordRow }).metadata).not.toHaveProperty("titulo");
  });

  it("repeated closing returns existing linked order without writes", async () => {
    const fakeLocal = databaseFake({
      vinculos: [{ id: "link", target_id: ORDER }],

      itens: [{ id: "item-que-ja-existe" }],
    });

    const outcomeLocal = await wonDealOrderTicket(fakeLocal.supabase, input());

    expect(outcomeLocal).toEqual({ estado: "ja_existia", comandaId: ORDER });
    expect(fakeLocal.escritas).toHaveLength(0);
    expect(fakeLocal.rpcs).toHaveLength(0);

    // A trava lê o marcador certo: sem `target_kind`/`link_kind` na consulta, a
    // idempotência dependia de qualquer vínculo qualquer do lead.
    const read = fakeLocal.selecoes.find((s) => s.tabela === "crm_lead_links");
    expect(read?.filtros).toMatchObject({
      lead_id: LEAD,
      target_kind: ORDER_TICKET_LINK_TARGET,
      link_kind: WON_DEAL_ORDER_TICKET_LINK,
    });
  });

  it("valueless deals create no receivable", async () => {
    for (const valueCents of [null, undefined, 0, -100]) {
      const fakeLocal2 = databaseFake();
      const outcomeLocal2 = await wonDealOrderTicket(fakeLocal2.supabase, input({ valorCents: valueCents as number }));
      expect(outcomeLocal2).toEqual({ estado: "ignorado", motivo: "sem_valor_valido" });
      expect(fakeLocal2.escritas).toHaveLength(0);
    }
  });

  it("numbering failure returns falhou without crashing move routes", async () => {
    const fakeLocal3 = databaseFake({ falhaRpc: true });

    const outcomeLocal3 = await wonDealOrderTicket(fakeLocal3.supabase, input());

    expect(outcomeLocal3).toEqual({ estado: "falhou", erro: expect.stringContaining("sequência indisponível") });
    expect(fakeLocal3.escritas).toHaveLength(0);
  });

  // ─── #2475, item 3 ─────────────────────────────────────────────────────────
  it("linked EMPTY orders receive their missing item on retry", async () => {
    const fakeLocal4 = databaseFake({
      vinculos: [{ id: "link", target_id: ORDER }],
      itens: [],
      comandaExistente: { id: ORDER, number: 12, status: "open" },
    });

    const outcomeLocal4 = await wonDealOrderTicket(fakeLocal4.supabase, input());

    expect(outcomeLocal4).toEqual({
      estado: "criado",
      comandaId: ORDER,
      numero: 12,
      valorCents: 150_000,
    });
    const item = fakeLocal4.escritas.find((e) => e.tabela === "sale_items");
    expect(item?.dados).toMatchObject({
      sale_id: ORDER,
      description: DESCRIPTION,
      unit_price_cents: 150_000,
      total_cents: 150_000,
    });


    expect(fakeLocal4.escritas.find((e) => e.tabela === "sales")).toBeUndefined();
    expect(fakeLocal4.rpcs).toHaveLength(0);
  });

  it("retries never add items to operator-FINALIZED empty orders", async () => {
    const fakeLocal5 = databaseFake({
      vinculos: [{ id: "link", target_id: ORDER }],
      itens: [],
      comandaExistente: { id: ORDER, number: 12, status: "finalized" },
    });

    const outcomeLocal5 = await wonDealOrderTicket(fakeLocal5.supabase, input());

    expect(outcomeLocal5).toEqual({ estado: "ja_existia", comandaId: ORDER });
    expect(fakeLocal5.escritas).toHaveLength(0);
    expect(fakeLocal5.rpcs).toHaveLength(0);
  });

  it("orders already containing items remain unchanged on retry", async () => {
    const fakeLocal6 = databaseFake({
      vinculos: [{ id: "link", target_id: ORDER }],
      itens: [{ id: "item-01" }],
    });

    const outcomeLocal6 = await wonDealOrderTicket(fakeLocal6.supabase, input());

    expect(outcomeLocal6).toEqual({ estado: "ja_existia", comandaId: ORDER });
    expect(fakeLocal6.escritas).toHaveLength(0);
    expect(fakeLocal6.rpcs).toHaveLength(0);

    expect(fakeLocal6.selecoes.find((s) => s.tabela === "sales")).toBeUndefined();
  });

  // ─── #2475, item 2 ─────────────────────────────────────────────────────────
  it("lost unique-index races (23505) return winner's order without retry loops", async () => {
    const fakeLocal7 = databaseFake({
      falhaVinculo: { message: "duplicate key value violates unique constraint", code: "23505" },


      vinculoSoAposConflito: [{ id: "link-da-outra", target_id: "77777777-7777-4777-8777-777777777777" }],
    });

    const outcomeLocal7 = await wonDealOrderTicket(fakeLocal7.supabase, input());

    expect(outcomeLocal7).toEqual({
      estado: "ja_existia",
      comandaId: "77777777-7777-4777-8777-777777777777",
    });

    expect(fakeLocal7.escritas.find((e) => e.tabela === "sale_items")).toBeUndefined();
  });

  it("losing race CANCELS its empty order instead of leaving an orphan", async () => {
    const fakeLocal8 = databaseFake({
      falhaVinculo: { message: "duplicate key value violates unique constraint", code: "23505" },
      vinculoSoAposConflito: [{ id: "link-da-outra", target_id: "77777777-7777-4777-8777-777777777777" }],
    });

    await wonDealOrderTicket(fakeLocal8.supabase, input());


    expect(fakeLocal8.atualizacoes).toEqual([
      {
        tabela: "sales",
        dados: {
          status: "cancelled",
          cancelled_at: expect.any(String),
          cancel_reason: RACE_CANCELLATION_REASON,
        },
        filtros: { organization_id: ORG, id: ORDER, status: "open" },
      },
    ]);
  });

  it("failed orphan cancellation returns falhou with reason", async () => {
    const fakeLocal9 = databaseFake({
      falhaVinculo: { message: "duplicate key value violates unique constraint", code: "23505" },
      vinculoSoAposConflito: [{ id: "link-da-outra", target_id: "77777777-7777-4777-8777-777777777777" }],
      falhaCancelamento: { message: "conexão caiu" },
    });

    const outcomeLocal8 = await wonDealOrderTicket(fakeLocal9.supabase, input());

    expect(outcomeLocal8).toEqual({ estado: "falhou", erro: expect.stringContaining("conexão caiu") });
    expect(fakeLocal9.escritas.find((e) => e.tabela === "sale_items")).toBeUndefined();
  });

  it("link reservation precedes monetary item creation", async () => {
    const fakeLocal10 = databaseFake();

    await wonDealOrderTicket(fakeLocal10.supabase, input());

    const orderLocal = fakeLocal10.escritas.map((e) => e.tabela);
    expect(orderLocal).toEqual(["sales", "crm_lead_links", "sale_items"]);
  });
});
