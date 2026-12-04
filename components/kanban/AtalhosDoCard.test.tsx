// components/kanban/AtalhosDoCard.test.tsx
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AtalhosDoNegocio } from "./AtalhosDoCard";

const contact = vi.hoisted(() => ({
  atual: null as Record<string, unknown> | null,
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/contacts/useContact", () => ({
  useContact: () => ({ data: contact.atual ? { data: contact.atual } : undefined }),
}));

function withContact(fields: Record<string, unknown> | null) {
  contact.atual = {
    id: "contato-1",
    name: "Maria Silva",
    display_name: null,
    phone_number: "+55 11 99999-9999",
    email: "maria@exemplo.com",
    custom_fields: fields ?? {},
  };
}

const SHORTCUTS = [
  { rotulo: "Turn on", icone: "telefone" as const, url: "tel:{{telefone}}" },
  {
    rotulo: "Tirar pedido",
    icone: "carrinho" as const,
    url: "https://pedidos.exemplo.com/?cliente={{erp_id}}",
  },
];

const DEAL = { id: "lead-1", custom_fields: { erp_id: "ERP-4471" } };

describe("AtalhosDoNegocio — card button strip", () => {
  it("Renders buttons with constructed href and a whitespace-free `tel:`", () => {
    withContact({});
    render(<AtalhosDoNegocio atalhos={SHORTCUTS} lead={DEAL} contactId="contato-1" />);

    const enable = screen.getByRole("link", { name: /Turn on/ });
    expect(enable).toHaveAttribute("href", "tel:+5511999999999");
    expect(enable).not.toHaveAttribute("target");

    const request = screen.getByRole("link", { name: /Tirar pedido/ });
    expect(request).toHaveAttribute("href", "https://pedidos.exemplo.com/?cliente=ERP-4471");
    expect(request).toHaveAttribute("target", "_blank");
    expect(request).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("`sem_pais` renders area code + number — the format dialed by PABX (#3487, second slice)", () => {
    contact.atual = {
      id: "contato-1",
      name: "Maria Silva",
      display_name: null,
      phone_number: "+55 11 98888-7777",
      email: null,
      custom_fields: {},
    };
    render(
      <AtalhosDoNegocio
        atalhos={[{ rotulo: "Turn on", icone: "telefone", url: "tel:{{telefone}}", discagem: "sem_pais" }]}
        lead={DEAL}
        contactId="contato-1"
      />,
    );
    expect(screen.getByRole("link", { name: /Turn on/ })).toHaveAttribute("href", "tel:11988887777");
  });

  it("Externally stored `javascript:` does NOT become a screen link", () => {
    withContact({});
    const { container } = render(
      <AtalhosDoNegocio
        atalhos={[{ rotulo: "Armadilha", icone: "link", url: "javascript:alert(1)" }]}
        lead={DEAL}
        contactId="contato-1"
      />,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(screen.queryByTestId("atalhos-do-negocio")).toBeNull();
  });

  it("A button without data does NOT appear — neither disabled nor empty", () => {
    contact.atual = {
      id: "contato-1",
      name: "Maria Silva",
      display_name: null,
      phone_number: null,
      email: null,
      custom_fields: {},
    };
    render(<AtalhosDoNegocio atalhos={SHORTCUTS} lead={DEAL} contactId="contato-1" />);

    expect(screen.queryByRole("link", { name: /Turn on/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Tirar pedido/ })).toBeInTheDocument();
  });

  it("Without ANY resolvable data, the strip does not exist in DOM", () => {
    contact.atual = {
      id: "contato-1",
      name: null,
      display_name: null,
      phone_number: null,
      email: null,
      custom_fields: {},
    };
    const { container } = render(
      <AtalhosDoNegocio atalhos={SHORTCUTS} lead={null} contactId="contato-1" />,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.innerHTML).toBe("");
  });

  it("A pipeline without shortcuts neither fetches a contact nor renders anything", () => {
    contact.atual = null;
    const { container } = render(
      <AtalhosDoNegocio atalhos={[]} lead={DEAL} contactId="contato-1" />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("`{{documento}}` comes from the contact field; without it the button does not appear", () => {
    withContact({ cpf: "123.456.789-09" });
    const boleto = [
      { rotulo: "Segunda via", icone: "boleto" as const, url: "https://fin.exemplo.com/?doc={{documento}}" },
    ];
    const { rerender } = render(
      <AtalhosDoNegocio atalhos={boleto} lead={DEAL} contactId="contato-1" />,
    );
    expect(screen.getByRole("link", { name: /Segunda via/ })).toHaveAttribute(
      "href",
      "https://fin.exemplo.com/?doc=123.456.789-09",
    );

    withContact({});
    rerender(<AtalhosDoNegocio atalhos={boleto} lead={DEAL} contactId="contato-1" />);
    expect(screen.queryByRole("link", { name: /Segunda via/ })).toBeNull();
  });
});
