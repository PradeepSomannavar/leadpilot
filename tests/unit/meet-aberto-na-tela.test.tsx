import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AVISO_MEET_ABERTO, MeetComAcessoAberto } from "@/components/agenda/MeetComAcessoAberto";

/** O espião tem de nascer ANTES dos mocks: `vi.mock` é içado para o topo. */
const definir = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions/settings/definirMeetAberto", () => ({
  definirMeetAberto: (...args: unknown[]) => definir(...args),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

afterEach(() => {
  cleanup();
  definir.mockReset();
});

describe("a opção 'Google Meet com acesso aberto' na tela de configurações", () => {
  it("existe e GRAVA: o interruptor chama a action com o valor novo e o estado vem do corpo", async () => {
    definir.mockResolvedValue({ ok: true, ligado: true, mudou: true });
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar />);

    const interruptor = screen.getByTestId("meet-acesso-aberto-interruptor");
    expect(interruptor, "a opção não está na tela").toHaveAttribute("aria-checked", "false");

    fireEvent.click(interruptor);

    expect(definir, "o clique não foi para a action").toHaveBeenCalledWith(true);
    // O estado vem da RESPOSTA (`ligado` do banco), não do clique — é o que
    // a action devolve quando o banco recusou.
    await waitFor(() => expect(interruptor).toHaveAttribute("aria-checked", "true"));
    // O estado chega antes de a transição acabar: clicar ainda desabilitado é ignorado.
    await waitFor(() => expect(interruptor).toBeEnabled());

    fireEvent.click(interruptor);
    await waitFor(() => expect(definir).toHaveBeenCalledWith(false));
  });

  it("o aviso de risco aparece JUNTO da opção — mesmo section, encostado no interruptor", () => {
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar />);

    const aviso = screen.getByTestId("meet-acesso-aberto-aviso");
    expect(aviso).toHaveTextContent(AVISO_MEET_ABERTO);

    // "Junto" medido, não impresso: o aviso e o interruptor estão no MESMO
    // cartão da tela, um logo após o outro. Um aviso em outra tela não conta.
    const cartao = aviso.closest("section");
    expect(cartao, "o aviso saiu do cartão da opção").not.toBeNull();
    expect(cartao).toContainElement(screen.getByTestId("meet-acesso-aberto-interruptor"));
    expect(cartao).toContainElement(screen.getByTestId("meet-acesso-aberto"));
  });

  it("quem já conectou o Google lê, no mesmo cartão, que a opção só vale depois de reconectar", () => {
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar />);

    // O escopo do espaço aberto só entra no consentimento: sem esta frase, quem
    // conectou antes liga a opção e o Meet continua nascendo fechado, calado.
    const frase = screen.getByTestId("meet-acesso-aberto-reconectar");
    expect(frase).toHaveTextContent("If Google Calendar was already connected, the option only takes effect after you reconnect it:");
    expect(frase.closest("section")).toContainElement(screen.getByTestId("meet-acesso-aberto-interruptor"));
  });

  it("sem permissão: o interruptor não mexe e a tela diz por quê (controle)", () => {
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar={false} />);

    expect(screen.getByTestId("meet-acesso-aberto-interruptor")).toBeDisabled();
    expect(screen.getByText("Only a manager or administrator can change this rule.")).toBeTruthy();
    expect(definir).not.toHaveBeenCalled();
  });

  it("a opção está LIGADA na tela de Configurações › Tipos de agendamento", () => {
    const client = readFileSync(
      join(__dirname, "..", "..", "app", "app", "settings", "tenant", "agenda", "_client.tsx"),
      "utf8",
    );
    expect(client, "_client.tsx deixou de renderizar o cartão da opção").toMatch(
      /<MeetComAcessoAberto[\s\S]*?ligadoInicial=\{meetAbertoLigado\}[\s\S]*?podeMudar=\{podeMudarMeetAberto\}/,
    );

    const pagina = readFileSync(
      join(__dirname, "..", "..", "app", "app", "settings", "tenant", "agenda", "page.tsx"),
      "utf8",
    );
    expect(pagina, "page.tsx deixou de ler a chave do banco").toContain(
      "meetAbertoLigado={meetAbertoLigado(org?.settings)}",
    );
  });

  it("a action recusa: a frase do erro aparece e o estado NÃO muda", async () => {
    definir.mockResolvedValue({ ok: false, erro: "mfa" });
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar />);

    fireEvent.click(screen.getByTestId("meet-acesso-aberto-interruptor"));

    await waitFor(() =>
      expect(screen.getByTestId("meet-acesso-aberto-erro")).toHaveTextContent(
        "Confirm two-step verification.",
      ),
    );
    expect(screen.getByTestId("meet-acesso-aberto-interruptor")).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });
});
