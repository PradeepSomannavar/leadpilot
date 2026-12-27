import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { loadAuthUser, activeOrganizationWithoutGate } from "@/lib/auth/server";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(), activeOrganizationWithoutGate: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));

import { PUT as putPacing } from "@/app/api/v1/ai/pacing/route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";


function customer(byTable: Record<string, unknown>) {
  return {
    auth: { getUser: async () => ({ data: { user: { id: "u" } }, error: null }) },
    from: (table: string) => {
      const answer = { data: byTable[table] ?? null, error: null };
      const chain: unknown = new Proxy(
        {},
        {
          get: (target, key) =>
            key === "then"
              ? (ok: (v: unknown) => unknown) => Promise.resolve(answer).then(ok)
              : key === "maybeSingle"
                ? async () => answer
                : () => chain,
        },
      );
      return chain;
    },
  } as never;
}


function poolFalse(row: unknown) {
  const calls: { sql: string; values?: unknown[] }[] = [];
  const query = vi.fn().mockImplementation((sql: string, values?: unknown[]) => {
    calls.push({ sql, values });
    if (sql.includes("k.resposta_start_hour")) return { rows: row === null ? [] : [row], rowCount: 1 };
    if (sql.includes("update job_queue")) return { rows: [{ id: "job-adiado" }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
  return { pool: { query } as never, chamadas: calls };
}

const KNOBS_WITH_WINDOW_OPEN = {
  throttle_ms: null,
  jitter_max_ms: null,
  window_start_hour: null,
  window_end_hour: null,
  resposta_start_hour: 0,
  resposta_end_hour: 24,
  atraso_notar_ms: null,
  ms_por_caractere: null,
  atraso_minimo_ms: null,
  atraso_maximo_ms: null,
  allow_sunday: null,
  prospeccao_dias: null,
  timezone: null,
  warmup_daily_caps: null,
  number_activated_at: null,
  org_timezone: "America/Sao_Paulo",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u", idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
  vi.mocked(loadAuthUser).mockResolvedValue({ idioma: "pt-BR" } as never);
  vi.mocked(activeOrganizationWithoutGate).mockResolvedValue({ orgId: ORG, org_status: "active" } as never);
  vi.mocked(createAdminClient).mockReturnValue(
    customer({
      channel_sessions: { id: CHANNEL },
      channel_knobs: KNOBS_WITH_WINDOW_OPEN,
      organizations: { timezone: "America/Sao_Paulo" },
    }),
  );
});

describe("PUT /api/v1/ai/pacing — window changes now, not on next contact", () => {
  it("opening to 0h–24h wakes up already postponed connection shifts (scenario C)", async () => {
    const { pool, chamadas: calls } = poolFalse(KNOBS_WITH_WINDOW_OPEN);
    vi.mocked(getRequestPool).mockReturnValue(pool as never);

    const response = await putPacing(
      new NextRequest("http://localhost/api/v1/ai/pacing", {
        method: "PUT",
        body: JSON.stringify({
          channel_session_id: CHANNEL,
          resposta_start_hour: 0,
          resposta_end_hour: 24,
        }),
      }),
    );

    expect(response.status).toBe(200);

    const update = calls.find((c) => c.sql.includes("update job_queue"));
    expect(update, "sem o update o job adiado continua dormindo até as 7h").toBeTruthy();
    expect(update?.sql).toContain("run_after = now()");
    expect(update?.sql).toContain("status = 'pending'");
    expect(update?.sql).toContain("adiado_por_janela");
    expect(update?.values).toEqual([ORG, CHANNEL]);

    expect(update?.sql).not.toContain("insert");

    expect(calls.findIndex((c) => c.sql.includes("k.resposta_start_hour"))).toBeLessThan(
      calls.findIndex((c) => c.sql.includes("update job_queue")),
    );
  });

  it("PUT without window field (only daily ceiling) does not reevaluate anything", async () => {
    const { pool, chamadas: calls } = poolFalse(KNOBS_WITH_WINDOW_OPEN);
    vi.mocked(getRequestPool).mockReturnValue(pool as never);

    const response = await putPacing(
      new NextRequest("http://localhost/api/v1/ai/pacing", {
        method: "PUT",
        body: JSON.stringify({ channel_session_id: CHANNEL, daily_message_limit: 200 }),
      }),
    );

    expect(response.status).toBe(200);
    expect(calls.some((c) => c.sql.includes("update job_queue"))).toBe(false);
  });

  it("unavailable pool does not drop the PUT — knobs saved, warning in the log", async () => {
    vi.mocked(getRequestPool).mockImplementation(() => {
      throw new Error("SUPABASE_DB_URL ausente");
    });

    const response = await putPacing(
      new NextRequest("http://localhost/api/v1/ai/pacing", {
        method: "PUT",
        body: JSON.stringify({
          channel_session_id: CHANNEL,
          resposta_start_hour: 0,
          resposta_end_hour: 24,
        }),
      }),
    );

    expect(response.status).toBe(200);
  });
});
