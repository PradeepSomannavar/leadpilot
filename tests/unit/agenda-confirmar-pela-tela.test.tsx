import { readFileSync } from "node:fs";

import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HistoricoDaAgenda, type AbaDoHistorico } from "@/components/agenda/HistoricoDaAgenda";
import { PESSOAS } from "@/components/agenda/dados-de-mentira";

import type { Agendamento, SituacaoDoAgendamento } from "@/components/agenda/tipos";

afterEach(cleanup);

/** Quarta-feira, 14h37 — o mesmo instante fixo do teste irmão da repartição. */
const AGORA = new Date("2026-08-26T14:37:00.000Z");

function instante(minutos: number): string {
  return new Date(AGORA.getTime() + minutos * 60_000).toISOString();
}

function ag(id: string, situacao: SituacaoDoAgendamento, comecaEmMinutos = 120): Agendamento {
  return {
    id,
    titulo: "Consultation",
    quemSeraAtendido: `Paciente ${id}`,
    responsavelId: "ana",
    comeca: instante(comecaEmMinutos),
    termina: instante(comecaEmMinutos + 30),
    tipo: "Consultation",
    origem: "mcp",
    situacao,
  };
}

function montar(agendamentos: Agendamento[], onConfirmar?: (id: string) => void) {
  return render(
    <HistoricoDaAgenda
      agendamentos={agendamentos}
      pessoas={PESSOAS}
      agora={AGORA}
      fuso="America/Sao_Paulo"
      {...(onConfirmar ? { onConfirmar } : {})}
    />,
  );
}

/** Abre a aba antes de procurar: só a ativa desenha lista. */
function abrir(aba: AbaDoHistorico) {
  fireEvent.click(screen.getByTestId(`aba-${aba}`));
}

describe("confirmar um pedido de horário pela tela", () => {
  it("a aba Aguardando oferece Confirmar, e o clique entrega o id daquela linha", () => {
    const confirmou = vi.fn();
    montar([ag("pedido", "pending")], confirmou);

    abrir("aguardando");
    const botao = screen.getByTestId("confirmar-pedido");
    expect(
      botao,
      "botão cinza é o mesmo que botão ausente para quem precisa aprovar",
    ).not.toBeDisabled();

    fireEvent.click(botao);
    expect(confirmou).toHaveBeenCalledWith("pedido");
    expect(confirmou, "um clique, uma confirmação").toHaveBeenCalledTimes(1);
  });

  it("sem escritor ligado, o botão nasce DESABILITADO em vez de mentir", () => {
    // O molde de `onRealizado`/`onFaltou`: a tela que não recebeu o handler não
    // pode aceitar o clique e não fazer nada.
    montar([ag("pedido", "pending")]);
    abrir("aguardando");
    expect(screen.getByTestId("confirmar-pedido")).toBeDisabled();
  });

  it("as outras abas NÃO oferecem Confirmar", () => {
    montar(
      [ag("futuro", "confirmed"), ag("cancelado", "cancelled"), ag("ja-foi", "confirmed", -120)],
      vi.fn(),
    );

    for (const [aba, id] of [
      ["proximos", "futuro"],
      ["cancelados", "cancelado"],
      ["passados", "ja-foi"],
    ] as const) {
      abrir(aba);
      expect(
        screen.getByTestId(`linha-${id}`),
        "controle: a linha tem que estar nesta aba",
      ).toBeTruthy();
      expect(
        screen.queryByTestId(`confirmar-${id}`),
        `a aba ${aba} não pode oferecer Confirmar`,
      ).toBeNull();
    }
  });
});

describe("a página liga o botão ao PATCH certo", () => {
  const fonte = readFileSync("app/app/agenda/_client.tsx", "utf8");

  it("onConfirmar manda status confirmed com a revision da linha", () => {
    const inicio = fonte.indexOf("onConfirmar={(id)");
    expect(inicio, "a página parou de ligar o botão — ele volta a nascer cinza").toBeGreaterThan(
      -1,
    );
    const bloco = fonte.slice(inicio, fonte.indexOf("onRealizado={", inicio));
    expect(bloco).toContain('status: "confirmed"');
    expect(bloco, "PATCH sem revision perde a corrida com quem mexeu na linha").toContain(
      "revision",
    );
  });

  it("o painel de detalhe também confirma, e só quando o pedido está pendente", () => {
    const detalhe = readFileSync("components/agenda/DetalheDoCompromisso.tsx", "utf8");
    expect(detalhe).toContain('decide({ status: "confirmed" })');
    expect(
      detalhe,
      "oferecer Confirmar fora de `pending` é ressuscitar cancelado e reconfirmar confirmado",
    ).toContain('a.status === "pending" ?');
  });
});
