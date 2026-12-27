import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

const ops: { tabela: string; op: string; payload?: unknown; filtros: [string, unknown][] }[] = [];
let contacts: Record<string, unknown>[] = [];
let session: Record<string, unknown> | null = null;
let calendar: { agenda: string | null; perfil: string | null } | null = { agenda: "Cliente da obra", perfil: null };
let lookupLanca = false;
let toQuery: () => void = () => {};
const auditou = vi.fn();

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
  }),
}));

vi.mock("@/lib/channels", async (orig) => {
  const real = await orig<typeof import("@/lib/channels")>();
  return {
    ...real,
    getAdapter: () => ({
      provider: "waha",
      resolveAddressBookName: async () => {
        toQuery();
        if (lookupLanca) throw new Error("rede caiu");
        return calendar;
      },
    }),
  };
});

vi.mock("@/lib/audit", () => ({ audit: (...args: unknown[]) => auditou(...args) }));
vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "s3cr3t", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn() } }));

const { GET } = await import("@/app/api/v1/cron/contact-names/route");

const call = (secret = "s3cr3t") =>
  GET(
    new Request("http://localhost/api/v1/cron/contact-names", {
      headers: secret ? { authorization: `Bearer ${secret}` } : {},
    }) as never,
  );

const filtersDo = (op: string) =>
  ops.filter((o) => o.tabela === "contacts" && o.op === op).flatMap((o) => o.filtros.map(([k]) => k));

beforeEach(() => {
  ops.length = 0;
  auditou.mockClear();
  contacts = [
    {
      id: "c1",
      organization_id: "org",
      phone_number: "+5562984480025",
      wa_lid: null,
      wa_identity: "phone:+5562984480025",
      name: null,
      display_name: null,
      address_book_name: null,
      organizations: { status: "active" },
    },
  ];
  session = { provider: "waha", waha_session_name: "sess", status: "WORKING", archived_at: null };
  calendar = { agenda: "Cliente da obra", perfil: null };
  lookupLanca = false;
  toQuery = () => {};
  vi.restoreAllMocks();
});

describe("auth", () => {
  it("without secret it is 403 and does NOT scan anything", async () => {
    const r = await call("");
    expect(r.status).toBe(403);
    expect(ops).toHaveLength(0);
    expect(auditou).not.toHaveBeenCalled();
  });
});

describe("the name of the calendar", () => {
  it("writes the saved name in the team field and stamps the attempt", async () => {
    const r = await call();
    expect(await r.json()).toMatchObject({ data: { preenchidos: 1 } });
    const up = ops.find((o) => o.tabela === "contacts" && o.op === "update");
    expect(up?.payload).toMatchObject({ address_book_name: "Cliente da obra" });
    expect(up?.payload).toHaveProperty("name_lookup_at");
  });

  it("the name of the calendar NEVER goes to name nor display_name (that's what {{name}} reads)", async () => {
    calendar = { agenda: "Maria caloteira", perfil: "Maria" };
    await call();
    const ups = ops.filter((o) => o.tabela === "contacts" && o.op === "update");
    expect(ups).toHaveLength(1);
    const payload = ups[0]?.payload as Record<string, unknown>;
    expect(payload).not.toHaveProperty("name");
    expect(payload.display_name).not.toBe("Maria caloteira");
    expect(JSON.stringify({ ...payload, address_book_name: undefined })).not.toContain("caloteira");
  });

  it("does not replace the name that the token received in the middle of the batch", async () => {
    await call();
    expect(filtersDo("update")).toContain("is:name");
    expect(filtersDo("update")).toContain("is:address_book_name");
  });

  it("without a name on the agenda, stamp it and don't make it up", async () => {
    calendar = { agenda: null, perfil: null };
    const r = await call();
    expect(await r.json()).toMatchObject({ data: { sem_nome: 1, preenchidos: 0 } });
    const up = ops.find((o) => o.tabela === "contacts" && o.op === "update");
    expect(up?.payload).not.toHaveProperty("name");
    expect(up?.payload).not.toHaveProperty("address_book_name");
    expect(up?.payload).toHaveProperty("name_lookup_at");
    expect(auditou).not.toHaveBeenCalled();
  });

  it("round that someone filled leaves a trace", async () => {
    await call();
    expect(auditou).toHaveBeenCalledTimes(1);
    expect(auditou.mock.calls[0]?.[0]).toMatchObject({
      action: "contact.address_book_name_filled",
      organizationId: "org",
      metadata: { preenchidos: 1 },
    });
  });

  it("audits one line per company, on each track", async () => {
    const base = contacts[0]!;
    contacts = [base, { ...base, id: "c2", organization_id: "org-b" }, { ...base, id: "c3" }];
    await call();
    const byOrg = auditou.mock.calls.map((c) => [
      (c[0] as { organizationId: string }).organizationId,
      (c[0] as { metadata: { preenchidos: number } }).metadata.preenchidos,
    ]);
    expect(byOrg.sort()).toEqual([
      ["org", 2],
      ["org-b", 1],
    ]);
  });

  it("lookup that launches does not drop the batch and stamps", async () => {
    lookupLanca = true;
    const r = await call();
    expect(r.status).toBe(200);
    expect(ops.some((o) => o.tabela === "contacts" && o.op === "update")).toBe(true);
  });
});

