import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  criarClientDeSessao: vi.fn(),
  criarClientAdmin: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: deps.support }));
vi.mock("@/lib/audit", () => ({ audit: deps.audit }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.criarClientDeSessao }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: deps.criarClientAdmin }));

const ORG = "11111111-1111-4111-8111-111111111111";
const EU = "22222222-2222-4222-8222-222222222222";
const COLLEAGUE = "33333333-3333-4333-8333-333333333333";

/** Returns the client and the values received by insert. */
function makeInsertClient(result: { data?: unknown; error?: { code: string; message: string } }) {
  const capturado: { payload?: Record<string, unknown> } = {};
  return {
    capturado,
    client: {
      from: () => ({
        insert: (payload: Record<string, unknown>) => {
          capturado.payload = payload;
          return {
            select: () => ({
              single: async () => ({
                data: result.data ?? null,
                error: result.error ?? null,
              }),
            }),
          };
        },
      }),
    },
  };
}

function req(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/x", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.support.mockResolvedValue(null);
  deps.role.mockResolvedValue({
    ok: true,
    user: { id: EU, idioma: "pt-BR" },
    org: { orgId: ORG, role: "agent" },
  });
});

describe("POST /api/v1/agenda/excecoes", () => {
  it("uses the SESSION client — RLS authorizes access, while admin would bypass it", async () => {
    const { client } = makeInsertClient({ data: { id: "e1" } });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const { POST } = await import("./route");
    await POST(req({ exception_date: "2026-12-25" }));

    expect(deps.criarClientDeSessao).toHaveBeenCalled();
    // If this fails, the `..._write` policy no longer protects other users' calendars.
    expect(deps.criarClientAdmin).not.toHaveBeenCalled();
  });

  it("without user_id, blocks the requester's calendar — the full day is 0..1440", async () => {
    const { client, capturado } = makeInsertClient({ data: { id: "e1" } });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const { POST } = await import("./route");
    await POST(req({ exception_date: "2026-12-25", reason: "Natal" }));

    expect(capturado.payload).toMatchObject({
      organization_id: ORG,
      user_id: EU,
      exception_date: "2026-12-25",
      is_unavailable: true,
      // `null` here would collide with itself in the UNIQUE constraint and allow duplicates.
      start_minute: 0,
      end_minute: 1440,
      reason: "Natal",
    });
  });

  it("passes user_id through and lets RLS decide", async () => {
    const { client, capturado } = makeInsertClient({ data: { id: "e1" } });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const { POST } = await import("./route");
    await POST(req({ exception_date: "2026-12-25", user_id: COLLEAGUE }));

    expect((capturado.payload as Record<string, unknown>).user_id).toBe(COLLEAGUE);
  });

  it("an RLS rejection becomes a human-readable 403, not a 500", async () => {
    const { client } = makeInsertClient({
      error: { code: "42501", message: "new row violates row-level security policy" },
    });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const { POST } = await import("./route");
    const res = await POST(req({ exception_date: "2026-12-25", user_id: COLLEAGUE }));

    expect(res.status).toBe(403);
    expect(deps.audit).not.toHaveBeenCalled();
  });

  it("a day already blocked returns 409, not 500", async () => {
    const { client } = makeInsertClient({
      error: { code: "23505", message: "duplicate key" },
    });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const { POST } = await import("./route");
    expect((await POST(req({ exception_date: "2026-12-25" }))).status).toBe(409);
  });

  it("a reversed time range does not reach the database", async () => {
    const { client, capturado } = makeInsertClient({ data: { id: "e1" } });
    deps.criarClientDeSessao.mockResolvedValue(client);

    const { POST } = await import("./route");
    const res = await POST(
      req({ exception_date: "2026-12-25", start_minute: 600, end_minute: 300 }),
    );

    expect(res.status).toBe(422);
    expect(capturado.payload).toBeUndefined();
  });

  it("read-only support is blocked before any side effect", async () => {
    deps.support.mockResolvedValue(new Response("readonly", { status: 403 }));

    const { POST } = await import("./route");
    expect((await POST(req({ exception_date: "2026-12-25" }))).status).toBe(403);
    expect(deps.role).not.toHaveBeenCalled();
    expect(deps.criarClientDeSessao).not.toHaveBeenCalled();
  });
});

