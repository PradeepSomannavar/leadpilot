import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { FaixaDaCobranca } from "@/components/cobranca/FaixaDaCobranca";

afterEach(cleanup);

const delay = (link: string) => ({ tipo: "atraso" as const, desde: "2026-10-01T12:00:00Z", link });

describe("FaixaDaCobranca — the payment link only becomes an href if it is https", () => {
  it("⭐ Valid https: button points to the invoice", () => {
    render(<FaixaDaCobranca faixa={delay("https://invoice.example.com/i/x")} />);
    expect(screen.getByRole("link", { name: "Pay now" }).getAttribute("href")).toBe("https://invoice.example.com/i/x");
  });

  it("⭐ javascript: never becomes href; falls into the plan panel", () => {
    render(<FaixaDaCobranca faixa={delay("javascript:alert(1)")} />);
    expect(screen.getByRole("link", { name: "Pay now" }).getAttribute("href")).toBe("/app/settings/billing");
  });
});

describe("FaixaDaCobranca — the date is in the company's time zone, not the server's time zone", () => {

  const end = { tipo: "cancelamento" as const, ate: "2026-11-10T02:59:59Z" };
  it("⭐ 02:59:59Z on 10/11 is 09/11 in São Paulo, same as the panel", () => {
    render(<FaixaDaCobranca faixa={end} fuso="America/Sao_Paulo" />);
    expect(screen.getByText("Your subscription ends on 11/09.")).toBeTruthy();
  });
  it("no time zone falls into São Paulo (not the server's UTC)", () => {
    render(<FaixaDaCobranca faixa={end} />);
    expect(screen.getByText("Your subscription ends on 11/09.")).toBeTruthy();
  });
});
