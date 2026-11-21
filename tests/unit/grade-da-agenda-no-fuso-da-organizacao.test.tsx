import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  ALTURA_DA_HORA_PX,
  GradeDaAgenda,
  JANELA_DA_GRADE,
} from "@/components/agenda/GradeDaAgenda";
import type { Agendamento, Pessoa } from "@/components/agenda/tipos";
import { partesNoFuso } from "@/lib/agenda/fuso";

afterEach(cleanup);

/** Quarta, 14:30Z — fixo, para a asserção não virar loteria de horário. */
const AGORA = new Date("2026-09-16T14:30:00Z");

const CANDIDATOS = [
  "America/Sao_Paulo",
  "Asia/Tokyo",
  "Pacific/Auckland",
  "Europe/Lisbon",
  "Australia/Sydney",
  "UTC",
];
const NA_GRADE = (f: string) => {
  const h = partesNoFuso(AGORA, f).hora;
  return h >= JANELA_DA_GRADE.primeira && h <= JANELA_DA_GRADE.ultima;
};
const FUSO =
  CANDIDATOS.find(
    (f) => NA_GRADE(f) && partesNoFuso(AGORA, f).hora !== AGORA.getHours(),
  ) ?? "UTC";

const PESSOAS: Pessoa[] = [{ id: "p1", nome: "Ana", trilha: 1 }];

const COMPROMISSO: Agendamento = {
  id: "a1",
  titulo: "Consultation",
  responsavelId: "p1",
  // 14:30Z — meia-noite menos uma hora em São Paulo (11:30), e 23:30 em Tóquio.
  comeca: "2026-09-16T14:30:00Z",
  termina: "2026-09-16T15:15:00Z",
  origem: "ui",
  situacao: "confirmed",
};

/** Minuto do topo da régua, como a grade conta — em HORA DE PAREDE do fuso. */
function topoEsperado(instante: Date, fuso: string): string {
  const p = partesNoFuso(instante, fuso);
  const minutos = (p.hora - JANELA_DA_GRADE.primeira) * 60 + p.minuto;
  return `${(minutos / 60) * ALTURA_DA_HORA_PX}px`;
}

function relogioDoAmbiente(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

function desenhar(fuso: string) {
  return render(
    <GradeDaAgenda
      visao="dia"
      // Meio-dia local do dia que o instante cai no ambiente — `ehHoje` compara
      // em hora local, e sem isto a régua não nasceria desenhada.
      ancora={new Date(2026, 8, 16, 12)}
      agora={AGORA}
      fuso={fuso}
      pessoas={PESSOAS}
      agendamentos={[COMPROMISSO]}
    />,
  );
}

function rotuloDoCard(): string {
  return screen.getByTestId("agendamento-a1").textContent ?? "";
}

describe("grade no fuso da organização", () => {
  it("escolhe um fuso que de fato difere do ambiente — sem isto nada é provado", () => {
    expect(FUSO).not.toBe(relogioDoAmbiente());
    expect(partesNoFuso(AGORA, FUSO).hora).not.toBe(AGORA.getHours());
  });

  it("a régua do agora aponta para a hora da ORGANIZAÇÃO, não para a do navegador", () => {
    desenhar(FUSO);
    const regua = screen.getByTestId("regua-do-agora");
    expect(regua.getAttribute("style")).toContain(topoEsperado(AGORA, FUSO));

    // A desigualdade é o teste: se a grade voltar a ler o relógio local, esta
    // linha reprova mesmo que as outras continuem passando.
    expect(topoEsperado(AGORA, FUSO)).not.toBe(topoEsperado(AGORA, relogioDoAmbiente()));
  });

  it("o card mostra a hora de parede da organização", () => {
    desenhar(FUSO);
    const p = partesNoFuso(new Date(COMPROMISSO.comeca), FUSO);
    const dois = (n: number) => String(n).padStart(2, "0");
    const esperado = `${dois(p.hora)}:${dois(p.minuto)}`;

    expect(rotuloDoCard()).toContain(esperado);
    expect(esperado).not.toBe(
      `${String(new Date(COMPROMISSO.comeca).getHours()).padStart(2, "0")}:${String(
        new Date(COMPROMISSO.comeca).getMinutes(),
      ).padStart(2, "0")}`,
    );
  });

  it("fuso igual ao do ambiente: nada muda — é a identidade", () => {
    const ambiente = relogioDoAmbiente();
    desenhar(ambiente);

    if (NA_GRADE(ambiente)) {
      const regua = screen.getByTestId("regua-do-agora");
      expect(regua.getAttribute("style")).toContain(topoEsperado(AGORA, ambiente));

      // ...e NÃO a da organização, provando que o valor não está cravado no teste.
      expect(regua.getAttribute("style")).not.toContain(topoEsperado(AGORA, FUSO));
      return;
    }

    expect(screen.queryByTestId("regua-do-agora")).toBeNull();
    expect(NA_GRADE(ambiente)).toBe(false);
  });
});
