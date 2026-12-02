import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CartaoDaConexaoGoogle } from "@/app/app/agenda/_components/CartaoDaConexaoGoogle";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

describe("google connection card", () => {
  it("with account connected: shows the account AND offers to disconnect", () => {
    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada="ana@clinica.com.br" />);
    expect(screen.getByTestId("google-conectado")).toBeTruthy();
    expect(screen.getByText("ana@clinica.com.br")).toBeTruthy();
    expect(
      screen.getByTestId("desconectar-google"),
      "conectar sem poder desconectar deixa o refresh token da conta pessoal no " +
        "banco sem via de produto que o apague",
    ).toBeTruthy();
  });

  it("...and the CONNECT button disappears — otherwise the second connection is a click", () => {
    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada="ana@clinica.com.br" />);
    expect(screen.queryByTestId("conectar-google")).toBeNull();
  });

  it("no account: offers to connect and does NOT offer to disconnect", () => {


    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada={null} />);
    expect(screen.getByTestId("conectar-google")).toBeTruthy();
    expect(screen.queryByTestId("desconectar-google")).toBeNull();
    expect(screen.queryByTestId("google-conectado")).toBeNull();
  });

  it("...and that button points to the outbound route — the thread that no test held", () => {
    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada={null} />);
    expect(screen.getByTestId("conectar-google").getAttribute("href")).toBe(
      "/api/v1/agenda/google/connect",
    );
  });

  it("without credentials: says the RETURN ADDRESS to register, and you can copy", () => {
    render(
      <CartaoDaConexaoGoogle
        configurado={false}
        falta={["GOOGLE_CALENDAR_CLIENT_ID"]}
        enderecoDeRetorno="https://crm.exemplo/api/v1/agenda/google/callback"
      />,
    );
    const target = screen.getByTestId("endereco-de-retorno");
    expect(
      target.textContent,
      "a tela precisa dizer o endereço COMPLETO, com o caminho do callback — " +
        "só a origem é o palpite que o Google recusa",
    ).toBe("https://crm.exemplo/api/v1/agenda/google/callback");
    expect(
      target.className,
      "sem `select-all` a pessoa copia com o mouse e leva espaço junto",
    ).toContain("select-all");
  });

  it("...and does not show any address when the installation is ALREADY configured", () => {


    render(
      <CartaoDaConexaoGoogle
        configurado
        falta={[]}
        contaConectada="ana@clinica.com.br"
        enderecoDeRetorno="https://crm.exemplo/api/v1/agenda/google/callback"
      />,
    );
    expect(screen.queryByTestId("endereco-de-retorno")).toBeNull();
  });

  it("without installation credentials: neither, and says what is missing", () => {
    render(
      <CartaoDaConexaoGoogle
        configurado={false}
        falta={["GOOGLE_CALENDAR_CLIENT_ID"]}
        contaConectada="ana@clinica.com.br"
      />,
    );


    expect(screen.getByTestId("google-nao-configurado")).toBeTruthy();
    expect(screen.getByTestId("o-que-falta").textContent).toContain("GOOGLE_CALENDAR_CLIENT_ID");
    expect(screen.queryByTestId("desconectar-google")).toBeNull();
  });
});
