import { beforeEach, describe, expect, it, vi } from "vitest";

const auditSpy = vi.fn(async (andLocal: unknown) => undefined);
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

const ORG = "c05e7a00-0000-4000-8000-000000000001";
const CONTACT = "c05e7a00-0000-4000-8000-0000000000c1";
const USER = "c05e7a00-0000-4000-8000-0000000000a1";


let stateCurrent: Record<string, unknown>;

function customerFalse(): unknown {
  return {
    from: (table: string) => ({
      select: () => {
        if (table === "contact_phones") {
          const chainExtras = {
            eq: () => chainExtras,
            limit: async () => ({ data: [], error: null }),
          };
          return chainExtras;
        }
        const chain = {
          eq: () => chain,
          maybeSingle: async () => ({ data: stateCurrent, error: null }),
        };
        return chain;
      },
      update: (patch: Record<string, unknown>) => {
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

async function patch(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { patchContactHandler } = await import("@/app/api/v1/contacts/_handler");
  const updated = await patchContactHandler(
    customerFalse() as never,
    { organization_id: ORG, actor: { type: "user", id: USER }, requestId: "req-1" },
    CONTACT,
    input as never,
  );


  return updated as unknown as Record<string, unknown>;
}


const phoneEmitidos = () =>
  emitidos.filter((e) => e.p_event_type === "contact.phone_added");

beforeEach(() => {
  auditSpy.mockClear();
  order = [];
  emitidos = [];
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

describe("contact.phone_added — the two-way transition", () => {
  it("the instrument is alive — without it, every case below goes by measuring nothing", async () => {

    await patch({ phone_number: "+5511988887777" });
    expect(phoneEmitidos().length, "nenhum emit foi observado").toBeGreaterThan(0);
  });

  it("⭐ token WITHOUT a number that wins one → issues ONCE, with the phone in the payload", async () => {
    await patch({ phone_number: "+5511988887777" });

    const events = phoneEmitidos();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: CONTACT,
      p_payload: { phone_number: "+5511988887777" },
      p_organization_id: ORG,
    });
  });

  it("contact that ALREADY had a number (change) → NOTHING comes out", async () => {
    stateCurrent.phone_number = "+5511900000000";
    await patch({ phone_number: "+5511988887777" });
    expect(phoneEmitidos()).toHaveLength(0);
  });

  it("contact that LOSES the number → NOTHING comes out", async () => {
    stateCurrent.phone_number = "+5511900000000";
    await patch({ phone_number: null });
    expect(phoneEmitidos()).toHaveLength(0);
  });

  it("edition that doesn't ring the phone → NOTHING comes out", async () => {
    await patch({ name: "Outro nome" });
    expect(phoneEmitidos()).toHaveLength(0);
  });
});

describe("contact.phone_added — the ORDER of effects", () => {
  it("⭐ the event comes out AFTER the UPDATE that records the number", async () => {
    await patch({ phone_number: "+5511988887777" });

    expect(order).toContain("update:contacts");
    expect(order).toContain("emit:contact.phone_added");
    expect(
      order.indexOf("update:contacts"),
      "o emit de telefone veio ANTES da gravação — a regra leria a ficha ainda sem o número",
    ).toBeLessThan(order.indexOf("emit:contact.phone_added"));
  });
});

describe("the new trigger rule sees the newly recorded phone number (contact guard)", () => {
  it("⭐ the line AFTER recording passes the guard — the rule sees the phone", async () => {
    const after = await patch({ phone_number: "+5511988887777" });
    const { checarGuardasDeContato: checkGuardsOfContact } = await import("@/lib/automation/guarda-do-contato");

    const r = checkGuardsOfContact({
      admin: {} as never,
      organizationId: ORG,
      ruleId: "rule-1",
      ruleName: "continuar no whatsapp",
      event: {} as never,
      context: { contact: { id: CONTACT, phone_number: after.phone_number } },
      requestId: "req-1",
    });

    expect(r).toEqual({ ok: true, contact: { id: CONTACT, phone_number: "+5511988887777" } });
  });

  it("regression: contact WITHOUT phone remains `no_phone` (old path has not changed)", async () => {
    const { checarGuardasDeContato: checkGuardsOfContact } = await import("@/lib/automation/guarda-do-contato");

    const r = checkGuardsOfContact({
      admin: {} as never,
      organizationId: ORG,
      ruleId: "rule-1",
      ruleName: "continuar no whatsapp",
      event: {} as never,
      context: { contact: { id: CONTACT, phone_number: null } },
      requestId: "req-1",
    });

    expect(r).toEqual({ ok: false, reason: "no_phone" });
  });
});
