import { readFileSync } from "node:fs";

import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HistoricoDaAgenda, type AbaDoHistorico } from "@/components/agenda/HistoricoDaAgenda";
import { PESSOAS } from "@/components/agenda/dados-de-mentira";

import type { Agendamento, SituacaoDoAgendamento } from "@/components/agenda/tipos";

afterEach(cleanup);


const NOW = new Date("2026-08-26T14:37:00.000Z");

function instante(minutes: number): string {
  return new Date(NOW.getTime() + minutes * 60_000).toISOString();
}

function ag(id: string, status: SituacaoDoAgendamento, startsInMinutes = 120): Agendamento {
  return {
    id,
    titulo: "Consultation",
    quemSeraAtendido: `Paciente ${id}`,
    responsavelId: "ana",
    comeca: instante(startsInMinutes),
    termina: instante(startsInMinutes + 30),
    tipo: "Consultation",
    origem: "mcp",
    situacao: status,
  };
}

function build(appointments: Agendamento[], onConfirm?: (id: string) => void) {
  return render(
    <HistoricoDaAgenda
      agendamentos={appointments}
      pessoas={PESSOAS}
      agora={NOW}
      fuso="America/Sao_Paulo"
      {...(onConfirm ? { onConfirmar: onConfirm } : {})}
    />,
  );
}


function open(tab: AbaDoHistorico) {
  fireEvent.click(screen.getByTestId(`aba-${tab}`));
}

describe("confirm a time request on the screen", () => {
  it("the Waiting tab offers Confirm, and the click delivers the id of that line", () => {
    const confirmed = vi.fn();
    build([ag("pedido", "pending")], confirmed);

    open("aguardando");
    const button = screen.getByTestId("confirmar-pedido");
    expect(
      button,
      "botão cinza é o mesmo que botão ausente para quem precisa aprovar",
    ).not.toBeDisabled();

    fireEvent.click(button);
    expect(confirmed).toHaveBeenCalledWith("pedido");
    expect(confirmed, "um clique, uma confirmação").toHaveBeenCalledTimes(1);
  });

  it("without a writer connected, the button appears DISABLED instead of lying", () => {


    build([ag("pedido", "pending")]);
    open("aguardando");
    expect(screen.getByTestId("confirmar-pedido")).toBeDisabled();
  });

  it("the other tabs DO NOT offer Confirm", () => {
    build(
      [ag("futuro", "confirmed"), ag("cancelado", "cancelled"), ag("ja-foi", "confirmed", -120)],
      vi.fn(),
    );

    for (const [tab, id] of [
      ["proximos", "futuro"],
      ["cancelados", "cancelado"],
      ["passados", "ja-foi"],
    ] as const) {
      open(tab);
      expect(
        screen.getByTestId(`linha-${id}`),
        "controle: a linha tem que estar nesta aba",
      ).toBeTruthy();
      expect(
        screen.queryByTestId(`confirmar-${id}`),
        `a aba ${tab} não pode oferecer Confirmar`,
      ).toBeNull();
    }
  });
});

describe("the page links the button to the right PATCH", () => {
  const source = readFileSync("app/app/agenda/_client.tsx", "utf8");

  it("onConfirm sends status confirmed with the line revision", () => {
    const start = source.indexOf("onConfirmar={(id)");
    expect(start, "a página parou de ligar o botão — ele volta a nascer cinza").toBeGreaterThan(
      -1,
    );
    const block = source.slice(start, source.indexOf("onRealizado={", start));
    expect(block).toContain('status: "confirmed"');
    expect(block, "PATCH sem revision perde a corrida com quem mexeu na linha").toContain(
      "revision",
    );
  });

  it("the detail panel also confirms, and only when the order is pending", () => {
    const detalhe = readFileSync("components/agenda/DetalheDoCompromisso.tsx", "utf8");
    expect(detalhe).toContain('decide({ status: "confirmed" })');
    expect(
      detalhe,
      "oferecer Confirmar fora de `pending` é ressuscitar cancelado e reconfirmar confirmado",
    ).toContain('a.status === "pending" ?');
  });
});
