import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { linksParaExibir } from "@/lib/leads/links-de-contato";

import { ListaDeLinks } from "./ListaDeLinks";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

describe("Link list", () => {
  it("Renders one link per network with href, a new tab and safe rel", () => {
    render(
      <ListaDeLinks
        links={[
          { tipo: "instagram", href: "https://www.instagram.com/loja" },
          { tipo: "site", href: "https://exemplo.com.br/" },
        ]}
      />,
    );

    const instagram = screen.getByRole("link", { name: "Open Instagram" });
    expect(instagram).toHaveAttribute("href", "https://www.instagram.com/loja");
    expect(instagram).toHaveAttribute("target", "_blank");
    expect(instagram).toHaveAttribute("rel", "noopener noreferrer");
    expect(instagram).toHaveTextContent("IG");
    expect(screen.getByRole("link", { name: "Open Website" })).toHaveAttribute(
      "href",
      "https://exemplo.com.br/",
    );
  });

  it("An empty list renders nothing", () => {
    const { container } = render(<ListaDeLinks links={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("⭐ javascript: stored in custom_fields never becomes href — reading discards it before rendering", () => {
    const { container } = render(
      <ListaDeLinks links={linksParaExibir({ link_site: "javascript:alert(1)" })} />,
    );

    expect(container).toBeEmptyDOMElement();
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("⭐ Self-defense: even without the reader, javascript: never becomes a clickable link", () => {
    render(
      <ListaDeLinks
        links={[
          { tipo: "site", href: "javascript:alert(1)" },
          { tipo: "instagram", href: "https://www.instagram.com/loja" },
        ]}
      />,
    );

    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://www.instagram.com/loja");
  });

  it("aoClicarNoLink receives the click — the card hook for stopPropagation", () => {
    const onClick = vi.fn();
    render(
      <ListaDeLinks
        links={[{ tipo: "site", href: "https://exemplo.com.br/" }]}
        aoClicarNoLink={onClick}
      />,
    );

    fireEvent.click(screen.getByRole("link", { name: "Open Website" }));

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
