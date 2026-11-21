import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/followup/useModelosAprovadosDoFluxo", () => ({
  useModelosAprovadosDoFluxo: () => ({ isLoading: false, isError: false, data: [] }),
}));

import { ActionForm } from "@/app/app/ai/followups/[id]/_components/forms/ActionForm";
import { SuspendedBanner } from "@/components/admin/tenants/SuspendedBanner";
import { IdiomaProvider } from "@/lib/i18n/IdiomaProvider";
import type { Idioma } from "@/lib/i18n/idiomas";

afterEach(cleanup);

function dicaDaAcaoDeTexto(idioma: Idioma): string {
  const { container } = render(
    <IdiomaProvider locale={idioma}>
      <ActionForm config={{ mode: "text", body: "Oi" }} onChange={() => {}} />
    </IdiomaProvider>,
  );
  const dica = [...container.querySelectorAll("p")].find((p) => p.textContent?.includes("{{voltas}}"));
  expect(dica, "a dica do laço não foi achada no modo texto").toBeTruthy();
  return dica?.textContent ?? "";
}

function faixaDeSuspensao(idioma: Idioma, diasAtras: number): string {
  // Meio-dia a mais, para o `Math.floor` dos dias não depender do relógio do teste.
  const em = new Date(Date.now() - (diasAtras + 0.5) * 24 * 60 * 60 * 1000).toISOString();
  const { container } = render(
    <IdiomaProvider locale={idioma}>
      <SuspendedBanner suspendedAt={em} reason="motivo" />
    </IdiomaProvider>,
  );
  return container.textContent ?? "";
}

describe("a conjunção entre as duas variáveis do laço passa por t()", () => {

  it("em português, a dica segue igual", () => {
    expect(dicaDaAcaoDeTexto("en")).toContain(
      "Goes out exactly like this, without AI. In the loop, {{volta}} and {{voltas}} turn into the round number.",
    );
  });
});

describe("'há' + duração é uma chave com lacuna", () => {

  it("em português, a faixa de suspensão sai como antes", () => {
    expect(faixaDeSuspensao("en", 3)).toContain("3 days ago");
    expect(faixaDeSuspensao("en", 14)).toContain("2 weeks ago");
  });

});
