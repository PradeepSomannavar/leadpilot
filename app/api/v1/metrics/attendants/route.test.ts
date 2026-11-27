import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

const service = vi.hoisted(() => ({ ligado: false, admin: vi.fn() }));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: service.admin }));
// The name/email enrichment is the service role's; off by default
// so the route is measured on what's its own (the aggregation), without network.
vi.mock("@/lib/audit", () => ({ isServiceRoleConfigured: () => service.ligado }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OWNER = "33333333-3333-4333-8333-333333333333";
const WINDOW = "?from=2026-09-01T00:00:00.000Z&to=2026-10-01T00:00:00.000Z";
const URL = `http://localhost/api/v1/metrics/attendants${WINDOW}`;

function user(): AuthUser {
  return {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en",
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  } as AuthUser;
}

type RpcResult = { data: unknown; error: { message: string } | null };

function fakeSupabase(rpc: RpcResult) {
  const calls: Array<{ nome: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ nome: name, args });
      return Promise.resolve(rpc);
    },
  };
  return { chamadas: calls, client };
}

/** The attendant row as the RPC (0754) returns it — average AND median. */
function attendant(parcial: Record<string, unknown>): Record<string, unknown> {
  return {
    user_id: OWNER,
    won: 0,
    lost: 0,
    conversations_handled: 3,
    // The average is the usual one; the median is the NEW field, with its OWN value.
    avg_first_response_seconds: 900,
    median_first_response_seconds: 120,
    calls_answered: 0,
    call_seconds: 0,
    ...parcial,
  };
}

async function call(url = URL): Promise<Response> {
  const { GET } = await import("./route");
  return GET(new NextRequest(url));
}

function allowed(): void {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: user(),
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  service.ligado = false;
});

