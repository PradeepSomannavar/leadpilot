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

function estado(over: Partial<BudgetStatus> = {}): BudgetStatus {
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
    // Propositalmente ANTIGO: é o valor que a coluna congelada devolve para uma
    // organização instalada meses atrás.
    current_period_start: "2026-03-01",
    last_alarm_sent_at: null,
    updated_at: "2026-08-15T00:00:00.000Z",
    ...over,
  };
}

function montar(status: BudgetStatus) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BudgetCard initialData={status} isAdmin />
    </QueryClientProvider>,
  );
}

describe("o card diz a verdade sobre a MEDIÇÃO", () => {
  it("com modelo sem preço conhecido, avisa que o gasto está incompleto", () => {
    montar(estado({ gasto_incompleto: true }));
    const aviso = screen.getByTestId("aviso-medicao-incompleta");
    expect(aviso.textContent ?? "").toMatch(/the product doesn't know the price of the model in use yet, so the number below is LOWER than the real one and the stop at the limit may not happen\./iu);
    expect(
      aviso.textContent ?? "",
      "a ressalva precisa dizer a CONSEQUÊNCIA — o número é menor e a parada pode não disparar",
    ).toMatch(/lower than the real one/iu);
  });

  it("com a medição completa, o aviso NÃO aparece (controle negativo)", () => {
    // Uma ressalva permanente é ruído, e ruído permanente treina a pessoa a não
    // ler a faixa no dia em que ela importa.
    montar(estado({ gasto_incompleto: false }));
    expect(screen.queryByTestId("aviso-medicao-incompleta")).toBeNull();
  });
});

describe("o card diz a verdade sobre o PERÍODO", () => {
  it("não repete `current_period_start` — o gasto ao lado é o do mês corrente", () => {
    montar(estado());
    expect(
      screen.queryByText(/2026-03-01/),
      "o rótulo do período contradiz o número que ele rotula",
    ).toBeNull();
  });

  it("nomeia o mês corrente, derivado do mesmo relógio da régua", () => {
    montar(estado());
    const agora = new Date();
    const mes = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1))
      .toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" });
    expect(screen.getByText(new RegExp(`Spend of ${mes}`, "iu"))).toBeInTheDocument();
  });
});

describe("o card diz a verdade sobre a PARADA", () => {
  it("no modo bloquear já vigente, promete a fila humana E o caminho de volta", () => {
    montar(
      estado({
        enforcement_mode: "bloquear",
        enforcement_effective_at: "2026-01-01T00:00:00.000Z",
      }),
    );
    const frase = screen.getByText(/The AI stops responding when it reaches/);
    expect(frase.textContent ?? "").toMatch(/When that happens, ongoing conversations go to the human support queue and return to automatic mode one by one, from each conversation's header\./iu);
    expect(
      frase.textContent ?? "",
      "sem o caminho de volta, quem lê acha que aumentar o limite religa as conversas paradas",
    ).toMatch(/one by one/iu);
  });

  it("a faixa do kill switch aparece quando a instalação afrouxa a proteção", () => {
    montar(estado({ enforcement_mode: "bloquear", enforcement_env: "off" }));
    const faixa = screen.getByText(/Spend protection is off in this installation\./iu);
    expect(faixa.textContent ?? "").toMatch(/Whatever is chosen here won't take effect until someone turns it back on in Optional features › Behavior, in Admin\./iu);
    expect(
      faixa.textContent ?? "",
      "sem o destino, a pessoa sabe que o controle não vale e não sabe onde religar",
    ).toMatch(/Behavior/u);
  });

  it("no modo só-avisar, a faixa diz que a IA continua respondendo — e onde foi escolhido", () => {
    montar(estado({ enforcement_mode: "bloquear", enforcement_env: "avisar" }));
    const faixa = screen.getByText(/In this installation the protection only warns:/iu);
    expect(faixa.textContent ?? "").toMatch(/even with "Stop the AI" chosen, it will keep responding\./iu);
    expect(faixa.textContent ?? "").toMatch(/Behavior/u);
  });
});
