import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PainelDeMarcacao } from "@/components/agenda/PainelDeMarcacao";
import type { HorarioLivre, Pessoa } from "@/components/agenda/tipos";

afterEach(cleanup);

const AGORA = new Date("2026-09-15T12:00:00");
const RESPONSAVEL: Pessoa = { id: "p1", nome: "Ana", trilha: 1 };

/** Quarta, 16/09: dois horários publicados. O que eles exigem vem da rota. */
const HORARIOS: Record<string, HorarioLivre[]> = {
  "2026-09-16": [
    { instante: "2026-09-16T13:00:00.000Z", rotulo: "10:00" },
    { instante: "2026-09-16T14:00:00.000Z", rotulo: "11:00" },
  ],
};

type Props = Partial<ComponentProps<typeof PainelDeMarcacao>>;

function montar(sobre: Props = {}) {
  const onConfirmar = vi.fn(async () => undefined);
  const onDuracaoMudar = vi.fn();
  render(
    <PainelDeMarcacao
      ancora={AGORA}
      agora={AGORA}
      responsavel={RESPONSAVEL}
      fuso="America/Sao_Paulo"
      horariosPorDia={HORARIOS}
      duracaoMin={30}
      {...sobre}
      onConfirmar={onConfirmar}
      onDuracaoMudar={onDuracaoMudar}
    />,
  );
  return { onConfirmar, onDuracaoMudar };
}

function campoDaDuracao(): HTMLInputElement {
  return screen.getByTestId("duracao-do-atendimento") as HTMLInputElement;
}

describe("a duração do serviço é o PADRÃO da marcação, não a única opção", () => {
  it("o campo abre com a duração do serviço já preenchida", () => {
    montar({ duracaoMin: 30 });
    expect(campoDaDuracao().value).toBe("30");
    // O resumo em texto continua dizendo o que é: nada de número solto.
    expect(screen.getByText("Duration (minutes)")).toBeInTheDocument();
  });

  it("o padrão é o do SERVIÇO: um tipo de 45 minutos abre com 45", () => {
    montar({ duracaoMin: 45 });
    expect(campoDaDuracao().value).toBe("45");
  });

  it("o serviço de agenda própria (sem escolha) mostra a duração, e não um campo", () => {
    montar({ duracaoMin: 60, permiteEscolherDuracao: false });
    expect(screen.queryByTestId("duracao-do-atendimento")).not.toBeInTheDocument();
    expect(screen.getByText("60 minutos")).toBeInTheDocument();
  });
});

describe("mudar a duração avisa quem calcula os horários", () => {
  it("anuncia o valor novo — a lista é do servidor, e ela precisa saber", () => {
    const { onDuracaoMudar } = montar({ duracaoMin: 30 });
    fireEvent.change(campoDaDuracao(), { target: { value: "90" } });
    expect(onDuracaoMudar).toHaveBeenLastCalledWith(90);
  });

  it("troca a duração LIMPA o horário já escolhido, e a lista volta a mandar", () => {
    montar({ duracaoMin: 30 });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    expect(screen.getByTestId("confirmacao")).toBeInTheDocument();

    fireEvent.change(campoDaDuracao(), { target: { value: "90" } });
    expect(screen.queryByTestId("confirmacao")).not.toBeInTheDocument();
    expect(screen.getByTestId("painel-de-marcacao")).toHaveAttribute("data-tempo", "escolhendo-horario");
  });

  it("a confirmação leva a duração escolhida junto", async () => {
    const { onConfirmar } = montar({ duracaoMin: 30 });
    fireEvent.change(campoDaDuracao(), { target: { value: "90" } });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.click(screen.getByTestId("confirmar-marcacao"));

    // A confirmação espera o servidor (é o conserto do #1540): o argumento é
    // lido quando a promessa resolve.
    await waitFor(() =>
      expect(onConfirmar).toHaveBeenCalledWith("2026-09-16T13:00:00.000Z", 90),
    );
  });
});

