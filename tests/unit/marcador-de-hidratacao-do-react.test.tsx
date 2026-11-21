import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MARCA_DE_HIDRATACAO } from "../e2e/helpers/agenda-semana-integra";

describe("o marcador de hidratação do React", () => {
  it("existe no nó do DOM depois que o React assume, com o prefixo que o portão espera", () => {
    const { getByTestId } = render(<button data-testid="alvo">ok</button>);
    const no = getByTestId("alvo");

    const chaves = Object.keys(no);
    expect(
      chaves.some((k) => k.startsWith(MARCA_DE_HIDRATACAO)),
      `nenhuma propriedade começando com "${MARCA_DE_HIDRATACAO}" no nó do DOM. ` +
        "O React renomeou a marca interna que o portão de hidratação das specs de " +
        "agenda espera — troque `MARCA_DE_HIDRATACAO` em " +
        `tests/e2e/helpers/agenda-semana-integra.ts. Chaves vistas: ${chaves.join(", ")}`,
    ).toBe(true);
  });

  it("não existe num nó que o React nunca tocou — o sinal DISTINGUE, não carimba tudo", () => {
    const cru = document.createElement("button");
    expect(Object.keys(cru).some((k) => k.startsWith(MARCA_DE_HIDRATACAO))).toBe(false);
  });
});
