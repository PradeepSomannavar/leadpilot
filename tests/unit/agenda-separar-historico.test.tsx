import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { HistoricoDaAgenda, type AbaDoHistorico } from "@/components/agenda/HistoricoDaAgenda";
import { AGENDAMENTOS, ANCORA, PESSOAS } from "@/components/agenda/dados-de-mentira";

import type { Agendamento, SituacaoDoAgendamento } from "@/components/agenda/tipos";

afterEach(cleanup);


const NOW = new Date("2026-08-26T14:37:00.000Z");

function instante(minutesOfDifference: number): string {
  return new Date(NOW.getTime() + minutesOfDifference * 60_000).toISOString();
}

function ag(
  id: string,
  startsInMinutes: number,
  options: { duracao?: number; situacao?: SituacaoDoAgendamento } = {},
): Agendamento {
  const duration = options.duracao ?? 30;
  return {
    id,
    titulo: "Consultation",
    quemSeraAtendido: `Paciente ${id}`,
    responsavelId: "ana",
    comeca: instante(startsInMinutes),
    termina: instante(startsInMinutes + duration),
    tipo: "Consultation",
    origem: "ui",
    situacao: options.situacao ?? "confirmed",
  };
}

function build(appointments: Agendamento[], now: Date = NOW) {
  return render(
    <HistoricoDaAgenda
      agendamentos={appointments}
      pessoas={PESSOAS}
      agora={now}
      fuso="America/Sao_Paulo"
    />,
  );
}

function counter(tab: AbaDoHistorico): number {
  return Number(screen.getByTestId(`contador-${tab}`).textContent);
}

function idsInTab(tab: AbaDoHistorico): string[] {
  fireEvent.click(screen.getByTestId(`aba-${tab}`));
  return Array.from(document.querySelectorAll("[data-testid^='linha-']")).map((el) =>
    (el.getAttribute("data-testid") ?? "").slice("linha-".length),
  );
}

