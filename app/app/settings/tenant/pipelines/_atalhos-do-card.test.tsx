// app/app/settings/tenant/pipelines/_atalhos-do-card.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ShortcutsEditor } from "./_atalhos-do-card";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (chave: string) => chave }));

describe("EditorDeAtalhos — dialing format", () => {
  it("a `tel:` shortcut offers the choice with `completo` as default", () => {
    render(
      <ShortcutsEditor
        valor={[{ rotulo: "Turn on", icone: "telefone", url: "tel:{{telefone}}" }]}
        onChange={() => {}}
      />,
    );
    const discagem = screen.getByRole("combobox", { name: /Shortcut dialing 1/ });
    expect(discagem).toHaveTextContent("With the country code");
  });

  it("an existing `tel:` shortcut shows the saved format", () => {
    render(
      <ShortcutsEditor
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

  it("an `https://` shortcut hides the choice — the phone is data, not a dialing target", () => {
    render(
      <ShortcutsEditor
        valor={[
          { rotulo: "Tirar pedido", icone: "carrinho", url: "https://p.exemplo.com/?c={{telefone}}" },
        ]}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByRole("combobox", { name: /Shortcut dialing/ })).toBeNull();
  });
});
