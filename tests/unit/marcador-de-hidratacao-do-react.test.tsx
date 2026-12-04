import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MARCA_DE_HIDRATACAO } from "../e2e/helpers/agenda-semana-integra";

describe("the React hydration marker", () => {
  it("exists in the DOM node after React takes over, with the prefix the gate expects", () => {
    const { getByTestId } = render(<button data-testid="alvo">ok</button>);
    const inValue = getByTestId("alvo");

    const keys = Object.keys(inValue);
    expect(
      keys.some((k) => k.startsWith(MARCA_DE_HIDRATACAO)),
      `nenhuma propriedade começando com "${MARCA_DE_HIDRATACAO}" no nó do DOM. ` +
        "O React renomeou a marca interna que o portão de hidratação das specs de " +
        "agenda espera — troque `MARCA_DE_HIDRATACAO` em " +
        `tests/e2e/helpers/agenda-semana-integra.ts. Chaves vistas: ${keys.join(", ")}`,
    ).toBe(true);
  });

  it("does not exist on a node that React has never touched — the DISTINGUISH signal does not stamp everything", () => {
    const raw = document.createElement("button");
    expect(Object.keys(raw).some((k) => k.startsWith(MARCA_DE_HIDRATACAO))).toBe(false);
  });
});
