import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GradeDaAgenda, type InteracaoDaGrade } from "@/components/agenda/GradeDaAgenda";
import type { Agendamento, Pessoa } from "@/components/agenda/tipos";

afterEach(cleanup);


const NOW = new Date("2026-08-26T08:00:00");
const DAY = "2026-08-26";

const PEOPLE: Pessoa[] = [{ id: "p1", nome: "Ana", trilha: 1 }];

function published(hhmm: string) {
  return { instante: `${DAY}T${hhmm}:00.000`, rotulo: hhmm };
}

function interacao(about: Partial<InteracaoDaGrade> = {}): InteracaoDaGrade {
  return {
    horariosPorDia: { [DAY]: [published("09:20"), published("14:00")] },
    motivo: null,
    duracaoMin: 30,
    onMarcarEm: vi.fn(),
    ...about,
  };
}

function build(about: { interacao?: InteracaoDaGrade; agendamentos?: Agendamento[] } = {}) {
  render(
    <GradeDaAgenda
      visao="dia"
      ancora={new Date(`${DAY}T12:00:00`)}
      agora={NOW}
      fuso={Intl.DateTimeFormat().resolvedOptions().timeZone}
      pessoas={PEOPLE}
      agendamentos={about.agendamentos ?? []}
      interacao={about.interacao}
    />,
  );
}

describe("click on an empty block", () => {
  it("mark at the PUBLISHED time, not the block minute", () => {
    const inter = interacao();
    build({ interacao: inter });

    fireEvent.click(screen.getByTestId(`bloco-${DAY}-09:00`));

    expect(inter.onMarcarEm).toHaveBeenCalledTimes(1);
    expect(inter.onMarcarEm).toHaveBeenCalledWith(`${DAY}T09:20:00.000`);
  });

  it("the free block announces the time it will schedule", () => {
    build({ interacao: interacao() });
    expect(screen.getByTestId(`bloco-${DAY}-09:00`)).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Book at 09:20"),
    );
  });

  it("block without published time is NOT clickable", () => {
    const inter = interacao();
    build({ interacao: inter });

    const morto = screen.getByTestId(`bloco-${DAY}-11:00`);
    expect(morto).toBeDisabled();
    fireEvent.click(morto);
    expect(inter.onMarcarEm).not.toHaveBeenCalled();
  });

  it("without `interacao`, the grid remains read-only — no blocks are born", () => {


    build({});
    expect(screen.queryByTestId(`bloco-${DAY}-09:00`)).toBeNull();
  });
});

describe("canceled appointment does not lock the time he released", () => {
  const cancelado: Agendamento = {
    id: "c1",
    titulo: "Consultation",
    responsavelId: "p1",
    comeca: `${DAY}T14:00:00`,
    termina: `${DAY}T14:30:00`,
    origem: "ui",
    situacao: "cancelled",
  };

  it("the canceled card does not receive the pointer — the block beneath it receives", () => {
    build({
      interacao: interacao({ horariosPorDia: { [DAY]: [published("14:00")] } }),
      agendamentos: [cancelado],
    });
    expect(screen.getByTestId("agendamento-c1").className).toContain("pointer-events-none");
  });

  it("but it remains VISIBLE — it is the memory that there was something there", () => {
    build({
      interacao: interacao({ horariosPorDia: { [DAY]: [published("14:00")] } }),
      agendamentos: [cancelado],
    });
    expect(screen.getByTestId("agendamento-c1")).toBeInTheDocument();
  });

  it("and the block at that time continues to offer the vacancy", () => {
    const inter = interacao({ horariosPorDia: { [DAY]: [published("14:00")] } });
    build({ interacao: inter, agendamentos: [cancelado] });

    fireEvent.click(screen.getByTestId(`bloco-${DAY}-14:00`));
    expect(inter.onMarcarEm).toHaveBeenCalledWith(`${DAY}T14:00:00.000`);
  });
});

describe("the rejected block SAYS why — the reason comes from the same account that deletes it", () => {
  it("without a published journey, the sentence requires configuration instead of establishing", () => {
    build({ interacao: interacao({ horariosPorDia: {}, motivo: "sem-jornada" }) });
    expect(screen.getByTestId(`bloco-${DAY}-09:00`)).toHaveAttribute(
      "aria-label",
      expect.stringContaining("you haven't published your hours yet"),
    );
  });

  it("broken query does not become 'no vacancy'", () => {


    build({ interacao: interacao({ horariosPorDia: {}, motivo: "erro" }) });
    expect(screen.getByTestId(`bloco-${DAY}-09:00`)).toHaveAttribute(
      "aria-label",
      expect.stringContaining("I couldn't load the time slots"),
    );
  });

  it("time taken for an appointment says this, not 'outside times'", () => {
    const commitment: Agendamento = {
      id: "a1",
      titulo: "Consultation",
      responsavelId: "p1",
      comeca: `${DAY}T11:00:00`,
      termina: `${DAY}T11:30:00`,
      origem: "ui",
      situacao: "confirmed",
    };
    build({ interacao: interacao(), agendamentos: [commitment] });
    expect(screen.getByTestId(`bloco-${DAY}-11:00`)).toHaveAttribute(
      "aria-label",
      expect.stringContaining("there's already an appointment at this time"),
    );
  });

  it("time that has already passed says this — before any other reason", () => {


    build({ interacao: interacao() });
    expect(screen.getByTestId(`bloco-${DAY}-07:00`)).toHaveAttribute(
      "aria-label",
      expect.stringContaining("this time has already passed"),
    );
  });
});

