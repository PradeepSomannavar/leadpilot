import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CartaoDaConexaoGoogle } from "@/app/app/agenda/_components/CartaoDaConexaoGoogle";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

describe("cartão da conexão do Google", () => {
  it("com conta conectada: mostra a conta E oferece desconectar", () => {
    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada="ana@clinica.com.br" />);
    expect(screen.getByTestId("google-conectado")).toBeTruthy();
    expect(screen.getByText("ana@clinica.com.br")).toBeTruthy();
    expect(
      screen.getByTestId("desconectar-google"),
      "conectar sem poder desconectar deixa o refresh token da conta pessoal no " +
        "banco sem via de produto que o apague",
    ).toBeTruthy();
  });

  it("...e o botão de CONECTAR some — senão a segunda conexão é um clique", () => {
    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada="ana@clinica.com.br" />);
    expect(screen.queryByTestId("conectar-google")).toBeNull();
  });

  it("sem conta: oferece conectar e NÃO oferece desconectar", () => {
    // O outro lado do par. Sem ele, um `contaConectada` cravado como verdadeiro
    // passaria nos dois casos acima e ninguém veria.
    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada={null} />);
    expect(screen.getByTestId("conectar-google")).toBeTruthy();
    expect(screen.queryByTestId("desconectar-google")).toBeNull();
    expect(screen.queryByTestId("google-conectado")).toBeNull();
  });

  it("...e esse botão aponta para a rota de ida — o fio que nenhum teste segurava", () => {
    render(<CartaoDaConexaoGoogle configurado falta={[]} contaConectada={null} />);
    expect(screen.getByTestId("conectar-google").getAttribute("href")).toBe(
      "/api/v1/agenda/google/connect",
    );
  });

  it("sem credenciais: diz o ENDEREÇO DE RETORNO a registrar, e dá para copiar", () => {
    render(
      <CartaoDaConexaoGoogle
        configurado={false}
        falta={["GOOGLE_CALENDAR_CLIENT_ID"]}
        enderecoDeRetorno="https://crm.exemplo/api/v1/agenda/google/callback"
      />,
    );
    const alvo = screen.getByTestId("endereco-de-retorno");
    expect(
      alvo.textContent,
      "a tela precisa dizer o endereço COMPLETO, com o caminho do callback — " +
        "só a origem é o palpite que o Google recusa",
    ).toBe("https://crm.exemplo/api/v1/agenda/google/callback");
    expect(
      alvo.className,
      "sem `select-all` a pessoa copia com o mouse e leva espaço junto",
    ).toContain("select-all");
  });

  it("...e não mostra endereço nenhum quando a instalação JÁ está configurada", () => {
    // O par: um bloco que aparece sempre viraria ruído na tela de quem já
    // resolveu, e ruído compete com o que importa (invariante 5 do Sistema Vivo).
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

  it("sem as credenciais da instalação: nenhum dos dois, e diz o que falta", () => {
    render(
      <CartaoDaConexaoGoogle
        configurado={false}
        falta={["GOOGLE_CALENDAR_CLIENT_ID"]}
        contaConectada="ana@clinica.com.br"
      />,
    );
    // A ordem dos ramos importa: quem não configurou a instalação não pode ver
    // "desconectar" só porque há linha no banco.
    expect(screen.getByTestId("google-nao-configurado")).toBeTruthy();
    expect(screen.getByTestId("o-que-falta").textContent).toContain("GOOGLE_CALENDAR_CLIENT_ID");
    expect(screen.queryByTestId("desconectar-google")).toBeNull();
  });
});
