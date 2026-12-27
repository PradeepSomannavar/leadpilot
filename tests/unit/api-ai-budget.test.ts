import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { getBudgetStatus, type BudgetStatus } from "@/lib/ai/budget/check";
import { createAdminClient } from "@/lib/supabase/admin";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/budget/check", () => ({ getBudgetStatus: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ADMIN = "11111111-1111-4111-8111-111111111111";

const H_72_MS = 72 * 60 * 60 * 1000;

function session(role: Role) {
  const user: AuthUser = {
    id: ADMIN,
    email: "admin@example.com",
    full_name: "Admin",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}

interface Write {
  tabela: string;
  op: "update" | "insert";
  payload: Record<string, unknown>;
}

function ofAdmin(opts: {
  linha: Record<string, unknown> | null;
  itensAbertos?: number;
}) {
  const writes: Write[] = [];

  const filtersOr: string[] = [];
  const from = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      or: (filter: string) => {
        filtersOr.push(filter);
        return chain;
      },
      maybeSingle: async () => ({
        data: table === "ai_budgets" ? opts.linha : null,
        error: null,
      }),
      update: (payload: Record<string, unknown>) => {
        writes.push({ tabela: table, op: "update", payload });
        return chain;
      },
      insert: (payload: Record<string, unknown>) => {
        writes.push({ tabela: table, op: "insert", payload });
        return Promise.resolve({ data: null, error: null });
      },
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve({
          data:
            table === "agent_inbox_items"
              ? Array.from({ length: opts.itensAbertos ?? 0 }, (_, i) => ({ id: `item-${i}` }))
              : null,
          error: null,
        }).then(res),
    };
    return chain;
  };
  return { cliente: { from }, escritas: writes, filtrosOr: filtersOr };
}

function stateOfScreen(over: Partial<BudgetStatus> = {}): BudgetStatus {
  return {
    organization_id: ORG,
    monthly_limit_cents: 5000,
    current_month_consumed_cents: 0,
    pct: 0,
    alarm_threshold_pct: 80,
    enforcement_mode: "off",
    enforcement_effective_at: null,
    enforcement_env: "on",
    blocked_now: false,
    gasto_incompleto: false,
    current_period_start: "2026-08-01",
    last_alarm_sent_at: null,
    updated_at: "2026-08-15T00:00:00.000Z",
    ...over,
  };
}

async function patch(body: unknown): Promise<Response> {
  const { PATCH } = await import("@/app/api/v1/ai/budget/route");
  return PATCH(
    new NextRequest("http://localhost/api/v1/ai/budget", {
      method: "PATCH",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
  );
}

async function bodyLocal(res: Response): Promise<{
  data?: Record<string, unknown>;
  error?: { code: string; message: string; details?: unknown };
}> {
  return (await res.json()) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getBudgetStatus).mockResolvedValue(stateOfScreen());
});

