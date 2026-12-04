import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get } }));

import { Faturamento } from "@/app/app/faturamento/_client";
import { CatalogoFinanceiro } from "@/app/app/settings/tenant/financeiro/_client";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";


const team = [
  { user_id: "pessoa-azul", full_name: "Técnica Azul", role: "agent" },
  { user_id: "pessoa-sem-nome", full_name: null, role: "agent" },
];
const responsible = ["pessoa-azul", "pessoa-sem-nome", "pessoa-desconhecida", null];

function InboxWithTeam() {
  const members = useAssignableMembers(true);
  return <p>{members.isSuccess ? "Equipe carregada no atendimento" : "Carregando equipe"}</p>;
}

async function serviceInSameCache() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = render(<InboxWithTeam />, { wrapper });
  await screen.findByText("Equipe carregada no atendimento");
  return view;
}

beforeEach(() => {
  get.mockReset();
  get.mockImplementation(async (url: string) => {
    if (url === "/api/v1/team/assignable") return { data: team };
    if (url.endsWith("/regras_de_comissao"))
      return {
        data: responsible
          .filter((id) => id !== null)
          .map((id, i) => ({
            id: `regra-${i}`,
            name: "Rótulo anterior",
            attendant_user_id: id,
            event_type_id: null,
            percent: 10,
          })),
      };

    if (url.startsWith("/api/v1/reports/comercial")) return { data: { sem_dados: true } };
    if (url.startsWith("/api/v1/reports/financeiro?"))
      return {
        data: {
          de: "2026-10-01",
          ate: "2026-10-27",
          entradas_cents: 0,
          saidas_cents: 0,
          saldo_cents: 0,
          comandas_finalizadas: 0,
          comandas_estornadas: 0,
          faturado_cents: 0,
          ticket_medio_cents: 0,
          por_forma: [],
          por_servico: [],
          por_cliente: [],
          por_profissional: responsible.map((id) => ({
            attendant_user_id: id,
            itens: 1,
            comissao_cents: 100,
          })),
        },
      };
    return { data: [] };
  });
});

describe("financial names in the contract shared with the service", () => {
  it("Commission shows full_name in options and rules, with a single ruler for those without a name (#3023)", async () => {
    const view = await serviceInSameCache();
    view.rerender(<CatalogoFinanceiro podeEditar comissaoDisponivel />);
    const people = await screen.findByRole("combobox", { name: "Person" });
    expect(await within(people).findByRole("option", { name: "Técnica Azul" })).toHaveValue(
      "pessoa-azul",
    );


    expect(within(people).getByRole("option", { name: "Agent CIHS" })).toHaveValue(
      "pessoa-sem-nome",
    );
    const titulo = screen.getByRole("heading", { name: "Commission", level: 2 });
    const section = titulo.closest("section")!;
    expect(
      await within(section).findByText("Técnica Azul · 10%", { selector: "span" }),
    ).toBeVisible();


    expect(within(section).getAllByText("someone · 10%")).toHaveLength(1);
    expect(within(section).getAllByText("Agent CIHS · 10%")).toHaveLength(1);
  });

  it("Billing names the person by their full_name; null and unknown follow «No responsible»", async () => {
    const view = await serviceInSameCache();
    view.rerender(<Faturamento podeLancar={false} moedaDaOrg="BRL" />);
    const name = await screen.findByRole("cell", { name: /^Técnica Azul$/ });
    const table = name.closest("table")!;


    expect(
      within(table).getAllByRole("cell", { name: /^No owner$/ }),
    ).toHaveLength(2);
    expect(
      within(table).getAllByRole("cell", { name: /^Agent CIHS$/ }),
    ).toHaveLength(1);
  });
});