describe("agenda history — breakdown across four tabs", () => {
  it("void control: the entire display case falls into the flaps, and nothing gets lost along the way", () => {
    build(AGENDAMENTOS, ANCORA);

    const sum = counter("proximos") + counter("aguardando") + counter("passados") + counter("cancelados");
    expect(
      sum,
      "toda linha tem que cair em exatamente uma aba: o que some daqui some da tela, " +
        "e o que aparece duas vezes vira compromisso fantasma",
    ).toBe(AGENDAMENTOS.length);

    expect(counter("proximos"), "a vitrine tem futuro e ele precisa chegar em Próximos").toBeGreaterThan(0);
    expect(counter("passados"), "a vitrine tem passado e ele precisa chegar em Passados").toBeGreaterThan(0);
    expect(counter("aguardando"), "a vitrine tem um pendente de propósito").toBeGreaterThan(0);
    expect(counter("cancelados"), "a vitrine tem um cancelado de propósito").toBeGreaterThan(0);


    const rows = idsInTab("proximos");
    expect(rows.length, "aba com contador positivo e lista vazia é tela mentindo").toBeGreaterThan(0);
    expect(
      screen.getByTestId(`linha-${rows[0]}`).textContent?.trim().length ?? 0,
      "linha desenhada em branco é aba que parece cheia e não diz nada a quem abre",
    ).toBeGreaterThan(0);
  });

  it("the frontier of the past: what has already ended is in Past, what is yet to begin in Next", () => {


    build([ag("ja-aconteceu", -90), ag("daqui-a-pouco", 1)]);

    expect(
      idsInTab("passados"),
      "atendimento concluído que continua em Próximos ocupa a lista de quem abre a agenda de manhã",
    ).toEqual(["ja-aconteceu"]);
    expect(
      idsInTab("proximos"),
      "compromisso de daqui a um minuto fora de Próximos é o paciente que chega e ninguém esperava",
    ).toEqual(["daqui-a-pouco"]);
  });

  it("at the EXACT moment of the beginning it is still Upcoming — whoever opens the 2:37 pm appointment at 2:37 pm has to see it", () => {
    build([ag("comeca-agora", 0)]);

    expect(
      idsInTab("proximos"),
      "empurrar para Passados no tique do início é sumir com a consulta bem na hora em que ela mais importa",
    ).toEqual(["comeca-agora"]);
    expect(counter("passados"), "e nada pode ter caído em Passados").toBe(0);
  });

  it("canceled in the FUTURE is Canceled, never Upcoming", () => {
    build([ag("cancelado-amanha", 24 * 60, { situacao: "cancelled" }), ag("vale-mesmo", 60)]);

    expect(
      idsInTab("cancelados"),
      "cancelado que não chega em Cancelados não tem onde ser consultado depois",
    ).toEqual(["cancelado-amanha"]);
    expect(
      idsInTab("proximos"),
      "cancelado listado entre os próximos põe o horário de volta na lista de quem atende: " +
        "a vaga fica bloqueada e a pessoa é esperada para uma consulta que ela desmarcou",
    ).toEqual(["vale-mesmo"]);
  });

  it("...and canceled in the PAST also does not become Past", () => {
    build([ag("cancelado-ontem", -24 * 60, { situacao: "cancelled" })]);

    expect(
      idsInTab("cancelados"),
      "cancelado que não chega em Cancelados some do histórico: quem for conferir depois por que "
        + "a vaga ficou vazia não acha o registro de que alguém desmarcou",
    ).toEqual(["cancelado-ontem"]);
    expect(
      counter("passados"),
      "cancelado contado como atendimento passado infla o histórico do que a clínica de fato atendeu",
    ).toBe(0);
  });

  it("pending is Awaiting confirmation whether it is in the future or already expired", () => {
    build([ag("pendente-futuro", 120, { situacao: "pending" }), ag("pendente-vencido", -120, { situacao: "pending" })]);

    expect(
      idsInTab("aguardando").sort(),
      "'Aguardando confirmação' é a aba de ação de hoje: pendente que cai fora dela nunca é cobrado de ninguém",
    ).toEqual(["pendente-futuro", "pendente-vencido"]);
    expect(counter("proximos"), "pendente ainda não é compromisso firme — anunciá-lo em Próximos promete o que não foi confirmado").toBe(0);
    expect(
      counter("passados"),
      "pendente vencido contado como passado dá por encerrado um pedido que ninguém confirmou",
    ).toBe(0);
  });

  it("the outcome already recorded continues in Pasts — that is where decision 17 reads the situation", () => {
    build([ag("realizado", -300, { situacao: "completed" }), ag("faltou", -240, { situacao: "no_show" })]);

    expect(
      idsInTab("passados").sort(),
      "é de Passados que saem 'Realizado' e 'Faltou' (decisão 17): desfecho noutra aba deixa os "
        + "dois botões sem lugar na tela, e o aviso da Central sem para onde mandar o clique",
    ).toEqual(["faltou", "realizado"]);
    expect(counter("cancelados"), "faltar não é cancelar — misturar os dois apaga a diferença entre quem avisou e quem não").toBe(0);
  });

  it("the counter for each tab is the size of the list for that tab", () => {
    build([
      ag("p1", 60),
      ag("p2", 120),
      ag("ontem", -600),
      ag("pend", 90, { situacao: "pending" }),
      ag("canc", 200, { situacao: "cancelled" }),
    ]);

    for (const tab of ["proximos", "aguardando", "passados", "cancelados"] as const) {
      const n = counter(tab);
      expect(
        idsInTab(tab).length,
        `contador de "${tab}" diverge da lista — e o contador é a única pista de que há ` +
          "trabalho numa aba fechada: se ele mente, o trabalho fica invisível até alguém clicar",
      ).toBe(n);
    }
  });

  it("empty tab says what is empty, and stops saying when the first line arrives", () => {


    build([ag("so-futuro", 45)]);

    fireEvent.click(screen.getByTestId("aba-cancelados"));
    expect(
      screen.getByTestId("historico-vazio").textContent,
      "aba vazia sem frase parece aba que não carregou, e quem atende recarrega a página atrás de dado que não existe",
    ).toContain("No cancellations.");

    fireEvent.click(screen.getByTestId("aba-proximos"));
    expect(screen.queryByTestId("historico-vazio"), "com linha na aba, o vazio tem que sumir").toBeNull();
    expect(screen.getByTestId("linha-so-futuro")).toBeTruthy();
  });

  it("the clock advances and the line changes tabs — without reassembling the screen", () => {
    const rows = [ag("as-15h", 23)];
    const { rerender } = build(rows);

    expect(
      idsInTab("proximos"),
      "o que ainda vai começar tem que nascer em Próximos, senão o caso abaixo não prova nada",
    ).toEqual(["as-15h"]);

    rerender(
      <HistoricoDaAgenda
        agendamentos={rows}
        pessoas={PESSOAS}
        agora={new Date(NOW.getTime() + 60 * 60_000)}
        fuso="America/Sao_Paulo"
      />,
    );

    expect(
      idsInTab("passados"),
      "passou a hora e a linha continua em Próximos: a tela promete para daqui a pouco um "
        + "horário que já foi, e quem atende só descobre quando o paciente não chega",
    ).toEqual(["as-15h"]);
    expect(counter("proximos"), "e ela não pode ficar contada nos dois lados").toBe(0);
  });

  it("positive control: the IN PROGRESS appointment is drawn in some tab", () => {
    build([ag("em-andamento", -5, { duracao: 30 })]);

    const sum = counter("proximos") + counter("aguardando") + counter("passados") + counter("cancelados");
    expect(sum, "se ele não está em aba nenhuma, a catraca abaixo é ruído").toBe(1);
  });

  it.fails("the IN PROGRESS appointment is still Upcoming — started but not finished", () => {
    build([ag("em-andamento", -5, { duracao: 30 })]);

    expect(
      idsInTab("proximos"),
      "o que está acontecendo agora sai da tela de quem atende e reaparece em Passados " +
        "oferecendo 'Faltou' para quem está na sala",
    ).toEqual(["em-andamento"]);
  });
});
