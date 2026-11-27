import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OWNER = "33333333-3333-4333-8333-333333333333";
const WINDOW = "?from=2026-09-01T00:00:00.000Z&to=2026-10-01T00:00:00.000Z";
const URL = `http://localhost/api/v1/metrics/channels${WINDOW}`;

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

function channel(parcial: Record<string, unknown>): Record<string, unknown> {
  return {
    channel_session_id: "aaaaaaaa-0000-4000-8000-000000000001",
    channel_name: "11 99999-0001",
    channel: "whatsapp",
    is_archived: false,
    conversations_handled: 2,
    avg_first_response_seconds: 120,
    sem_resposta: 0,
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
});

describe("GET /api/v1/metrics/channels", () => {
  it("returns one row per channel, with the window and the split from RLS itself", async () => {
    allowed();
    const { chamadas: calls, client } = fakeSupabase({
      data: {
        channels: [
          channel({ channel_session_id: "aaaa", conversations_handled: 2, sem_resposta: 1 }),
          channel({
            channel_session_id: "bbbb",
            channel_name: "22 99999-0002",
            conversations_handled: 1,
          }),
        ],
      },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(`${URL}&owner_user_id=${OWNER}`);
    expect(res.status).toBe(200);
    const body = ((await res.json()) as { data: Record<string, unknown> }).data;

    // Criterion 1: the 3 conversations are in BOTH rows — nothing swallowed.
    const channels = body.channels as Array<{ conversations_handled: number }>;
    expect(channels).toHaveLength(2);
    expect(channels.map((c) => c.conversations_handled)).toEqual([2, 1]);
    expect((body.window as { from: string }).from).toBe("2026-09-01T00:00:00.000Z");
    expect(body.owner_user_id).toBe(OWNER);

    // The org comes from the validated COOKIE (requireRole), never from the query.
    expect(calls).toHaveLength(1);
    expect(calls[0]?.nome).toBe("fn_channel_metrics");
    expect(calls[0]?.args).toMatchObject({
      p_org: ORG_ID,
      p_from: "2026-09-01T00:00:00.000Z",
      p_to: "2026-10-01T00:00:00.000Z",
      p_owner: OWNER,
    });
  });

  it("without `from`/`to` the window is 30 days, half-open", async () => {
    allowed();
    const { chamadas: calls, client } = fakeSupabase({ data: { channels: [] }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call("http://localhost/api/v1/metrics/channels");
    expect(res.status).toBe(200);
    const args = calls[0]?.args as { p_from: string; p_to: string; p_owner: unknown };
    const days = (Date.parse(args.p_to) - Date.parse(args.p_from)) / 86_400_000;
    expect(days).toBe(30);
    expect(args.p_owner).toBeUndefined();
  });

  it("a window above the 90-day ceiling is refused WITH the reason (criterion 9)", async () => {
    allowed();
    const { client } = fakeSupabase({ data: { channels: [] }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call(
      "http://localhost/api/v1/metrics/channels?from=2026-01-01T00:00:00.000Z&to=2026-10-01T00:00:00.000Z",
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { message: string } };
    expect(body.error.message).toContain("the channel report covers at most 90 days.");
    // It refused, it didn't cut: the RPC wasn't even called.
    expect(createClient).not.toHaveBeenCalled();
  });

  it("`from` after `to` is 422, and the read doesn't happen", async () => {
    allowed();
    vi.mocked(createClient).mockResolvedValue({ rpc: vi.fn() } as never);

    const res = await call(
      "http://localhost/api/v1/metrics/channels?from=2026-10-01T00:00:00.000Z&to=2026-09-01T00:00:00.000Z",
    );
    expect(res.status).toBe(422);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("unmeasured average arrives as null — null ≠ 0 (criterion 5)", async () => {
    allowed();
    const { client } = fakeSupabase({
      data: {
        channels: [
          channel({
            channel_session_id: "vazando",
            conversations_handled: 3,
            sem_resposta: 3,
            avg_first_response_seconds: null,
          }),
        ],
      },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const [row] = ((await res.json()) as { data: { channels: Array<Record<string, unknown>> } })
      .data.channels;
    expect(row?.avg_first_response_seconds).toBeNull();
    expect(row?.sem_resposta).toBe(3);
  });

  it("an archived channel arrives flagged (the conversation existed)", async () => {
    allowed();
    const { client } = fakeSupabase({
      data: { channels: [channel({ channel_session_id: "morto", is_archived: true })] },
      error: null,
    });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    const [row] = ((await res.json()) as { data: { channels: Array<Record<string, unknown>> } })
      .data.channels;
    expect(row?.is_archived).toBe(true);
  });

  it("no data at all returns `[]`, not a queue of zeros", async () => {
    allowed();
    const { client } = fakeSupabase({ data: { channels: [] }, error: null });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { channels: unknown[] } };
    expect(body.data.channels).toEqual([]);
  });

  it("an RPC failure becomes 500 with the reason, never half the data", async () => {
    allowed();
    const { client } = fakeSupabase({ data: null, error: { message: "RPC indisponível" } });
    vi.mocked(createClient).mockResolvedValue(client as never);

    const res = await call();
    expect(res.status).toBe(500);
  });

  it("read refused for a non-agent (criterion 7)", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Papel insuficiente.", 403, {}),
    } as never);

    const res = await call();
    expect(res.status).toBe(403);
    expect(createClient).not.toHaveBeenCalled();
  });

  it("read-only: the handler emits NO audit event (criterion 8)", async () => {
    const source = readFileSync(
      join(process.cwd(), "app", "api", "v1", "metrics", "channels", "route.ts"),
      "utf8",
    );
    // No `import ... lib/audit`, no `audit(` and no admin client: the doctrine
    // covers POST/PATCH/DELETE, and this path writes nothing.
    expect(source).not.toContain("@/lib/audit");
    expect(source).not.toMatch(/\baudit\s*\(/);
    expect(source).not.toContain("supabase/admin");
  });
});
