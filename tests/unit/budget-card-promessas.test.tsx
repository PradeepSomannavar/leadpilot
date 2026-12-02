import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(), patch: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { BudgetCard } from "@/components/ai/BudgetCard";
import type { BudgetStatus } from "@/lib/ai/budget/check";

function state(over: Partial<BudgetStatus> = {}): BudgetStatus {
  return {
    organization_id: "22222222-2222-4222-8222-222222222222",
    monthly_limit_cents: 5000,
    current_month_consumed_cents: 1234,
    pct: 24.68,
    alarm_threshold_pct: 80,
    enforcement_mode: "off",
    enforcement_effective_at: null,
    enforcement_env: "on",
    blocked_now: false,
    gasto_incompleto: false,


    current_period_start: "2026-03-01",
    last_alarm_sent_at: null,
    updated_at: "2026-08-15T00:00:00.000Z",
    ...over,
  };
}

function build(status: BudgetStatus) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BudgetCard initialData={status} isAdmin />
    </QueryClientProvider>,
  );
}

describe("the card tells the truth about MEASUREMENT", () => {
  it("with a model without a known price, it warns that the expense is incomplete", () => {
    build(state({ gasto_incompleto: true }));
    const notice = screen.getByTestId("aviso-medicao-incompleta");
    expect(notice.textContent ?? "").toMatch(/the product doesn't know the price of the model in use yet, so the number below is LOWER than the real one and the stop at the limit may not happen\./iu);
    expect(
      notice.textContent ?? "",
      "a ressalva precisa dizer a CONSEQUÊNCIA — o número é menor e a parada pode não disparar",
    ).toMatch(/lower than the real one/iu);
  });

  it("with measurement complete, warning does NOT appear (negative control)", () => {


    build(state({ gasto_incompleto: false }));
    expect(screen.queryByTestId("aviso-medicao-incompleta")).toBeNull();
  });
});

describe("the card tells the truth about the PERIOD", () => {
  it("does not repeat `current_period_start` — the expense next to it is that of the current month", () => {
    build(state());
    expect(
      screen.queryByText(/2026-03-01/),
      "o rótulo do período contradiz o número que ele rotula",
    ).toBeNull();
  });

  it("names the current month, derived from the same clock as the ruler", () => {
    build(state());
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      .toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });
    expect(screen.getByText(new RegExp(`Spend of ${month}`, "iu"))).toBeInTheDocument();
  });
});

describe("the card tells the truth about the PARADE", () => {
  it("in the blocking mode already in effect, it promises the human queue AND the way back", () => {
    build(
      state({
        enforcement_mode: "bloquear",
        enforcement_effective_at: "2026-01-01T00:00:00.000Z",
      }),
    );
    const phrase = screen.getByText(/The AI stops responding when it reaches/);
    expect(phrase.textContent ?? "").toMatch(/When that happens, ongoing conversations go to the human support queue and return to automatic mode one by one, from each conversation's header\./iu);
    expect(
      phrase.textContent ?? "",
      "sem o caminho de volta, quem lê acha que aumentar o limite religa as conversas paradas",
    ).toMatch(/one by one/iu);
  });

  it("kill switch banner appears when installation loosens protection", () => {
    build(state({ enforcement_mode: "bloquear", enforcement_env: "off" }));
    const range = screen.getByText(/Spend protection is off in this installation\./iu);
    expect(range.textContent ?? "").toMatch(/Whatever is chosen here won't take effect until someone turns it back on in Optional features › Behavior, in Admin\./iu);
    expect(
      range.textContent ?? "",
      "sem o destino, a pessoa sabe que o controle não vale e não sabe onde religar",
    ).toMatch(/Behavior/u);
  });

  it("in just-warn mode, the banner says that the AI continues to respond — and where it was chosen", () => {
    build(state({ enforcement_mode: "bloquear", enforcement_env: "avisar" }));
    const range = screen.getByText(/In this installation the protection only warns:/iu);
    expect(range.textContent ?? "").toMatch(/even with "Stop the AI" chosen, it will keep responding\./iu);
    expect(range.textContent ?? "").toMatch(/Behavior/u);
  });
});