describe("LGPD e escopo", () => {
  it("does not scan anonymized and checks the recording again", async () => {
    await call();
    expect(filtersDo("select")).toContain("eq:is_anonymized");
    expect(filtersDo("update")).toContain("eq:is_anonymized");
  });

  it("just a record of a person with no name yet", async () => {
    await call();
    const f = filtersDo("select");
    expect(f).toContain("is:name");
    expect(f).toContain("is:address_book_name");
    expect(f).toContain("eq:kind");
  });

  it("leaves out personal contact, in selection and recording", async () => {
    await call();
    expect(filtersDo("select")).toContain("eq:is_personal");
    expect(filtersDo("update")).toContain("eq:is_personal");
  });

  it("stopped company is left out of the selection, on the bench and in the belt", async () => {
    await call();
    expect(filtersDo("select")).toContain("eq:organizations.status");

    ops.length = 0;
    contacts = [{ ...contacts[0]!, organizations: { status: "suspended" } }];
    const r = await call();
    expect(await r.json()).toMatchObject({ data: { varridos: 0, preenchidos: 0 } });
    expect(ops.some((o) => o.tabela === "contacts" && o.op === "update")).toBe(false);
  });

  it("after the deadline, stop and do not stamp those who did not visit", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    toQuery = () => {
      now += 46_000;
    };
    contacts = [contacts[0]!, { ...contacts[0]!, id: "c2" }];
    const r = await call();
    expect(await r.json()).toMatchObject({ data: { varridos: 1, interrompida: true } });
    expect(ops.filter((o) => o.tabela === "contacts" && o.op === "update")).toHaveLength(1);
  });

  it("channel off air stamps without asking name", async () => {
    session = { provider: "waha", waha_session_name: "s", status: "STOPPED", archived_at: null };
    expect(await (await call()).json()).toMatchObject({ data: { sem_canal: 1, preenchidos: 0 } });
  });
});

describe("o encanamento", () => {
  it("does not name the provider — requests the columns from seam", () => {
    const source = readFileSync("app/api/v1/cron/contact-names/route.ts", "utf8");
    expect(source).toContain("CHANNEL_SESSION_REF_COLUMNS");
    expect(source).toContain("resolveSessionRef");
    expect(source).not.toMatch(/waha/i);
  });

  it("is scheduled", () => {
    const compose = readFileSync("docker/scheduler/entrypoint.sh", "utf8");
    expect(compose).toMatch(/cron\/contact-names/);
  });
});
