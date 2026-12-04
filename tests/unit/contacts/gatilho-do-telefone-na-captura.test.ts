import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn(async (entry: unknown) => undefined);
vi.mock("@/lib/audit", () => ({
  audit: auditSpy,
  isServiceRoleConfigured: () => false,
  hashEmail: (e: string) => e,
}));


let order: string[];

let emitidos: Array<Record<string, unknown>>;

const adminFalse = {
  rpc: (fn: string, args: Record<string, unknown>) => {
    expect(fn).toBe("emit_event");
    order.push("emit:" + String(args.p_event_type));
    emitidos.push(args);
    return { then: (r: (v: unknown) => unknown) => r({ error: null }) };
  },
};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => adminFalse,
}));

const ORG = "9a0b7e00-0000-4000-8000-000000000001";
const CONTACT = "b1a0b7e0-0000-4000-8000-000000000002";
const USER = "b1a0b7e0-0000-4000-8000-0000000000a1";

const LEAD = "c2b0b7e0-0000-4000-8000-000000000003";
const PIPELINE = "d3b0b7e0-0000-4000-8000-000000000004";


const PHONE = "+5511911112222";

type Row = Record<string, unknown>;


const phoneEmitidos = () =>
  emitidos.filter((e) => e.p_event_type === "contact.phone_added");

beforeEach(() => {
  auditSpy.mockClear();
  order = [];
  emitidos = [];
});

function dbOfCapture(
  contact: Row,
  option: {
    linhasAtualizadas?: number;
    erroNoUpdate?: { code?: string; message: string };
    settings?: unknown;
  } = {},
) {
  const updates: Array<{ patch: Row; filtros: Record<string, unknown> }> = [];
  const inseridas: Row[] = [];

  const db = {
    from(table: string) {
      if (table === "contacts") {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              maybeSingle: async () => ({ data: contact, error: null }),
            };
            return chain;
          },
          update: (patch: Row) => {
            const filters: Record<string, unknown> = {};
            const chain = {
              eq: (column: string, value: unknown) => {
                filters[column] = value;
                return chain;
              },
              is: (column: string, value: unknown) => {
                filters[`${column} IS`] = value;
                return chain;
              },
              select: async () => {
                order.push("update:contacts");
                updates.push({ patch, filtros: filters });
                if (option.erroNoUpdate) return { data: null, error: option.erroNoUpdate };
                const locked = filters["phone_number IS"] === null;
                const rows = locked ? (option.linhasAtualizadas ?? 1) : 0;
                return { data: rows > 0 ? [{ id: contact.id }] : [], error: null };
              },
            };
            return chain;
          },
        };
      }
      if (table === "organizations") {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              maybeSingle: async () => ({ data: { settings: option.settings ?? null }, error: null }),
            };
            return chain;
          },
        };
      }
      if (table === "crm_leads") {
        return {
          select: () => {
            const chain = {


              eq: () => ({
                eq: async () => ({
                  data: [
                    {
                      id: LEAD,
                      organization_id: ORG,
                      pipeline_id: PIPELINE,
                      status: "open",
                      last_activity_at: null,
                      created_at: "2026-10-01T00:00:00.000Z",
                    },
                  ],
                  error: null,
                }),
              }),
            };
            return chain;
          },
        };
      }
      if (table === "crm_pipelines") {
        return {
          select: () => {
            const chain = {
              eq: () => chain,
              limit: () => chain,
              maybeSingle: async () => ({ data: { id: PIPELINE }, error: null }),
            };
            return chain;
          },
        };
      }
      if (table === "crm_lead_activities") {
        return { insert: async () => ({ error: null }) };
      }
      return {
        insert: (row: Row) => {
          inseridas.push(row);
          return {
            select: () => ({ single: async () => ({ data: { id: "proposta-1" }, error: null }) }),
          };
        },
      };
    },
  };
  return { db: db as never, atualizacoes: updates, inseridas };
}

const RECORD_EMPTY: Row = {
  id: CONTACT,
  is_anonymized: false,
  email: null,
  name: null,
  phone_number: null,
  birthdate: null,
  consent: {},
};


const OPTION_ENABLED = { crm: { telefone_de_ficha_vazia: true } };

async function capturar(
  value = "(11) 91111-2222",
  option: Parameters<typeof dbOfCapture>[1] = { settings: OPTION_ENABLED },
  contact: Row = RECORD_EMPTY,
) {
  const { proporDadoDoContato: proporDadoOfContact } = await import("@/lib/contacts/proposta-de-dado");
  const falseValue = dbOfCapture({ ...contact }, option);
  const r = await proporDadoOfContact(falseValue.db, {
    organizationId: ORG,
    contactId: CONTACT,
    campo: "phone_number",
    valor: value,
    trecho: `meu número é ${value}`,
  });
  return { r, ...falseValue };
}

