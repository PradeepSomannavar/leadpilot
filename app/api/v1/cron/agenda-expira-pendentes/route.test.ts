import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

const FAST_ORG = "11111111-1111-4111-8111-111111111111";
const ORG_LENTA = "22222222-2222-4222-8222-222222222222";

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

/** Captures what the UPDATE received, including the chained filters. */
function admin(pendingRows: Array<Record<string, unknown>>, capturado: Record<string, unknown>) {
  return {
    from(table: string) {
      if (table === "organizations") {
        return {
          select: () => ({
            in: async () => ({
              data: [
                { id: FAST_ORG, settings: { agenda: { confirmation_delay_minutes: 10, unknown_protection_minutes: 1440, pending_expires_after_minutes: 60 } } },
                // Without the field: it falls back to the default of 1440 (24h).
                { id: ORG_LENTA, settings: { agenda: { confirmation_delay_minutes: 10, unknown_protection_minutes: 1440 } } },
              ],
            }),
          }),
        };
      }
      // calendar_appointments
      return {
        select: () => ({
          eq: (col: string, val: string) => {
            capturado.selectEq = { col, val };
            return {
              order: () => ({ limit: async () => ({ data: pendingRows, error: null }) }),
            };
          },
        }),
        update: (patch: Record<string, unknown>) => {
          capturado.patch = patch;
          return {
            in: (_c: string, ids: string[]) => {
              capturado.ids = ids;
              return {
                eq: (col: string, val: string) => {
                  capturado.updateEq = { col, val };
                  return {
                    select: async () => ({ data: ids.map((id) => ({ id })), error: null }),
                  };
                },
              };
            },
          };
        },
      };
    },
  };
}

function req() {
  return new NextRequest("http://localhost/x", {
    headers: { authorization: "Bearer segredo" },
  });
}

beforeEach(() => vi.clearAllMocks());

describe("agenda-expira-pendentes", () => {
  it("expires what went past THAT organization's deadline, and keeps the rest", async () => {
    const capturado: Record<string, unknown> = {};
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [
          // 2h of life in an org with a 1h deadline → expires.
          { id: "a", organization_id: FAST_ORG, created_at: hoursAgo(2), starts_at: hoursAgo(-48) },
          // 2h of life in an org with a 24h deadline (default) → stays.
          { id: "b", organization_id: ORG_LENTA, created_at: hoursAgo(2), starts_at: hoursAgo(-48) },
          // 30h of life in the slow org → expires.
          { id: "c", organization_id: ORG_LENTA, created_at: hoursAgo(30), starts_at: hoursAgo(-48) },
        ],
        capturado,
      ) as never,
    );

    const { POST } = await import("./route");
    const body = (await (await POST(req())).json()) as { data: Record<string, number> };

    expect(body.data).toMatchObject({ examinados: 3, expirados: 2, mantidos: 1 });
    expect(capturado.ids).toEqual(["a", "c"]);
  });

  it("the read asks only for pending rows, and the UPDATE repeats the guard", async () => {
    const capturado: Record<string, unknown> = {};
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [{ id: "a", organization_id: FAST_ORG, created_at: hoursAgo(5), starts_at: hoursAgo(-48) }],
        capturado,
      ) as never,
    );

    const { POST } = await import("./route");
    await POST(req());

    // If someone confirms between the read and the write, the UPDATE doesn't reach the
    // row. Without this `.eq` the just-confirmed appointment would be cancelled.
    expect(capturado.selectEq).toEqual({ col: "status", val: "pending" });
    expect(capturado.updateEq).toEqual({ col: "status", val: "pending" });
    expect((capturado.patch as Record<string, string>).status).toBe("cancelled");
    // The real constraint requires cancelled_at with status cancelled (the production 500).
    expect((capturado.patch as Record<string, string>).cancelled_at).toEqual(expect.any(String));
  });

  it("a run that expired nothing does NOT audit", async () => {
    const capturado: Record<string, unknown> = {};
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [{ id: "b", organization_id: ORG_LENTA, created_at: hoursAgo(1), starts_at: hoursAgo(-48) }],
        capturado,
      ) as never,
    );

    const { POST } = await import("./route");
    const body = (await (await POST(req())).json()) as { data: Record<string, number> };

    expect(body.data.expirados).toBe(0);
    expect(audit).not.toHaveBeenCalled();
  });

  it("a run that expired something audits", async () => {
    const capturado: Record<string, unknown> = {};
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [{ id: "a", organization_id: FAST_ORG, created_at: hoursAgo(9), starts_at: hoursAgo(-48) }],
        capturado,
      ) as never,
    );

    const { POST } = await import("./route");
    await POST(req());

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "agenda.pendente_expirado" }),
    );
  });

  it("without the secret, 403 — and it reads nothing", async () => {
    vi.mocked(createAdminClient).mockReturnValue(admin([], {}) as never);
    const { POST } = await import("./route");
    const res = await POST(new NextRequest("http://localhost/x"));
    expect(res.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