function query(result: { data: unknown; error?: unknown }) {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "limit", "gte", "lte"]) q[m] = () => q;
  q.maybeSingle = async () => ({ data: result.data, error: result.error ?? null });
  q.then = (ok: (v: unknown) => unknown, queryError: (e: unknown) => unknown) =>
    Promise.resolve({ data: result.data, error: result.error ?? null }).then(ok, queryError);
  return q;
}

function makeListClient(tables: Record<string, { data: unknown; error?: unknown }>) {
  return { from: (table: string) => query(tables[table] ?? { data: null }) };
}

const ROWS = [
  { id: "f1", user_id: EU, exception_date: "2026-11-03", is_unavailable: true, start_minute: 840, end_minute: 900, reason: "Bank" },
  { id: "f2", user_id: COLLEAGUE, exception_date: "2026-11-03", is_unavailable: true, start_minute: 840, end_minute: 900, reason: null },
];

describe("GET /api/v1/agenda/excecoes — timestamps for the calendar grid", () => {
  it("each row gets start/end in the person's SCHEDULE timezone, or the organization timezone without a schedule", async () => {
    deps.criarClientDeSessao.mockResolvedValue(
      makeListClient({
        calendar_availability_exceptions: { data: ROWS },
        // Only I have a schedule (in Tokyo); the COLLEAGUE has no row.
        attendant_availability: { data: [{ user_id: EU, schedule: { timezone: "Asia/Tokyo", windows: [] } }] },
        organizations: { data: { timezone: "America/Sao_Paulo" } },
      }),
    );
    const { GET } = await import("./route");
    const r = await GET(new NextRequest("http://localhost/x?de=2026-11-01&ate=2026-11-08"));
    const responseJson = (await r.json()) as { data: Array<Record<string, unknown>> };

    expect(r.status).toBe(200);
    expect(responseJson.data).toEqual([
      // Existing list fields remain unchanged; timestamps are additive.
      { ...ROWS[0], comeca: "2026-11-03T05:00:00.000Z", termina: "2026-11-03T06:00:00.000Z" },
      { ...ROWS[1], comeca: "2026-11-03T17:00:00.000Z", termina: "2026-11-03T18:00:00.000Z" },
    ]);
  });

  it("a schedule read failure does not break the list: falls back to the organization timezone", async () => {
    deps.criarClientDeSessao.mockResolvedValue(
      makeListClient({
        calendar_availability_exceptions: { data: [ROWS[0]] },
        attendant_availability: { data: null, error: { message: "boom" } },
        organizations: { data: { timezone: "America/Sao_Paulo" } },
      }),
    );
    const { GET } = await import("./route");
    const r = await GET(new NextRequest("http://localhost/x"));
    const responseJson = (await r.json()) as { data: Array<Record<string, unknown>> };

    expect(r.status).toBe(200);
    expect(responseJson.data[0]).toMatchObject({ id: "f1", comeca: "2026-11-03T17:00:00.000Z" });
  });

  it("an empty list does not query any schedules", async () => {
    const from = vi.fn((t: string) => query(t === "calendar_availability_exceptions" ? { data: [] } : { data: null }));
    deps.criarClientDeSessao.mockResolvedValue({ from });
    const { GET } = await import("./route");
    const r = await GET(new NextRequest("http://localhost/x"));

    expect(((await r.json()) as { data: unknown[] }).data).toEqual([]);
    expect(from.mock.calls.map((c) => c[0])).toEqual(["calendar_availability_exceptions"]);
  });
});