describe("PATCH /api/v1/ai/budget", () => {
  describe("who can move", () => {
    for (const role of ["viewer", "agent", "manager"] as const) {
      it(`${role} receives 403 — changing the ceiling is an admin decision`, async () => {
        session(role);
        const { cliente: customer } = ofAdmin({ linha: null });
        vi.mocked(createAdminClient).mockReturnValue(
          customer as unknown as ReturnType<typeof createAdminClient>,
        );
        const res = await patch({ monthly_limit_cents: 10_000 });
        expect(res.status).toBe(403);
      });
    }
  });

  describe("the ladder — the warning phase is not skippable", () => {
    it("off → block is 422, not 500 and not success", async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "off",
          enforcement_effective_at: null,
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const res = await patch({ enforcement_mode: "bloquear" });

      expect(res.status).toBe(422);
      expect((await bodyLocal(res)).error?.code).toBe("invalid_state_transition");


      expect(writes).toEqual([]);
      expect(vi.mocked(audit)).not.toHaveBeenCalled();
    });

    it("warn → block saves the 72-hour grace period", async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "avisar",
          enforcement_effective_at: null,
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const before = Date.now();
      const res = await patch({ enforcement_mode: "bloquear" });
      expect(res.status).toBe(200);

      const write = writes.find((e) => e.tabela === "ai_budgets");
      expect(write?.op).toBe("update");
      expect(write?.payload.enforcement_mode).toBe("bloquear");
      const effective = new Date(String(write?.payload.enforcement_effective_at)).getTime();
      expect(effective - before).toBeGreaterThanOrEqual(H_72_MS - 60_000);
      expect(effective - before).toBeLessThanOrEqual(H_72_MS + 60_000);
    });

    it("confirm_immediate waives the grace period — and it is an explicit choice, not a default", async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "avisar",
          enforcement_effective_at: null,
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const before = Date.now();
      const res = await patch({ enforcement_mode: "bloquear", confirmar_imediato: true });
      expect(res.status).toBe(200);

      const write = writes.find((e) => e.tabela === "ai_budgets");
      const effective = new Date(String(write?.payload.enforcement_effective_at)).getTime();
      expect(effective - before).toBeLessThan(60_000);
    });
  });

  describe("the floor — reinforced with no useful value does not fit through the front door", () => {
    it("setting with a ceiling of US$0.50 is 422 and names the floor", async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "avisar",
          enforcement_effective_at: null,
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const res = await patch({ enforcement_mode: "bloquear", monthly_limit_cents: 50 });

      expect(res.status).toBe(422);
      const body = await bodyLocal(res);
      expect(body.error?.code).toBe("unprocessable_entity");
      expect(body.error?.message).toContain("US$ 1,00");
      expect(writes).toEqual([]);
    });

    it("anyone who is ALREADY armed cannot bring down the ceiling below the floor", async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "bloquear",
          enforcement_effective_at: "2026-08-01T00:00:00.000Z",
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const res = await patch({ monthly_limit_cents: 0 });

      expect(res.status).toBe(422);
      expect(writes).toEqual([]);
    });
  });

  describe("the threshold refused by Zod, not bank CHECK", () => {
    for (const pct of [30, 100]) {
      it(`alarm_threshold_pct ${pct} is 422 validation (not 500)`, async () => {
        session("admin");
        const { cliente: customer, escritas: writes } = ofAdmin({ linha: null });
        vi.mocked(createAdminClient).mockReturnValue(
          customer as unknown as ReturnType<typeof createAdminClient>,
        );

        const res = await patch({ alarm_threshold_pct: pct });

        expect(res.status).toBe(422);
        expect((await bodyLocal(res)).error?.code).toBe("validation_failed");
        expect(writes).toEqual([]);
      });
    }
  });

  describe("the line that appears on the screen does not inherit DEFAULT 5000", () => {
    it("organization without line records the EXPLICIT ceiling that came in the payload", async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({ linha: null });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const res = await patch({ enforcement_mode: "avisar", monthly_limit_cents: 2000 });
      expect(res.status).toBe(200);

      const write = writes.find((e) => e.tabela === "ai_budgets");
      expect(write?.op).toBe("insert");
      expect(write?.payload.monthly_limit_cents).toBe(2000);
    });

    it('without a ceiling on the payload, the line starts at 0 ("no ceiling") and never at 5000', async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({ linha: null });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const res = await patch({ alarm_threshold_pct: 90 });
      expect(res.status).toBe(200);

      const write = writes.find((e) => e.tabela === "ai_budgets");
      expect(write?.op).toBe("insert");
      expect(write?.payload.monthly_limit_cents).toBe(0);
    });
  });

  describe("audit — touching the ceiling leaves a trace", () => {
    it("arm issues ai.budget_enforcement_armed with before/after", async () => {
      session("admin");
      const { cliente: customer } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "avisar",
          enforcement_effective_at: null,
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      await patch({ enforcement_mode: "bloquear" });

      expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
      const entry = vi.mocked(audit).mock.calls[0]![0];
      expect(entry.action).toBe("ai.budget_enforcement_armed");
      expect(entry.actorUserId).toBe(ADMIN);
      expect(entry.organizationId).toBe(ORG);
      expect(entry.metadata?.enforcement_mode).toEqual({
        antes: "avisar",
        depois: "bloquear",
      });
    });

    it("disarm issues ai.budget_enforcement_disarmed", async () => {
      session("admin");
      const { cliente: customer } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "bloquear",
          enforcement_effective_at: "2026-08-01T00:00:00.000Z",
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      await patch({ enforcement_mode: "off" });

      expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(audit).mock.calls[0]![0].action).toBe("ai.budget_enforcement_disarmed");
    });

    it("changing only the ceiling issues ai.budget_limit_changed with both values", async () => {
      session("admin");
      const { cliente: customer } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "avisar",
          enforcement_effective_at: null,
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      await patch({ monthly_limit_cents: 12_000 });

      expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
      const entry = vi.mocked(audit).mock.calls[0]![0];
      expect(entry.action).toBe("ai.budget_limit_changed");
      expect(entry.metadata?.monthly_limit_cents).toEqual({ antes: 5000, depois: 12_000 });
    });
  });

  describe("the loopback — loosening closes the alert immediately", () => {
    it("disarming resolves the open budget_exceeded/budget_warning", async () => {
      session("admin");
      const { cliente: customer, escritas: writes, filtrosOr: filtersOr } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "bloquear",
          enforcement_effective_at: "2026-08-01T00:00:00.000Z",
        },
        itensAbertos: 2,
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );


      vi.mocked(getBudgetStatus).mockResolvedValue(
        stateOfScreen({ current_month_consumed_cents: 9000, pct: 180, blocked_now: true }),
      );

      const res = await patch({ enforcement_mode: "avisar" });
      expect(res.status).toBe(200);

      const closing = writes.find((e) => e.tabela === "agent_inbox_items");
      expect(closing?.op).toBe("update");
      expect(closing?.payload).toEqual({ status: "resolved" });


      expect(filtersOr).toEqual(["ref_kind.is.null,ref_kind.eq.ai_budget"]);

      expect((await bodyLocal(res)).data?.blocked_now).toBe(false);
    });

    it("tightening with expenditure above the threshold does NOT represent any warning", async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "off",
          enforcement_effective_at: null,
        },
        itensAbertos: 1,
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );
      vi.mocked(getBudgetStatus).mockResolvedValue(
        stateOfScreen({ current_month_consumed_cents: 9000, pct: 180 }),
      );

      const res = await patch({ enforcement_mode: "avisar" });
      expect(res.status).toBe(200);
      expect(writes.some((e) => e.tabela === "agent_inbox_items")).toBe(false);
    });
  });
});