describe("auto capture — the missing trigger (#3283)", () => {
  it("the instrument is alive — without it, every case below goes by measuring nothing", async () => {
    await capturar();
    expect(phoneEmitidos().length, "nenhum emit foi observado").toBeGreaterThan(0);
  });

  it("⭐ the unnumbered token that the capture records → issues ONCE, with the number in the payload", async () => {
    const { r } = await capturar();


    expect(r).toEqual({ criada: false, motivo: "aplicado_automaticamente", telefone: PHONE });

    const events = phoneEmitidos();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: CONTACT,
      p_payload: { phone_number: PHONE },
      p_organization_id: ORG,
    });


    expect(Object.keys(events[0]!.p_payload as Row)).toEqual(["phone_number"]);


    expect(events[0]!.p_metadata).toMatchObject({
      actor_kind: "system",
      source: "telefone-de-ficha-vazia",
    });
  });

  it("⭐ the event comes out AFTER the UPDATE that records the number", async () => {
    await capturar();

    expect(order).toContain("update:contacts");
    expect(order).toContain("emit:contact.phone_added");
    expect(
      order.indexOf("update:contacts"),
      "o emit veio ANTES da gravação — a regra leria a ficha ainda sem o número, e `checarGuardasDeContato` a mataria com `no_phone`",
    ).toBeLessThan(order.indexOf("emit:contact.phone_added"));
  });

  it("the event does NOT take `caused_by_rule`: the rule it wakes up to has to run", async () => {
    await capturar();

    const event = phoneEmitidos()[0]!;
    const metadata = event.p_metadata as Row;
    expect(metadata.caused_by_rule).toBeUndefined();
    expect(String(metadata.request_id ?? "").startsWith("rule:")).toBe(false);
  });

  it("the lost race (0 lines) DOES NOT issue — and the information becomes a proposal", async () => {
    const { r, inseridas, atualizacoes: updates } = await capturar("(11) 91111-2222", {
      settings: OPTION_ENABLED,
      linhasAtualizadas: 0,
    });

    expect(updates).toHaveLength(1);
    expect(phoneEmitidos(), "anunciar uma gravação que o banco recusou").toHaveLength(0);
    expect(r.criada, JSON.stringify(r)).toBe(true);
    expect(inseridas).toHaveLength(1);
  });

  it("the bank error in UPDATE DOES NOT issue", async () => {
    const { r } = await capturar("(11) 91111-2222", {
      settings: OPTION_ENABLED,
      erroNoUpdate: { code: "23505", message: "duplicate key value violates unique constraint" },
    });

    expect(phoneEmitidos(), "o número é de OUTRO contato — nada foi gravado aqui").toHaveLength(0);
    expect(r.criada, JSON.stringify(r)).toBe(true);
  });

  it("with the option OFF neither recording nor broadcasting", async () => {
    const { atualizacoes: updates } = await capturar("(11) 91111-2222", { settings: {} });

    expect(updates, "desligada, o cadastro não pode ser tocado").toHaveLength(0);
    expect(phoneEmitidos()).toHaveLength(0);
  });

  it("anyone who ALREADY had a number did not go through capture — and nothing is issued", async () => {
    await capturar("(11) 91111-2222", { settings: OPTION_ENABLED }, {
      ...RECORD_EMPTY,
      phone_number: "+5511933334444",
    });

    expect(phoneEmitidos()).toHaveLength(0);
  });
});


let stateCurrent: Row;

function customerOfPatch(): unknown {
  return {
    from: () => ({
      select: () => {
        const chain = {
          eq: () => chain,
          maybeSingle: async () => ({ data: stateCurrent, error: null }),


          limit: async () => ({ data: [], error: null }),
        };
        return chain;
      },
      update: (patch: Row) => {
        const chain = {
          eq: () => chain,
          select: () => chain,
          maybeSingle: async () => {
            order.push("update:contacts");
            return { data: { ...stateCurrent, ...patch }, error: null };
          },
        };
        return chain;
      },
    }),
    rpc: (fnLocal: string, args: Record<string, unknown>) => {
      order.push("emit:" + String(args.p_event_type));
      emitidos.push(args);
      return { then: (r: (v: unknown) => unknown) => r({ error: null }) };
    },
  };
}

async function patch(input: Row): Promise<Row> {
  const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
  return (await patchContactHandler(
    customerOfPatch() as never,
    { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" },
    CONTACT,
    input as never,
  )) as unknown as Row;
}

describe("the PATCH on the token continues issuing the SAME trigger", () => {
  beforeEach(() => {
    stateCurrent = {
      id: CONTACT,
      organization_id: ORG,
      is_anonymized: false,
      tags: [],
      email: "cliente@exemplo.com",
      phone_number: null,
      name: "Client",
      display_name: "Client",
      consent: {},
    };
  });

  it("⭐ token without number that earns one → issues ONCE, with the PATCH payload (no new field)", async () => {
    await patch({ phone_number: PHONE });

    const events = phoneEmitidos();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: CONTACT,
      p_payload: { phone_number: PHONE },
      p_organization_id: ORG,
    });

    expect(Object.keys(events[0]!.p_payload as Row)).toEqual(["phone_number"]);

    expect(events[0]!.p_metadata).toMatchObject({ actor_type: "user", request_id: "req-1" });
  });

  it("⭐ the PATCH event also comes out AFTER the UPDATE", async () => {
    await patch({ phone_number: PHONE });

    expect(order).toContain("update:contacts");
    expect(order.indexOf("update:contacts")).toBeLessThan(
      order.indexOf("emit:contact.phone_added"),
    );
  });

  it("those who ALREADY had a number (exchange) and those who LOSE the number → NOTHING comes out", async () => {
    stateCurrent.phone_number = "+5511933334444";
    await patch({ phone_number: PHONE });
    expect(phoneEmitidos()).toHaveLength(0);

    await patch({ phone_number: null });
    expect(phoneEmitidos()).toHaveLength(0);
  });
});
