import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { PontoDaEtiqueta } from "@/components/tags/PontoDaEtiqueta";
import { ProvedorDeCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-1" } }),
}));


const pintado = (el: HTMLElement) => {
  const style = el.getAttribute("style") ?? "";
  return style.replace(/\s/g, "");
};

function build(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProvedorDeCoresDasEtiquetas>{ui}</ProvedorDeCoresDasEtiquetas>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
});

afterEach(() => {
  cleanup();
});

describe("ChipDeEtiqueta", () => {
  it("Color the label when the vocabulary has a color for it (indifferent box)", async () => {
    get.mockResolvedValue({ data: [{ tag: "vip", cor: "#0091ff" }] });
    build(<ChipDeEtiqueta tag="VIP" />);

    await waitFor(() => expect(get).toHaveBeenCalledWith("/api/v1/tags/cores"));

    const chip = screen.getByText("VIP");
    await waitFor(() => expect(pintado(chip)).toContain("background-color"));
    expect(pintado(chip)).toContain("color:rgb(0,0,0)");
  });

  it("text turns white when the background is dark — the ruler decides, not the list", async () => {
    get.mockResolvedValue({ data: [{ tag: "vip", cor: "#3e63dd" }] });
    build(<ChipDeEtiqueta tag="vip" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    await waitFor(() => expect(pintado(screen.getByText("vip"))).toContain("background-color"));
    expect(pintado(screen.getByText("vip"))).toContain("color:rgb(255,255,255)");
  });

  it("label without color comes out exactly as it did before: gray, without inline style", async () => {
    get.mockResolvedValue({ data: [{ tag: "vip", cor: "#0091ff" }] });
    build(<ChipDeEtiqueta tag="obra" />);

    const chip = screen.getByText("obra");
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(chip.getAttribute("style")).toBeNull();
  });

  it("the color by PROP wins over the map — this is the case with the list on the Tags screen", async () => {


    get.mockResolvedValue({ data: [] });
    build(<ChipDeEtiqueta tag="obra" cor="#e54d2e" />);
    expect(pintado(screen.getByText("obra"))).toContain("background-color");
  });

  it("Outside the provider, the chip doesn't break — it just doesn't have color", () => {
    render(<ChipDeEtiqueta tag="vip" />);
    expect(screen.getByText("vip").getAttribute("style")).toBeNull();
  });

  it("the reading failure does not become an error on the screen: the chip turns gray", async () => {
    get.mockRejectedValue(new Error("500"));
    build(<ChipDeEtiqueta tag="vip" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.getByText("vip").getAttribute("style")).toBeNull();
  });
});

describe("TagPoint (the filter option)", () => {
  it("draws the dot in the label color", async () => {
    get.mockResolvedValue({ data: [{ tag: "vip", cor: "#ffb224" }] });
    const { container } = build(<PontoDaEtiqueta tag="vip" />);

    const point = await waitFor(() => {
      const el = container.querySelector("[data-ponto-da-etiqueta='vip']");
      if (!el) throw new Error("sem ponto ainda");
      return el as HTMLElement;
    });
    expect(pintado(point)).toContain("background-color");
  });

  it("without color, no dots are drawn — 'I didn't choose' doesn't turn into 'I chose gray'", async () => {
    get.mockResolvedValue({ data: [] });
    const { container } = build(<PontoDaEtiqueta tag="obra" />);
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(container.querySelector("[data-ponto-da-etiqueta]")).toBeNull();
  });
});
