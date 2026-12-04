import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const ops: { tabela: string; op: string; payload?: unknown; filtros: [string, unknown][] }[] = [];
let contacts: Record<string, unknown>[] = [];
let session: Record<string, unknown> | null = null;
let phoneResolvido: string | null = null;
let lookupLanca = false;

const emissoes: Record<string, unknown>[] = [];

function chain(table: string, op: string, payload?: unknown): Record<string, unknown> {
  const filters: [string, unknown][] = [];
  const record = { tabela: table, op, payload, filtros: filters };
  ops.push(record);
  const proxy: Record<string, unknown> = new Proxy(
    {},
    {
      get(t, prop) {
        if (prop === "then") {
          return (okFn: (v: unknown) => unknown) =>
            okFn(
              table === "contacts" && op === "select"
                ? { data: contacts, error: null }
                : { data: [{ id: "x" }], error: null },
            );
        }
        if (prop === "maybeSingle") {
          return async () => ({
            data: session ? { channel_sessions: session } : null,
            error: null,
          });
        }
        return (...args: unknown[]) => {
          if (["eq", "is", "not", "or"].includes(String(prop))) {
            filters.push([`${String(prop)}:${String(args[0])}`, args[1]]);
          }
          return proxy;
        };
      },
    },
  ) as Record<string, unknown>;
  return proxy;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      select: () => chain(table, "select"),
      update: (payload: unknown) => chain(table, "update", payload),
    }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "emit_event") emissoes.push(args);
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
      resolvePhoneForIdentity: async () => {
        if (lookupLanca) throw new Error("rede caiu");
        return phoneResolvido;
      },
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

const filtersDo = (op: string) =>
  ops.filter((o) => o.tabela === "contacts" && o.op === op).flatMap((o) => o.filtros.map(([k]) => k));

beforeEach(() => {
  ops.length = 0;
  contacts = [{ id: "c1", organization_id: "org", wa_identity: "lid:123" }];
  session = { provider: "waha", waha_session_name: "sess", status: "WORKING", archived_at: null };
  phoneResolvido = "+595991733685";
  lookupLanca = false;
});

describe("auth", () => {
  it("without secret it is 403 and does NOT scan anything", async () => {
    const r = await call("");
    expect(r.status).toBe(403);
    expect(ops).toHaveLength(0);
  });

  it("with wrong secret it is 403", async () => {
    expect((await call("outro")).status).toBe(403);
  });
});

describe("LGPD — the most expensive rule to discover late", () => {
  it("NEVER scan anonymized contact", async () => {


    await call();
    expect(filtersDo("select")).toContain("eq:is_anonymized");
  });

  it("and check the RECORDING again — closes the batch run", async () => {


    await call();
    expect(filtersDo("update")).toContain("eq:is_anonymized");
  });
});

describe("the line rotates", () => {
  it("stamps even WHEN YOU FIND the phone", async () => {
    await call();
    const up = ops.find((o) => o.tabela === "contacts" && o.op === "update");
    expect(up?.payload).toMatchObject({ phone_number: "+595991733685" });
    expect(up?.payload).toHaveProperty("phone_lookup_at");
  });

  it("stamp even with NO response — otherwise the same N will come back forever", async () => {
    phoneResolvido = null;
    await call();
    const up = ops.find((o) => o.tabela === "contacts" && o.op === "update");
    expect(up?.payload).toHaveProperty("phone_lookup_at");

    expect(up?.payload).not.toHaveProperty("phone_number");
  });

  it("stamps even when the lookup LAUNCHES — a contact does not drop the batch", async () => {
    lookupLanca = true;
    const r = await call();
    expect(r.status).toBe(200);
    expect(ops.some((o) => o.tabela === "contacts" && o.op === "update")).toBe(true);
  });

  it("only records where the phone is EMPTY — does not overwrite fresher data", async () => {


    await call();
    expect(filtersDo("update")).toContain("is:phone_number");
  });
});

describe("scan scope", () => {
  it("only contacts WITHOUT phone and WITH identity", async () => {
    await call();
    const f = filtersDo("select");
    expect(f).toContain("is:phone_number");
    expect(f).toContain("not:wa_identity");
  });

  it("without a usable channel, stamp and follow, without asking anyone", async () => {
    session = null;
    const r = await call();
    expect(await r.json()).toMatchObject({ data: { sem_canal: 1 } });
  });

  it("uses the contact's CONVERSATION session, not any of the org", async () => {
    await call();
    const search = ops.find((o) => o.tabela === "conversations");
    expect(search, "não buscou pela conversa do contato").toBeTruthy();
    expect(search!.filtros.map(([k]) => k)).toContain("eq:contact_id");
  });

  it("ARCHIVED channel is not asked — does not respond and would waste the call", async () => {
    session = { provider: "waha", waha_session_name: "s", status: "WORKING", archived_at: "2026-01-01" };
    expect(await (await call()).json()).toMatchObject({ data: { sem_canal: 1 } });
  });

  it("channel off the air either", async () => {
    session = { provider: "waha", waha_session_name: "s", status: "STOPPED", archived_at: null };
    expect(await (await call()).json()).toMatchObject({ data: { sem_canal: 1 } });
  });
});

describe("o encanamento", () => {
  it("does not name the provider — requests the columns from seam", () => {
    const source = readFileSync("app/api/v1/cron/contact-phones/route.ts", "utf8");
    expect(source).toContain("CHANNEL_SESSION_REF_COLUMNS");
    expect(source).toContain("resolveSessionRef");
  });

  it("is scheduled — cron that no one calls is dead code", () => {


    const compose = readFileSync("docker/scheduler/entrypoint.sh", "utf8");
    expect(compose).toMatch(/cron\/contact-phones/);
  });

  it("stamp migration exists, with appendix and MANIFEST", () => {
    expect(
      readFileSync("supabase/migrations/20260808180000_0119_contato_lookup_telefone.sql", "utf8"),
    ).toContain("phone_lookup_at");
    expect(readFileSync("supabase/baseline.sql", "utf8")).toContain("phone_lookup_at");
    expect(readFileSync("supabase/migrations/MANIFEST.md", "utf8")).toContain(
      "0119_contato_lookup_telefone",
    );
  });
});
