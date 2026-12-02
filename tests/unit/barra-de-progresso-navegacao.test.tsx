/* eslint-disable @next/next/no-html-link-for-pages */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

import { BarraDeProgressoNavegacao } from "@/components/shell/BarraDeProgressoNavegacao";

let mockPathname = "/app/inbox";
vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
  useSearchParams: () => new URLSearchParams(),
}));

describe("BarraDeProgressoNavegacao", () => {
  afterEach(() => {
    cleanup();
    mockPathname = "/app/inbox";
  });

  it("remains hidden during initial assembly", () => {
    const { container } = render(<BarraDeProgressoNavegacao />);
    expect(container.firstChild).toBeNull();
  });

  it("activates immediately when clicking a link to another internal route", () => {
    const { container } = render(
      <div>
        <BarraDeProgressoNavegacao />
        <a href="/app/contacts">Contatos</a>
      </div>,
    );

    const link = screen.getByRole("link", { name: "Contatos" });
    fireEvent.click(link);

    const bar = container.querySelector("[aria-hidden='true']");
    expect(bar).not.toBeNull();
  });

  it("does not activate when clicking on link to the same current route", () => {
    const { container } = render(
      <div>
        <BarraDeProgressoNavegacao />
        <a href="/app/inbox">Inbox Atual</a>
      </div>,
    );

    const link = screen.getByText("Inbox Atual");
    fireEvent.click(link);

    const bar = container.querySelector("[aria-hidden='true']");
    expect(bar).toBeNull();
  });

  it("you still know where you are AFTER browsing", () => {
    const tree = () => (
      <div>
        <BarraDeProgressoNavegacao />
        <a href="/app/contacts">Contatos</a>
      </div>
    );
    const { container, rerender } = render(tree());

    mockPathname = "/app/contacts";
    rerender(tree());

    fireEvent.click(screen.getByRole("link", { name: "Contatos" }));

    expect(
      container.querySelector("[aria-hidden='true']"),
      "a barra acendeu para a rota em que o usuário já está",
    ).toBeNull();
  });
});
