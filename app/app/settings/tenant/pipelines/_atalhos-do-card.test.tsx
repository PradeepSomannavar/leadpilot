// app/app/settings/tenant/pipelines/_atalhos-do-card.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { EditorDeAtalhos } from "./_atalhos-do-card";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

describe("EditorDeAtalhos — a forma da discagem", () => {
  it("atalho `tel:` oferece a escolha, com `completo` como padrão", () => {
    render(
      <EditorDeAtalhos
        valor={[{ rotulo: "Turn on", icone: "telefone", url: "tel:{{telefone}}" }]}
        onChange={() => {}}
      />,
    );
    const discagem = screen.getByRole("combobox", { name: /Shortcut dialing 1/ });
    expect(discagem).toHaveTextContent("With the country code");
  });

  it("atalho `tel:` já escolhido mostra a forma gravada", () => {
    render(
      <EditorDeAtalhos
        valor={[
          { rotulo: "Turn on", icone: "telefone", url: "tel:{{telefone}}", discagem: "sem_pais" },
        ]}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole("combobox", { name: /Shortcut dialing 1/ })).toHaveTextContent(
      "Without the country code (area code + number)",
    );
  });

  it("atalho `https://` não mostra a escolha — ali o telefone é dado, não alvo de discagem", () => {
    render(
      <EditorDeAtalhos
        valor={[
          { rotulo: "Tirar pedido", icone: "carrinho", url: "https://p.exemplo.com/?c={{telefone}}" },
        ]}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByRole("combobox", { name: /Shortcut dialing/ })).toBeNull();
  });
});