describe("geometry is the ruler of the grid, and the test measures against it", () => {
  it("the 09:00 block starts two hours from the top and takes up half an hour", () => {
    build({ interacao: interacao() });
    const block = screen.getByTestId(`bloco-${DAY}-09:00`);
    expect(block.style.top).toBe("96px");
    expect(block.style.height).toBe("24px");
  });
});

describe("redial using the KEYBOARD — the same mechanism as dragging", () => {
  const commitment: Agendamento = {
    id: "a1",
    titulo: "Consultation",
    responsavelId: "p1",
    comeca: `${DAY}T14:00:00`,
    termina: `${DAY}T14:30:00`,
    origem: "ui",
    situacao: "confirmed",
  };

  it("Alt+arrow jumps to the next SPOT, not half an hour ahead", () => {
    const inter = interacao({
      horariosPorDia: { [DAY]: [published("09:20"), published("14:00"), published("15:00")] },
      onArrastarPara: vi.fn(),
    });
    build({ interacao: inter, agendamentos: [commitment] });

    fireEvent.keyDown(screen.getByTestId("agendamento-a1"), { key: "ArrowDown", altKey: true });

    const fantasma = screen.getByTestId("fantasma-do-arraste");
    expect(fantasma).toHaveAttribute("data-valido", "true");
    expect(fantasma).toHaveAttribute("data-instante", `${DAY}T15:00:00.000`);
  });

  it("Enter consumes the proposal via the SAME path that dragging would use", () => {
    const onDragTo = vi.fn();
    const inter = interacao({
      horariosPorDia: { [DAY]: [published("14:00"), published("15:00")] },
      onArrastarPara: onDragTo,
    });
    build({ interacao: inter, agendamentos: [commitment] });

    const card = screen.getByTestId("agendamento-a1");
    fireEvent.keyDown(card, { key: "ArrowDown", altKey: true });
    fireEvent.keyDown(card, { key: "Enter" });

    expect(onDragTo).toHaveBeenCalledWith({
      id: "a1",
      instante: `${DAY}T15:00:00.000`,
      razao: expect.any(String),
    });
  });

  it("proposal out of availability goes as `null` — whoever receives REFUSES", () => {


    const onDragTo = vi.fn();
    const inter = interacao({
      horariosPorDia: { [DAY]: [published("14:00")] },
      onArrastarPara: onDragTo,
    });
    build({ interacao: inter, agendamentos: [commitment] });

    const card = screen.getByTestId("agendamento-a1");
    for (let i = 0; i < 4; i += 1) fireEvent.keyDown(card, { key: "ArrowDown", altKey: true });
    expect(screen.getByTestId("fantasma-do-arraste")).toHaveAttribute("data-valido", "false");

    fireEvent.keyDown(card, { key: "Enter" });
    expect(onDragTo).toHaveBeenCalledWith({
      id: "a1",
      instante: null,
      razao: "outside the hours you published",
    });
  });

  it("Escape cancels the proposal without concluding anything", () => {
    const onDragTo = vi.fn();
    const inter = interacao({
      horariosPorDia: { [DAY]: [published("14:00"), published("15:00")] },
      onArrastarPara: onDragTo,
    });
    build({ interacao: inter, agendamentos: [commitment] });

    const card = screen.getByTestId("agendamento-a1");
    fireEvent.keyDown(card, { key: "ArrowDown", altKey: true });
    expect(screen.getByTestId("fantasma-do-arraste")).toBeInTheDocument();

    fireEvent.keyDown(card, { key: "Escape" });
    expect(screen.queryByTestId("fantasma-do-arraste")).toBeNull();
    expect(onDragTo).not.toHaveBeenCalled();
  });

  it("card without `onArrastarPara` does not announce that it drags", () => {


    build({ interacao: interacao(), agendamentos: [commitment] });
    expect(screen.getByTestId("agendamento-a1")).toHaveAttribute("data-arrastavel", "false");
  });
});