describe("valor fora de 5…1440 é barrado AQUI, não no banco", () => {
  it("3 minutos: mostra o motivo, não anuncia e trava o Confirmar", () => {
    const { onDuracaoMudar } = montar({ duracaoMin: 30 });
    onDuracaoMudar.mockClear();
    fireEvent.change(campoDaDuracao(), { target: { value: "3" } });

    expect(screen.getByTestId("duracao-invalida")).toHaveTextContent(
      "Choose a duration between 5 and 1440 minutes.",
    );
    // Nada é anunciado: a lista em tela continua sendo a da última régua válida,
    // então o servidor não recebe uma consulta inútil.
    expect(onDuracaoMudar).not.toHaveBeenCalled();
  });

  it("acima do teto também é recusado", () => {
    montar({ duracaoMin: 30 });
    fireEvent.change(campoDaDuracao(), { target: { value: "1441" } });
    expect(screen.getByTestId("duracao-invalida")).toBeInTheDocument();
  });

  it("com a duração inválida o Confirmar fica travado — e não sai requisição", () => {
    const { onConfirmar } = montar({ duracaoMin: 30 });
    fireEvent.click(screen.getByTestId("dia-2026-09-16"));
    fireEvent.click(screen.getByTestId("horario-10:00"));
    fireEvent.change(campoDaDuracao(), { target: { value: "2" } });

    // A troca já limpou a escolha (não há mais o que confirmar) e o botão, se
    // reaparecer por qualquer caminho, nasce desabilitado.
    expect(screen.queryByTestId("confirmar-marcacao")).not.toBeInTheDocument();
    expect(onConfirmar).not.toHaveBeenCalled();
  });

  it("vazio também é inválido: 0 não é uma duração", () => {
    montar({ duracaoMin: 30 });
    fireEvent.change(campoDaDuracao(), { target: { value: "" } });
    expect(screen.getByTestId("duracao-invalida")).toBeInTheDocument();
  });

  it("voltar para um valor válido tira o aviso e volta a anunciar", () => {
    const { onDuracaoMudar } = montar({ duracaoMin: 30 });
    fireEvent.change(campoDaDuracao(), { target: { value: "3" } });
    fireEvent.change(campoDaDuracao(), { target: { value: "45" } });
    expect(screen.queryByTestId("duracao-invalida")).not.toBeInTheDocument();
    expect(onDuracaoMudar).toHaveBeenLastCalledWith(45);
  });
});

describe("num serviço a tela não oferece nem envia duração", () => {
  const tela = readFileSync("app/app/agenda/_client.tsx", "utf8");
  const pagina = readFileSync("app/app/agenda/page.tsx", "utf8");

  it("a página marca TODO serviço, não só o coletivo", () => {
    expect(pagina).toContain("servico: t.service_enabled,");
  });

  it("o campo some em qualquer serviço — inclusive o individual por profissional", () => {
    expect(tela).toMatch(/permiteEscolherDuracao=\{!(?:tipo|eventType)\.servico\}/);
    expect(tela).not.toMatch(/permiteEscolherDuracao=\{!(?:remarcandoId|reschedulingId)/);
  });

  it("o POST de um serviço não leva duration_minutes", () => {
    const inicio = tela.search(/return (?:marcar|book)\b/);
    expect(inicio).toBeGreaterThan(-1);
    const bloco = tela.slice(inicio, tela.indexOf(".then((r) => {", inicio));
    expect(bloco).toMatch(/duration_minutes: (?:tipo|eventType)\.servico \? undefined : (?:duracaoDoAtendimento|appointmentDuration)/);
  });

  it("a consulta de horários de um serviço não manda duracao_minutos", () => {
    expect(tela).toMatch(/duracao_minutos: (?:tipo|eventType)\.servico\s*\?\s*undefined/);
  });

  it("⭐ o PATCH da remarcação LEVA a duração escolhida (#4450)", () => {
    const inicio = tela.search(/return (?:remarcar|reschedule)\b/);
    expect(inicio).toBeGreaterThan(-1);
    const bloco = tela.slice(inicio, tela.indexOf(".then((r) => {", inicio));
    expect(bloco).toMatch(/duration_minutes: (?:tipo|eventType)\.servico \? undefined : (?:duracaoDoAtendimento|appointmentDuration)/);
  });

  it("⭐ ao remarcar, a consulta de horários usa a duração DIGITADA, não a do bloco (#4450)", () => {
    expect(tela).toMatch(
      /duracao_minutos: (?:tipo|eventType)\.servico\s*\?\s*undefined\s*:\s*\((?:duracaoEscolhida|selectedDuration) \?\? (?:duracaoDoCompromisso|reschedulingDuration) \?\? (?:tipo|eventType)\.duracaoMin\)/,
    );
  });
});