describe("the floor guards `avisar` too — the permanent and false warning", () => {
  it("warn with ceiling 0 is 422, no writing and no audit", async () => {
    session("admin");
    const { cliente: customer, escritas: writes } = ofAdmin({ linha: null });
    vi.mocked(createAdminClient).mockReturnValue(
      customer as unknown as ReturnType<typeof createAdminClient>,
    );

    const res = await patch({ enforcement_mode: "avisar", monthly_limit_cents: 0 });

    expect(res.status).toBe(422);
    expect((await bodyLocal(res)).error?.code).toBe("unprocessable_entity");
    expect(writes, "gravou o estado que produz o aviso permanente").toEqual([]);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("warn WITHOUT a ceiling on the payload, in an organization without a line, it is also 422", async () => {
    session("admin");
    const { cliente: customer, escritas: writes } = ofAdmin({ linha: null });
    vi.mocked(createAdminClient).mockReturnValue(
      customer as unknown as ReturnType<typeof createAdminClient>,
    );

    const res = await patch({ enforcement_mode: "avisar" });

    expect(res.status).toBe(422);
    expect(writes).toEqual([]);
  });

  it("already in `avisar`, dropping the ceiling to 0 afterwards is also 422", async () => {


    session("admin");
    const { cliente: customer, escritas: writes } = ofAdmin({
      linha: {
        monthly_limit_cents: 5000,
        alarm_threshold_pct: 80,
        enforcement_mode: "avisar",
        enforcement_effective_at: null,
      },
    });
    vi.mocked(createAdminClient).mockReturnValue(
      customer as unknown as ReturnType<typeof createAdminClient>,
    );

    const res = await patch({ monthly_limit_cents: 0 });

    expect(res.status).toBe(422);
    expect(writes).toEqual([]);
  });

  it("positive control: ceiling 0 with `off` mode remains accepted", async () => {
    session("admin");
    const { cliente: customer, escritas: writes } = ofAdmin({
      linha: {
        monthly_limit_cents: 5000,
        alarm_threshold_pct: 80,
        enforcement_mode: "avisar",
        enforcement_effective_at: null,
      },
    });
    vi.mocked(createAdminClient).mockReturnValue(
      customer as unknown as ReturnType<typeof createAdminClient>,
    );
    vi.mocked(getBudgetStatus).mockResolvedValue(stateOfScreen({ monthly_limit_cents: 0 }));

    const res = await patch({ enforcement_mode: "off", monthly_limit_cents: 0 });

    expect(res.status).toBe(200);
    expect(writes.some((e) => e.tabela === "ai_budgets")).toBe(true);
  });
});

describe("disarming returns the entire grace period — the column is NOT pre-spent", () => {
  for (const destination of ["off", "avisar"] as const) {
    it(`block → ${destination} writes enforcement_effective_at: null`, async () => {
      session("admin");
      const { cliente: customer, escritas: writes } = ofAdmin({
        linha: {
          monthly_limit_cents: 5000,
          alarm_threshold_pct: 80,
          enforcement_mode: "bloquear",
          enforcement_effective_at: "2026-08-01T00:00:00.000Z",
        },
      });
      vi.mocked(createAdminClient).mockReturnValue(
        customer as unknown as ReturnType<typeof createAdminClient>,
      );

      const res = await patch({ enforcement_mode: destination });
      expect(res.status).toBe(200);

      const write = writes.find((e) => e.tabela === "ai_budgets");
      expect(write?.op).toBe("update");
      expect(
        Object.prototype.hasOwnProperty.call(write?.payload ?? {}, "enforcement_effective_at"),
        "desarmou e deixou a data antiga no banco — a próxima armada valeria no ato",
      ).toBe(true);
      expect(write?.payload.enforcement_effective_at).toBeNull();
    });
  }

  it("arm again, then resume recording the entire 72 hours", async () => {

    session("admin");
    const { cliente: customer, escritas: writes } = ofAdmin({
      linha: {
        monthly_limit_cents: 5000,
        alarm_threshold_pct: 80,
        enforcement_mode: "avisar",
        enforcement_effective_at: null,
      },
    });
    vi.mocked(createAdminClient).mockReturnValue(
      customer as unknown as ReturnType<typeof createAdminClient>,
    );

    const before = Date.now();
    const res = await patch({ enforcement_mode: "bloquear" });
    expect(res.status).toBe(200);

    const write = writes.find((e) => e.tabela === "ai_budgets");
    const recorded = new Date(String(write?.payload.enforcement_effective_at)).getTime();
    expect(recorded).toBeGreaterThanOrEqual(before + H_72_MS - 5_000);
  });

  it("only touching the roof of those who are already armed DOES NOT postpone the stop", async () => {


    session("admin");
    const { cliente: customer, escritas: writes } = ofAdmin({
      linha: {
        monthly_limit_cents: 5000,
        alarm_threshold_pct: 80,
        enforcement_mode: "bloquear",
        enforcement_effective_at: "2026-08-01T00:00:00.000Z",
      },
    });
    vi.mocked(createAdminClient).mockReturnValue(
      customer as unknown as ReturnType<typeof createAdminClient>,
    );

    const res = await patch({ monthly_limit_cents: 9000 });
    expect(res.status).toBe(200);

    const write = writes.find((e) => e.tabela === "ai_budgets");
    expect(
      Object.prototype.hasOwnProperty.call(write?.payload ?? {}, "enforcement_effective_at"),
      "salvar o diálogo adiou uma parada que já valia",
    ).toBe(false);
  });
});


vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
