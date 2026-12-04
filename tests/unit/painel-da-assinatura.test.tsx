import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { PainelDaAssinatura } from "@/components/cobranca/PainelDaAssinatura";
import type { DashboardData } from "@/lib/cobranca/painel";

afterEach(cleanup);

const PLAN = { id: "plano-a", nome: "Básico", preco_cents: 4990, moeda: "BRL", intervalo: "mes", max_assentos: 1, max_canais: null, teto_ia_usd_cents: 500 };
const SIGNATURE_IN_TEST: NonNullable<DashboardData["assinatura"]> = {
  estado: "trial", trial_ate: "2026-10-10T12:00:00Z", prazo_extra_ate: null, proximo_vencimento: null, vencida_desde: null,
  cancela_no_fim: false, modo: null, provedor: null, link_de_pagamento: null, assinaturas_vivas: 0, plano_agendado: null,
  periodo_pago_desde: null, troca_pagamento_url: null, troca_status: null, pagamento_inicial_pendente: false,
};
const IN_TEST: DashboardData = {
  assinatura: SIGNATURE_IN_TEST,
  plano: PLAN,
  uso: { assentos: 1, canais: 2 },
  gastoIaUsdCents: 120,
  planosParaTroca: [],
  fuso: null,
  checkout: { provedor: null, documentoDoCadastro: null },
};

describe("PainelDaAssinatura", () => {
  it("exempt: says you don’t pay and have no limits", () => {
    render(<PainelDaAssinatura dados={{ ...IN_TEST, assinatura: null, plano: null }} idioma="en" />);
    expect(screen.getByText("Your company has no billing plan: it doesn't pay and has no limits.")).toBeTruthy();
  });

  it("under test: the plan, test end date, and usage against limits", () => {
    const { container } = render(<PainelDaAssinatura dados={IN_TEST} idioma="en" />);
    expect(screen.getByRole("heading").textContent).toContain("Básico");
    expect(screen.getByText(/^Free trial until/)).toBeTruthy();
    expect(container.querySelector('[data-uso="assentos"]')?.textContent).toBe("1 of 1");
    expect(container.querySelector('[data-uso="canais"]')?.textContent).toBe("2 · no limit");
    expect(container.querySelector('[data-uso="ia"]')?.textContent).toContain("$");
  });

  it("first outstanding payment is separate from renewal delay", () => {
    render(<PainelDaAssinatura dados={{ ...IN_TEST, assinatura: { ...SIGNATURE_IN_TEST, estado: "em_atraso", pagamento_inicial_pendente: true } }} idioma="en" />);
    expect(screen.getByText("Awaiting the first payment. Access will be granted after confirmation.")).toBeTruthy();
    expect(screen.queryByText(/^Overdue since/)).toBeNull();
  });

  it("up to date: the status label, no test date", () => {
    render(<PainelDaAssinatura dados={{ ...IN_TEST, assinatura: { ...SIGNATURE_IN_TEST, estado: "ativa", trial_ate: null } }} idioma="en" />);
    expect(screen.getByText("Up to date")).toBeTruthy();
    expect(screen.queryByText(/Free trial until/)).toBeNull();
  });


  it("the change of day is that of the company: 11pm in São Paulo (02am UTC) continues on the same day", () => {
    const data = { ...IN_TEST, assinatura: { ...SIGNATURE_IN_TEST, trial_ate: "2026-10-11T02:00:00Z" } };
    const { unmount } = render(<PainelDaAssinatura dados={data} idioma="en" />);
    expect(screen.getByText(/^Free trial until 10\/10\/26/)).toBeTruthy();
    unmount();

    render(<PainelDaAssinatura dados={{ ...data, fuso: "Marte/Olimpo" }} idioma="en" />);
    expect(screen.getByText(/^Free trial until 10\/10\/26/)).toBeTruthy();
  });
});
