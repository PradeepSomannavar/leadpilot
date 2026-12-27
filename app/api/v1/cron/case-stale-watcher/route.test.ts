import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: "segredo", INTERNAL_CRON_SECRET: "" } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { audit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

const ORG = "11111111-1111-4111-8111-111111111111";
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

interface Capturado {
  rpc: Array<{ nome: string; args: unknown }>;
  avisos: Array<Record<string, unknown>>;
  updates: Array<Record<string, unknown>>;
}

function admin(cases: Array<Record<string, unknown>>, alreadyHasNotice: boolean, cap: Capturado) {
  return {
    rpc: async (name: string, args: unknown) => {
      cap.rpc.push({ nome: name, args });
      return { data: cases, error: null };
    },
    from(table: string) {
      if (table === "agent_cases") {
        return {
          update: (patch: Record<string, unknown>) => {
            cap.updates.push(patch);
            const c: Record<string, unknown> = { eq: () => c, then: (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r) };
            return c;
          },
        };
      }
      if (table === "customer_service_handoffs") {
        const c: Record<string, unknown> = {
          select: () => c,
          is: () => c,
          lt: () => c,
          order: () => c,
          limit: async () => ({ data: [], error: null }),
          update: () => c,
          eq: () => c,
          then: (r: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(r),
        };
        return c;
      }
      // agent_inbox_items
      return {
        select: () => {
          const c: Record<string, unknown> = {
            eq: () => c,
            order: () => c,
            limit: () => c,
            maybeSingle: async () => ({ data: alreadyHasNotice ? { id: "aviso-1" } : null }),
          };
          return c;
        },
        insert: async (row: Record<string, unknown>) => {
          cap.avisos.push(row);
          return { error: null };
        },
        update: (patch: Record<string, unknown>) => {
          cap.updates.push(patch);
          const c: Record<string, unknown> = {
            eq: () => c,
            then: (r: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(r),
          };
          return c;
        },
      };
    },
  };
}

const emptyCapture = (): Capturado => ({ rpc: [], avisos: [], updates: [] });

/** A row the way `fn_stalled_cases_due_for_reminder` returns it. */
const staleCase = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  organization_id: ORG,
  title: "x",
  opened_at: hoursAgo(50),
  followup_attempts: 0,
  cobrancas_na_espera: 0,
  teto: 3,
  ...over,
});
const req = () => new NextRequest("http://localhost/x", { headers: { authorization: "Bearer segredo" } });

beforeEach(() => vi.clearAllMocks());

describe("case-stale-watcher", () => {
  it("opens the notice pointing at the case, with the right kind and reference", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [staleCase({ title: "Liberar acesso" })],
        false,
        cap,
      ) as never,
    );

    const { POST } = await import("./route");
    const body = (await (await POST(req())).json()) as { data: Record<string, number> };

    expect(body.data).toMatchObject({ examinados: 1, avisados: 1 });
    expect(cap.avisos[0]).toMatchObject({
      organization_id: ORG,
      kind: "case_stale",
      severity: "warn",
      ref_kind: "agent_case",
      ref_id: "c1",
    });
    // The title talks about who is waiting, not about the age of a row.
    expect(String(cap.avisos[0]!.title)).toContain("A conversation is waiting for a decision");
  });

  it("what is due comes from the database function, with the run's limit", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(admin([], false, cap) as never);

    const { POST } = await import("./route");
    await POST(req());

    // The count crosses the case with the organization's cadence; a filter built
    // here doesn't reach it, and a `limit` without it would hide the overdue ones.
    expect(cap.rpc).toEqual([{ nome: "fn_stalled_cases_due_for_reminder", args: { p_limite: 200 } }]);
  });

  it("does not open a second notice while the first is open", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [staleCase({ followup_attempts: 1, cobrancas_na_espera: 1 })],
        true, // a notice is already open
        cap,
      ) as never,
    );

    const { POST } = await import("./route");
    const body = (await (await POST(req())).json()) as { data: Record<string, number> };

    expect(body.data).toMatchObject({ avisados: 0, ja_avisados: 1 });
    expect(cap.avisos).toHaveLength(0);
    // And the counter does NOT go up: otherwise the cap would run out without ever notifying.
    expect(cap.updates).toHaveLength(0);
  });

  it("the follow-up bumps BOTH counters and touches neither the clock nor the status", async () => {
    const cap = emptyCapture();
    // A case already charged 3 times in an EARLIER wait (followup_attempts=3)
    // and returned to the team: in this wait it hasn't received anything yet.
    vi.mocked(createAdminClient).mockReturnValue(
      admin([staleCase({ followup_attempts: 3, cobrancas_na_espera: 0 })], false, cap) as never,
    );

    const { POST } = await import("./route");
    const body = (await (await POST(req())).json()) as { data: Record<string, number> };

    expect(body.data).toMatchObject({ avisados: 1 });
    expect(cap.updates).toHaveLength(1);
    expect(cap.updates[0]).toEqual({ followup_attempts: 4, reminders_while_waiting: 1 });
    // Touching `status` would fire the wait trigger and reset the clock.
    expect(Object.keys(cap.updates[0]!)).not.toContain("updated_at");
    expect(Object.keys(cap.updates[0]!)).not.toContain("status");
  });

  it("the last notice says it is the last", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [staleCase({ opened_at: hoursAgo(80), followup_attempts: 2, cobrancas_na_espera: 2 })],
        false,
        cap,
      ) as never,
    );

    const { POST } = await import("./route");
    await POST(req());

    expect(String(cap.avisos[0]!.body)).toContain("This is the last automatic warning about it.");
    expect(cap.updates[0]).toEqual({ followup_attempts: 3, reminders_while_waiting: 3 });
  });

  it("the last one is the ORGANIZATION's ceiling, not the fixed three", async () => {
    const cap = emptyCapture();
    vi.mocked(createAdminClient).mockReturnValue(
      admin(
        [
          staleCase({ id: "c1", cobrancas_na_espera: 2, teto: 5 }),
          staleCase({ id: "c2", cobrancas_na_espera: 0, teto: 1 }),
        ],
        false,
        cap,
      ) as never,
    );

    const { POST } = await import("./route");
    await POST(req());

    expect(String(cap.avisos[0]!.body)).not.toContain("This is the last automatic warning about it.");
    expect(String(cap.avisos[1]!.body)).toContain("This is the last automatic warning about it.");
  });

  it("a run with nobody to follow up on does not audit", async () => {
    vi.mocked(createAdminClient).mockReturnValue(admin([], false, emptyCapture()) as never);
    const { POST } = await import("./route");
    await POST(req());
    expect(audit).not.toHaveBeenCalled();
  });

  it("without the secret, 403 and it reads nothing", async () => {
    vi.mocked(createAdminClient).mockReturnValue(admin([], false, emptyCapture()) as never);
    const { POST } = await import("./route");
    expect((await POST(new NextRequest("http://localhost/x"))).status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
