import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AVISO_MEET_ABERTO, MeetComAcessoAberto } from "@/components/agenda/MeetComAcessoAberto";


const setValue = vi.hoisted(() => vi.fn());

vi.mock("@/app/actions/settings/definirMeetAberto", () => ({
  definirMeetAberto: (...args: unknown[]) => setValue(...args),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

afterEach(() => {
  cleanup();
  setValue.mockReset();
});

describe("the 'Google Meet with open access' option in the settings screen", () => {
  it("exists and WRITE: the switch calls the action with the new value and the state comes from the body", async () => {
    setValue.mockResolvedValue({ ok: true, ligado: true, mudou: true });
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar />);

    const switchValue = screen.getByTestId("meet-acesso-aberto-interruptor");
    expect(switchValue, "a opção não está na tela").toHaveAttribute("aria-checked", "false");

    fireEvent.click(switchValue);

    expect(setValue, "o clique não foi para a action").toHaveBeenCalledWith(true);


    await waitFor(() => expect(switchValue).toHaveAttribute("aria-checked", "true"));

    await waitFor(() => expect(switchValue).toBeEnabled());

    fireEvent.click(switchValue);
    await waitFor(() => expect(setValue).toHaveBeenCalledWith(false));
  });

  it("the risk warning appears NEXT to the option — same section, next to the switch", () => {
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar />);

    const notice = screen.getByTestId("meet-acesso-aberto-aviso");
    expect(notice).toHaveTextContent(AVISO_MEET_ABERTO);



    const card = notice.closest("section");
    expect(card, "o aviso saiu do cartão da opção").not.toBeNull();
    expect(card).toContainElement(screen.getByTestId("meet-acesso-aberto-interruptor"));
    expect(card).toContainElement(screen.getByTestId("meet-acesso-aberto"));
  });

  it("Anyone who has already connected Google reads, on the same card, that the option is only valid after reconnecting", () => {
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar />);



    const phrase = screen.getByTestId("meet-acesso-aberto-reconectar");
    expect(phrase).toHaveTextContent("If Google Calendar was already connected, the option only takes effect after you reconnect it:");
    expect(phrase.closest("section")).toContainElement(screen.getByTestId("meet-acesso-aberto-interruptor"));
  });

  it("without permission: the switch doesn't move and the screen says why (control)", () => {
    render(<MeetComAcessoAberto ligadoInicial={false} podeMudar={false} />);

    expect(screen.getByTestId("meet-acesso-aberto-interruptor")).toBeDisabled();
    expect(screen.getByText("Only a manager or administrator can change this rule.")).toBeTruthy();
    expect(setValue).not.toHaveBeenCalled();
  });

  it("the option is ON on the Settings screen › Schedule types", () => {
    const client = readFileSync(
      join(__dirname, "..", "..", "app", "app", "settings", "tenant", "agenda", "_client.tsx"),
      "utf8",
    );
    expect(client, "_client.tsx deixou de renderizar o cartão da opção").toMatch(
      /<MeetComAcessoAberto[\s\S]*?ligadoInicial=\{meetAbertoLigado\}[\s\S]*?podeMudar=\{podeMudarMeetAberto\}/,
    );

    const page = readFileSync(
      join(__dirname, "..", "..", "app", "app", "settings", "tenant", "agenda", "page.tsx"),
      "utf8",
    );
    expect(page, "page.tsx deixou de ler a chave do banco").toContain(
      "meetAbertoLigado={meetAbertoLigado(org?.settings)}",
    );
  });

  it("the action refuses: the error phrase appears and the state does NOT change", async () => {
    setValue.mockResolvedValue({ ok: false, erro: "mfa" });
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
