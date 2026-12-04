import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/ai/budget/check", () => ({ getBudgetStatus: vi.fn() }));

import { getBudgetStatus, type BudgetStatus } from "@/lib/ai/budget/check";
import { podeGastarComIa } from "@/lib/ai/budget/pode-gastar";
import { createAdminClient } from "@/lib/supabase/admin";

const ORG = "11111111-1111-4111-8111-111111111111";
const YESTERDAY = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

function status(over: Partial<BudgetStatus> = {}): BudgetStatus {
  return {
    organization_id: ORG,
    monthly_limit_cents: 1000,
    current_month_consumed_cents: 1500,
    pct: 150,
    alarm_threshold_pct: 80,
    enforcement_mode: "bloquear",
    enforcement_effective_at: YESTERDAY,
    enforcement_env: "on",
    blocked_now: false,
    gasto_incompleto: false,
    current_period_start: "2026-10-01",
    last_alarm_sent_at: null,
    updated_at: new Date().toISOString(),
    ...over,
  };
}


function admin(o: {
  modo?: string | null;
  erroDaLinha?: string;
  avisosNoMes?: number;
  erroDoAviso?: string;
}) {
  const from = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = new Proxy(
      {},
      {
        get: (_a, prop: string) => {
          if (prop === "maybeSingle") {
            return async () =>
              o.erroDaLinha
                ? { data: null, error: { message: o.erroDaLinha } }
                : { data: o.modo === undefined ? null : { enforcement_mode: o.modo }, error: null };
          }
          if (prop === "then" && table === "agent_inbox_items") {
            return (ok: (v: unknown) => unknown) =>
              Promise.resolve(
                o.erroDoAviso
                  ? { count: null, error: { message: o.erroDoAviso } }
                  : { count: o.avisosNoMes ?? 0, error: null },
              ).then(ok);
          }
          if (prop === "then") return undefined;
          return () => chain;
        },
      },
    );
    return chain;
  };
  vi.mocked(createAdminClient).mockReturnValue({ from } as unknown as ReturnType<typeof createAdminClient>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getBudgetStatus).mockResolvedValue(status());
});

describe("podeGastarComIa", () => {
  it("blocking + exceeded cap + already warned this month: NOT allowed (positive control)", async () => {
    admin({ modo: "bloquear", avisosNoMes: 1 });
    expect(await podeGastarComIa(ORG, "sentiment_classify")).toEqual({
      pode: false,
      porque: "teto_atingido",
      gastoCents: 1500,
      tetoCents: 1000,
    });
  });

  it("an organization without an ai_budgets row proceeds without reading the full snapshot", async () => {
    admin({ modo: undefined });
    expect(await podeGastarComIa(ORG, "sentiment_classify")).toEqual({
      pode: true,
      porque: "modo_desligado",
    });
    expect(getBudgetStatus).not.toHaveBeenCalled();
  });

  it("off mode proceeds without reading the full snapshot", async () => {
    admin({ modo: "off" });
    expect((await podeGastarComIa(ORG, "sentiment_classify")).pode).toBe(true);
    expect(getBudgetStatus).not.toHaveBeenCalled();
  });

  it("warning-only mode with an exceeded cap PROCEEDS", async () => {
    admin({ modo: "avisar", avisosNoMes: 1 });
    vi.mocked(getBudgetStatus).mockResolvedValue(status({ enforcement_mode: "avisar" }));
    expect(await podeGastarComIa(ORG, "sentiment_classify")).toEqual({
      pode: true,
      porque: "avisar_e_seguir",
    });
  });

  it("blocking without a monthly warning PROCEEDS: nobody stops without prior notice (condition 6)", async () => {
    admin({ modo: "bloquear", avisosNoMes: 0 });
    expect((await podeGastarComIa(ORG, "sentiment_classify")).pode).toBe(true);
  });

  it("the installation emergency off switch PROCEEDS even when armed and over cap", async () => {
    admin({ modo: "bloquear", avisosNoMes: 1 });
    vi.mocked(getBudgetStatus).mockResolvedValue(status({ enforcement_env: "off" }));
    expect((await podeGastarComIa(ORG, "sentiment_classify")).pode).toBe(true);
  });

  it("mode-read failure PROCEEDS", async () => {
    admin({ erroDaLinha: "conexão recusada" });
    expect(await podeGastarComIa(ORG, "sentiment_classify")).toEqual({
      pode: true,
      porque: "leitura_falhou",
    });
  });

  it("warning-count failure PROCEEDS (resolves to not warned)", async () => {
    admin({ modo: "bloquear", erroDoAviso: "timeout" });
    expect((await podeGastarComIa(ORG, "sentiment_classify")).pode).toBe(true);
  });

  it("an admin-client throw (missing env) PROCEEDS and never propagates", async () => {
    vi.mocked(createAdminClient).mockImplementation(() => {
      throw new Error("SUPABASE_SERVICE_ROLE_KEY ausente");
    });
    expect(await podeGastarComIa(ORG, "sentiment_classify")).toEqual({
      pode: true,
      porque: "leitura_falhou",
    });
  });
});
