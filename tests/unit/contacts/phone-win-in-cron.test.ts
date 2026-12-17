import { beforeEach, describe, expect, it, vi } from "vitest";

const ops: { tabela: string; op: string; payload?: unknown }[] = [];
let emitidos: Array<Record<string, unknown>>;
let contacts: Record<string, unknown>[];

let record: { phone_number: string | null };
let session: Record<string, unknown> | null;
let phoneResolvido: string | null;


const PHONE = "+5541991234567";

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  const filters: [string, unknown][] = [];
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "then") {
          return (ok: (v: unknown) => unknown) => {
            if (table === "contacts" && op === "select") return ok({ data: contacts, error: null });
            if (table === "contacts" && op === "update") {
              const married = filters.every(([key, value]) => {
                const [type, column] = key.split(":");
                if (column === "phone_number") {
                  return type === "is" ? record.phone_number === null : record.phone_number === value;
                }
                return true;
              });
              if (!married) return ok({ data: [], error: null });
              if (payload && "phone_number" in (payload as Record<string, unknown>)) {
                record.phone_number = (payload as { phone_number: string }).phone_number;
              }
              return ok({ data: [{ id: "c1" }], error: null });
            }
            return ok({ data: [{ id: "x" }], error: null });
          };
        }
        if (prop === "maybeSingle") {
          return async () => ({ data: session ? { channel_sessions: session } : null, error: null });
        }
        return (...args: unknown[]) => {
          if (["eq", "is", "not", "or"].includes(String(prop))) {
            filters.push([`${String(prop)}:${String(args[0])}`, args[1]]);
          }
          if (["update", "eq", "is", "not", "or", "select"].includes(String(prop))) {
            ops.push({ tabela: table, op: `${op}.${String(prop)}`, payload: args[0] });
          }
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  ops.push({ tabela: table, op, payload });
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => chain(table, "select"),
      update: (payload: unknown) => chain(table, "update", payload),
    }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "emit_event") emitidos.push(args);
      return { data: "evt-1", error: null };
    },
  }),
}));

vi.mock("@/lib/channels", async (orig) => {
  const real = await orig<typeof import("@/lib/channels")>();
  return {
    ...real,
    getAdapter: () => ({
      provider: "waha",
      resolvePhoneForIdentity: async () => phoneResolvido,
    }),
  };
});

vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "s3cr3t", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

const { GET } = await import("@/app/api/v1/cron/contact-phones/route");

const call = (secret = "s3cr3t") =>
  GET(
    new Request("http://localhost/api/v1/cron/contact-phones", {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    }) as never,
  );

const gains = () => emitidos.filter((e) => e.p_event_type === "contact.phone_added");

beforeEach(() => {
  ops.length = 0;
  emitidos = [];
  contacts = [{ id: "c1", organization_id: "org", wa_identity: "lid:123" }];
  record = { phone_number: null };
  session = { provider: "waha", waha_session_name: "sess", status: "WORKING", archived_at: null };
  phoneResolvido = PHONE;
});

describe("#3315 — cron issues won phone", () => {
  it("discovered the number and recorded it: issue it ONCE, with his contact and org", async () => {
    await call();
    expect(gains()).toHaveLength(1);
    expect(gains()[0]).toMatchObject({
      p_event_type: "contact.phone_added",
      p_entity_kind: "contact",
      p_entity_id: "c1",
      p_organization_id: "org",
      p_payload: { phone_number: phoneResolvido },
    });

    expect(gains()[0]!.p_payload).toMatchObject({ phone_number: record.phone_number });
  });

  it("the cron response continues to tell the resolved", async () => {
    const r = await call();
    expect(await r.json()).toMatchObject({ data: { varridos: 1, resolvidos: 1 } });
  });

  it("the UPDATE did not match the line (the record received a number in another way): DOES NOT issue", async () => {


    record = { phone_number: "+5541999990000" };
    const r = await call();
    expect(gains()).toHaveLength(0);
    expect(await r.json()).toMatchObject({ data: { resolvidos: 0, sem_resposta: 1 } });
  });

  it("the channel did not respond: it stamps and DOES NOT broadcast — without a telephone there is no gain", async () => {
    phoneResolvido = null;
    const r = await call();
    expect(gains()).toHaveLength(0);
    expect(await r.json()).toMatchObject({ data: { resolvidos: 0, sem_resposta: 1 } });
  });

  it("no usable channel: stamps and DOES NOT emit", async () => {
    session = null;
    const r = await call();
    expect(gains()).toHaveLength(0);
    expect(await r.json()).toMatchObject({ data: { sem_canal: 1 } });
  });
});
