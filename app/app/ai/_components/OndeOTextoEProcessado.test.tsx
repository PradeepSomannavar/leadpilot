import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CONVERSATION_PROVIDERS, DECISION_PROVIDERS } from "@/lib/ai/pontos/provedores";
import { SERVICE_PROVIDERS } from "@/lib/ai/pontos/provedores-de-servico";

import { OndeOTextoEProcessado } from "./OndeOTextoEProcessado";

function row(selectedProvider: { pais: string; fonteDoPais: { url: string; consultadoEm: string } | null }, customEndpoint?: string) {
  render(<OndeOTextoEProcessado provedor={selectedProvider} enderecoProprio={customEndpoint ?? null} />);
  return screen.getByTestId("onde-o-texto-e-processado");
}

describe("OndeOTextoEProcessado — four answers, none of them silent", () => {
  it("translates the country code and shows the link and lookup date when the country has its own source", () => {
    const deepseek = CONVERSATION_PROVIDERS.find((p) => p.id === "deepseek");
    expect(deepseek?.pais, "o catálogo deixou de declarar a China pela DeepSeek").toBe("CN");
    expect(deepseek?.fonteDoPais, "o catálogo deixou de trazer fonte para a DeepSeek").toBeTruthy();

    const el = row(deepseek!);
    expect(el).toHaveAttribute("data-situacao", "declarado");
    expect(el).toHaveTextContent("Para onde o texto vai: China");
    expect(el).toHaveTextContent("consultada em 12/11/2026");
    // With a provider-specific source, the country is the one the provider declared, not its headquarters.
    expect(el).not.toHaveTextContent("sede do provedor");
    const sourceRecord = screen.getByRole("link", { name: "source: provider policy" });
    expect(sourceRecord).toHaveAttribute("href", deepseek!.fonteDoPais!.url);
  });

  it("shows the translated country NAME, not its code, when there is no provider-specific source", () => {
    // These declarations come from the catalog, dated in `CONSULTA_DOS_PAISES_EM` and
    // printed by clause 9. This row does not invent a link or date.
    const anthropic = CONVERSATION_PROVIDERS.find((p) => p.id === "anthropic");
    expect(anthropic?.pais).toBe("US");

    const el = row(anthropic!);
    expect(el).toHaveAttribute("data-situacao", "declarado");
    // Without a provider-specific source, the code refers to the recipient's HEADQUARTERS, not the
    // processing region. The UI says so instead of displaying the country as declared.
    expect(el).toHaveTextContent("Para onde o texto vai: Estados Unidos (sede do provedor)");
    // The UI never exposes a raw code: the operator reads it, not the clause.
    expect(el).not.toHaveTextContent(/\bUS\b/);
    expect(screen.queryByRole("link", { name: "source: provider policy" })).toBeNull();
  });

  it("shows a notice instead of hiding the row when the provider does not declare a country", () => {
    const requesty = CONVERSATION_PROVIDERS.find((p) => p.id === "requesty");
    expect(requesty?.pais).toBe("desconhecido");

    const el = row(requesty!);
    expect(el).toHaveAttribute("data-situacao", "desconhecido");
    expect(el).toHaveTextContent("The provider doesn't declare the country; check its policy");
  });

  it("says nothing leaves the installation when the model runs on the operator's server", () => {
    const el = row({ pais: "operador", fonteDoPais: null });
    expect(el).toHaveAttribute("data-situacao", "operador");
    expect(el).toHaveTextContent("On this server — nothing leaves the installation");
  });

  it("a configured custom endpoint takes precedence over the catalog: whoever chose the address knows where it is", () => {
    const deepseek = CONVERSATION_PROVIDERS.find((p) => p.id === "deepseek");
    const el = row(deepseek!, "https://meu-gateway.exemplo.com/v1");
    expect(el).toHaveAttribute("data-situacao", "endereco_proprio");
    expect(el).toHaveTextContent("Address set by you — the CRM doesn't know where it is");
    expect(el).not.toHaveTextContent("China");
  });

  it("a value outside the vocabulary is not a country: the UI uses the declared unknown state", () => {
    // The field accepted this format before #4520 (free text), and an untyped
    // consumer can still supply it.
    const el = row({ pais: "Estados Unidos", fonteDoPais: null });
    expect(el).toHaveAttribute("data-situacao", "desconhecido");
    expect(el).toHaveTextContent("The provider doesn't declare the country; check its policy");
    expect(el).not.toHaveTextContent("Estados Unidos");
  });

  it("every available provider has a row, even if it can only say the location is unknown", () => {
    const allItems = [...CONVERSATION_PROVIDERS, ...DECISION_PROVIDERS, ...SERVICE_PROVIDERS];
    expect(allItems.length, "a varredura não enxergou o catálogo").toBeGreaterThan(8);

    for (const selectedProvider of allItems) {
      const { unmount } = render(
        <OndeOTextoEProcessado provedor={selectedProvider} enderecoProprio={null} />,
      );
      const el = screen.getByTestId("onde-o-texto-e-processado");
      // The row must exist and contain text: `null` from the component fails here.
      expect(el.textContent?.trim().length, `${selectedProvider.id} ficou sem texto`).toBeGreaterThan(10);
      expect(el).toHaveTextContent("Where the text goes:");
      // The raw catalog code is never shown to the operator.
      expect(el).not.toHaveTextContent(/:\s*(US|CN|UE)\b/);
      unmount();
    }
  });
});
