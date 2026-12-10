import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const definir = vi.fn();
vi.mock("@/app/actions/settings/setCustomerFromAppointment", () => ({
  setCustomerFromAppointment: (...a: unknown[]) => definir(...a),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { CustomerFromAppointment } from "./CustomerFromAppointment";

const corpo = (n: {
  ganharam: number;
  clientes: number;
  perderam?: number;
  soCancelados?: number;
}) => ({
  ok: true,
  ligado: true,
  mudou: true,
  ganharam_etiqueta: n.ganharam,
  perderam_etiqueta: n.perderam ?? 0,
  clientes: n.clientes,
  com_agendamento_que_nao_conta: n.soCancelados ?? 0,
});

async function ligarCom(resposta: ReturnType<typeof corpo>) {
  definir.mockResolvedValue(resposta);
  const user = userEvent.setup();
  render(<CustomerFromAppointment ligadoInicial={false} podeLigar />);
  await user.click(screen.getByTestId("cliente-pela-agenda-interruptor"));
  await user.click(screen.getByTestId("cliente-pela-agenda-confirmar"));
  return screen.findByTestId("cliente-pela-agenda-resultado");
}

beforeEach(() => {
  definir.mockReset();
});

describe("ClientePelaAgenda", () => {
  it("a non-admin sees the switch disabled and the reason", () => {
    render(<CustomerFromAppointment ligadoInicial={false} podeLigar={false} />);
    expect(screen.getByTestId("cliente-pela-agenda-interruptor")).toBeDisabled();
    expect(screen.getByText("Only an administrator can change this rule.")).toBeInTheDocument();
  });

  it("when disabled, explains what happens while disabled", () => {
    render(<CustomerFromAppointment ligadoInicial={false} podeLigar />);
    expect(screen.getByTestId("cliente-pela-agenda-estado")).toHaveTextContent(/^Off:/);
  });

  it("enabling opens the dialog, and canceling does not call the action", async () => {
    const user = userEvent.setup();
    render(<CustomerFromAppointment ligadoInicial={false} podeLigar />);

    await user.click(screen.getByTestId("cliente-pela-agenda-interruptor"));
    expect(screen.getByText("Turn on clients by calendar?")).toBeInTheDocument();
    expect(
      screen.getByText(/Turning it off later doesn't remove the tag from anyone\./),
    ).toBeInTheDocument();
    // Religar TIRA etiqueta, e isso tem de estar escrito antes de confirmar.
    expect(
      screen.getByText(/If the rule was already on, anyone left without an appointment that counts loses the tag the system had added\./),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(definir).not.toHaveBeenCalled();
    expect(screen.getByTestId("cliente-pela-agenda-interruptor")).toHaveAttribute("aria-checked", "false");
  });

  it("confirmation shows how many contacts received the tag, from the action body", async () => {
    definir.mockResolvedValue(corpo({ ganharam: 3, clientes: 3 }));
    const user = userEvent.setup();
    render(<CustomerFromAppointment ligadoInicial={false} podeLigar />);

    await user.click(screen.getByTestId("cliente-pela-agenda-interruptor"));
    await user.click(screen.getByTestId("cliente-pela-agenda-confirmar"));

    await waitFor(() =>
      expect(screen.getByTestId("cliente-pela-agenda-resultado")).toHaveTextContent(
        "3 contacts got the “client” tag.",
      ),
    );
    expect(definir).toHaveBeenCalledWith(true);
    expect(screen.getByTestId("cliente-pela-agenda-interruptor")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("cliente-pela-agenda-estado")).toHaveTextContent(/^On:/);
  });

  it("no contacts with appointments: says future bookings will receive the tag", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 0 }));
    await waitFor(() =>
      expect(resultado).toHaveTextContent(
        "No contact had an appointment yet. Anyone who books one from now on gets the tag.",
      ),
    );
  });

  it("the calendar has only cancellations: does NOT say nobody had an appointment", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 0, soCancelados: 1 }));
    expect(resultado).toHaveTextContent(
      "No contact became a client: the existing appointments are canceled or marked as no-show.",
    );
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
  });

  it("reenabling with nothing new and existing customers reports how many already were customers, NEVER that nobody had an appointment", async () => {
    // O corpo medido na sonda P5 da revisão: desligar e religar sem mudança.
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 2 }));
    expect(resultado).toHaveTextContent("No new contact got the tag: 2 contacts were already clients.");
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
  });

  it("enabling with one customer already manually tagged: the singular", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 1 }));
    expect(resultado).toHaveTextContent("No new contact got the tag: 1 contact was already a client.");
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
  });

  it("reenabling after the only customer lost appointments reports the loss in singular, not that nobody had an appointment", async () => {
    // O corpo da sonda P6: o único horário cancelado com a regra desligada.
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 0, perderam: 1 }));
    expect(resultado).toHaveTextContent("No contact got the tag.");
    expect(resultado).toHaveTextContent(/1 contact lost the “client” tag:/);
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
    expect(resultado).not.toHaveTextContent(/1 contatos/);
  });

  it("reenabling also reports who lost the tag, in plural", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 1, clientes: 4, perderam: 2 }));
    expect(resultado).toHaveTextContent("1 contact got the “client” tag.");
    expect(resultado).toHaveTextContent(/ contacts lost the “client” tag:/);
  });

  it("disabling requests no confirmation, and database rejection appears translated", async () => {
    definir.mockResolvedValue({ ok: false, erro: "mfa" });
    const user = userEvent.setup();
    render(<CustomerFromAppointment ligadoInicial podeLigar />);

    await user.click(screen.getByTestId("cliente-pela-agenda-interruptor"));

    expect(definir).toHaveBeenCalledWith(false);
    expect(await screen.findByRole("alert")).toHaveTextContent("Confirm two-step verification.");
    expect(screen.getByTestId("cliente-pela-agenda-interruptor")).toHaveAttribute("aria-checked", "true");
  });
});
