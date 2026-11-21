import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const definir = vi.fn();
vi.mock("@/app/actions/settings/definirClientePelaAgenda", () => ({
  definirClientePelaAgenda: (...a: unknown[]) => definir(...a),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

import { ClientePelaAgenda } from "./ClientePelaAgenda";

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
  render(<ClientePelaAgenda ligadoInicial={false} podeLigar />);
  await user.click(screen.getByTestId("cliente-pela-agenda-interruptor"));
  await user.click(screen.getByTestId("cliente-pela-agenda-confirmar"));
  return screen.findByTestId("cliente-pela-agenda-resultado");
}

beforeEach(() => {
  definir.mockReset();
});

describe("ClientePelaAgenda", () => {
  it("quem não é admin vê o interruptor desabilitado e a razão", () => {
    render(<ClientePelaAgenda ligadoInicial={false} podeLigar={false} />);
    expect(screen.getByTestId("cliente-pela-agenda-interruptor")).toBeDisabled();
    expect(screen.getByText("Only an administrator can change this rule.")).toBeInTheDocument();
  });

  it("desligada diz o que acontece desligada", () => {
    render(<ClientePelaAgenda ligadoInicial={false} podeLigar />);
    expect(screen.getByTestId("cliente-pela-agenda-estado")).toHaveTextContent(/^Off:/);
  });

  it("ligar abre o diálogo, e cancelar não chama a action", async () => {
    const user = userEvent.setup();
    render(<ClientePelaAgenda ligadoInicial={false} podeLigar />);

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

  it("confirmar mostra quantos contatos ganharam a etiqueta, a partir do corpo da action", async () => {
    definir.mockResolvedValue(corpo({ ganharam: 3, clientes: 3 }));
    const user = userEvent.setup();
    render(<ClientePelaAgenda ligadoInicial={false} podeLigar />);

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

  it("nenhum contato com horário: diz que quem marcar daqui em diante ganha", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 0 }));
    await waitFor(() =>
      expect(resultado).toHaveTextContent(
        "No contact had an appointment yet. Anyone who books one from now on gets the tag.",
      ),
    );
  });

  it("a agenda só tem cancelamento: NÃO diz que ninguém tinha horário marcado", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 0, soCancelados: 1 }));
    expect(resultado).toHaveTextContent(
      "No contact became a client: the existing appointments are canceled or marked as no-show.",
    );
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
  });

  it("religar sem nada novo, com clientes: diz quantos já eram, e NUNCA que ninguém tinha horário", async () => {
    // O corpo medido na sonda P5 da revisão: desligar e religar sem mudança.
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 2 }));
    expect(resultado).toHaveTextContent("No new contact got the tag: 2 contacts were already clients.");
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
  });

  it("ligar com um cliente que já tinha a etiqueta à mão: o singular", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 1 }));
    expect(resultado).toHaveTextContent("No new contact got the tag: 1 contact was already a client.");
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
  });

  it("religar quando o único cliente perdeu os horários: diz a perda, no singular, e não que ninguém tinha horário", async () => {
    // O corpo da sonda P6: o único horário cancelado com a regra desligada.
    const resultado = await ligarCom(corpo({ ganharam: 0, clientes: 0, perderam: 1 }));
    expect(resultado).toHaveTextContent("No contact got the tag.");
    expect(resultado).toHaveTextContent(/1 contact lost the “client” tag:/);
    expect(resultado).not.toHaveTextContent(/Nenhum contato tinha horário/);
    expect(resultado).not.toHaveTextContent(/1 contatos/);
  });

  it("religar diz também quem perdeu a etiqueta, no plural", async () => {
    const resultado = await ligarCom(corpo({ ganharam: 1, clientes: 4, perderam: 2 }));
    expect(resultado).toHaveTextContent("1 contact got the “client” tag.");
    expect(resultado).toHaveTextContent(/ contacts lost the “client” tag:/);
  });

  it("desligar não pede confirmação, e a recusa do banco aparece traduzida", async () => {
    definir.mockResolvedValue({ ok: false, erro: "mfa" });
    const user = userEvent.setup();
    render(<ClientePelaAgenda ligadoInicial podeLigar />);

    await user.click(screen.getByTestId("cliente-pela-agenda-interruptor"));

    expect(definir).toHaveBeenCalledWith(false);
    expect(await screen.findByRole("alert")).toHaveTextContent("Confirm two-step verification.");
    expect(screen.getByTestId("cliente-pela-agenda-interruptor")).toHaveAttribute("aria-checked", "true");
  });
});
