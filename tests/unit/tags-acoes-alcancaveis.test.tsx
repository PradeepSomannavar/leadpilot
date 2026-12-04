import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { LinhaDeVocabulario } from "@/lib/schemas/tags";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { PainelDeTags } from "@/app/app/settings/tags/_painel";

const VIP: LinhaDeVocabulario = {
  tag: "vip",
  uso_em_contatos: 3,
  uso_em_leads: 2,
  uso_em_conversas: 1,
  em_regras: 2,
  cor: null,
  descricao: null,
  no_vocabulario: true,
};

function build() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <PainelDeTags tags={[VIP]} idioma="en" />
    </QueryClientProvider>,
  );
}

describe("tag panel on cell phone", () => {
  it("the table rolls inside a wrapper instead of being cut by the Card", () => {
    build();
    const table = screen.getByRole("table");
    expect(table.parentElement).toHaveClass("overflow-x-auto");

    expect(table.parentElement?.parentElement).toHaveClass("overflow-hidden");
  });

  it("Leads, Conversations and Rules come out below md, header and cell", () => {
    build();
    for (const name of ["Leads", "Conversations", "Agent rules"]) {
      expect(screen.getByRole("columnheader", { name: name })).toHaveClass("max-md:hidden");
    }
    const celulas = screen.getAllByRole("cell");

    expect(celulas.map((c) => c.classList.contains("max-md:hidden"))).toEqual([
      false,
      false,
      true,
      true,
      true,
      false,
    ]);
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });
});