describe("GET /api/v1/metrics/attendants — median and tag split", () => {
  it("the MEDIAN arrives next to the average, and the response declares the tag used and the total excluded", async () => {
    allowed();
    const { chamadas: calls, client } = fakeSupabase({
      data: {
        excluded_tag: "fornecedor",
        excluded_conversations: 2,
        attendants: [attendant({ avg_first_response_seconds: 900, median_first_response_seconds: 120 })],
      },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(`${URL}&excluir_etiqueta=fornecedor`);
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;

    const [row] = body.attendants as Array<Record<string, unknown>>;
    // The NEW field exists and is NOT the average: it's what the screen paints next to it.
    expect(row?.median_first_response_seconds).toBe(120);
    expect(row?.median_first_response_seconds).not.toBe(row?.avg_first_response_seconds);
    // The average keeps coming out, intact, in the same payload.
    expect(row?.avg_first_response_seconds).toBe(900);
    // The split is DECLARED: which tag, and how many conversations it left out.
    expect(body.excluded_tag).toBe("fornecedor");
    expect(body.excluded_conversations).toBe(2);

    // The org comes from the validated COOKIE (requireRole), never from the query — and the tag
    // reaches the RPC as its own argument.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.nome).toBe("fn_attendant_metrics");
    expect(calls[0]?.args).toMatchObject({
      p_org: ORG_ID,
      p_from: "2026-09-01T00:00:00.000Z",
      p_to: "2026-10-01T00:00:00.000Z",
      p_excluir_etiqueta: "fornecedor",
    });
  });

  it("WITHOUT a tag the split is off (null) and the response declares 0 — nothing was left out", async () => {
    allowed();
    const { chamadas: calls, client } = fakeSupabase({
      data: { attendants: [attendant({})] },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;
    expect(body.excluded_tag).toBeNull();
    expect(body.excluded_conversations).toBe(0);
    expect((calls[0]?.args as { p_excluir_etiqueta: unknown }).p_excluir_etiqueta).toBeNull();
  });

  it("a tag with spaces reaches the RPC NORMALIZED (the same rule as the database's `btrim`)", async () => {
    allowed();
    const { chamadas: calls, client } = fakeSupabase({ data: { attendants: [] }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(`${URL}&excluir_etiqueta=%20Fornecedor%20`);
    expect(res.status).toBe(200);
    expect((calls[0]?.args as { p_excluir_etiqueta: unknown }).p_excluir_etiqueta).toBe(
      "Fornecedor",
    );
  });

  it("a tag with only spaces is ABSENCE: the split doesn't turn on", async () => {
    allowed();
    const { chamadas: calls, client } = fakeSupabase({ data: { attendants: [] }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(`${URL}&excluir_etiqueta=%20%20%20`);
    expect(res.status).toBe(200);
    expect((calls[0]?.args as { p_excluir_etiqueta: unknown }).p_excluir_etiqueta).toBeNull();
  });

  it("unmeasured median arrives as null — null ≠ 0 (the gentle reading of the leak)", async () => {
    allowed();
    const { client } = fakeSupabase({
      data: { attendants: [attendant({ median_first_response_seconds: null })] },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    const [row] = ((await res.json()) as { data: { attendants: Array<Record<string, unknown>> } })
      .data.attendants;
    expect(row?.median_first_response_seconds).toBeNull();
    expect(row?.median_first_response_seconds).not.toBe(0);
  });

  it("without `from`/`to` the window is 30 days, half-open", async () => {
    allowed();
    const { chamadas: calls, client } = fakeSupabase({ data: { attendants: [] }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call("http://localhost/api/v1/metrics/attendants");
    expect(res.status).toBe(200);
    const args = calls[0]?.args as { p_from: string; p_to: string; p_owner: unknown };
    const days = (Date.parse(args.p_to) - Date.parse(args.p_from)) / 86_400_000;
    expect(days).toBe(30);
    expect(args.p_owner).toBeUndefined();
  });

  it("`from` after `to` is 422, and the read doesn't happen", async () => {
    allowed();
    vi.mocked(createClient).mockResolvedValue({ rpc: vi.fn() } as never);

    const res = await call(
      "http://localhost/api/v1/metrics/attendants?from=2026-10-01T00:00:00.000Z&to=2026-09-01T00:00:00.000Z",
    );
    expect(res.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("an RPC failure becomes 500 with the reason, never half the data", async () => {
    allowed();
    const { client } = fakeSupabase({ data: null, error: { message: "RPC indisponível" } });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(500);
  });

  it("read refused for a non-agent", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Papel insuficiente.", 403, {}),
    } as never);

    const res = await call();
    expect(res.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/metrics/attendants — attendant name and email", () => {
  it("only a member of the active organization gets a name and email", async () => {
    allowed();
    service.ligado = true;
    const OUTSIDE = "44444444-4444-4444-8444-444444444444";
    const users: Record<string, { email: string; user_metadata: Record<string, unknown> }> = {
      [OWNER]: { email: "ana@exemplo.com", user_metadata: { full_name: "Ana" } },
      [OUTSIDE]: { email: "carol@exemplo.com", user_metadata: { full_name: "Carol" } },
    };
    let queriedOrg: unknown = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const links: any = {
      select: () => links,
      eq: (_col: string, v: unknown) => ((queriedOrg = v), links),
      in: async () => ({
        data: queriedOrg === ORG_ID ? [{ user_id: OWNER }] : [],
        error: null,
      }),
    };
    service.admin.mockReturnValue({
      from: () => links,
      auth: {
        admin: {
          getUserById: async (id: string) => ({ data: { user: users[id] ?? null }, error: null }),
        },
      },
    });
    const { client } = fakeSupabase({
      data: { attendants: [attendant({}), attendant({ user_id: OUTSIDE })] },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const rows = ((await res.json()) as { data: { attendants: Array<Record<string, unknown>> } })
      .data.attendants;
    const byId = new Map(rows.map((l) => [l.user_id, l]));
    expect(byId.get(OWNER)).toMatchObject({ name: "Ana", email: "ana@exemplo.com" });
    expect(byId.get(OUTSIDE)).toMatchObject({ name: null, email: null });
  });
});
