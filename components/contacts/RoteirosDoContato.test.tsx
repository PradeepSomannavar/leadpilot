import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ auth: vi.fn(), hook: vi.fn(), escolher: vi.fn() }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: deps.auth }));
vi.mock("@/hooks/contacts/useRoteirosDoContato", () => ({ useRoteirosDoContato: deps.hook }));
vi.mock("@/hooks/contacts/useEscolherNegocioDoRoteiro", () => ({
  useEscolherNegocioDoRoteiro: () => deps.escolher(),
}));

import { RoteirosDoContato } from "./RoteirosDoContato";

beforeEach(() => {
  vi.clearAllMocks();
  deps.escolher.mockReturnValue({ mutate: vi.fn(), isPending: false });
  deps.hook.mockReturnValue({
    isLoading: false,
    data: [
      {
        enrollment_id: "e1",
        nome: "Sign-up",
        status: "coletando",
        iniciado_em: "2026-09-24T10:00:00Z",
        concluido_em: null,
        campos: [
          { key: "nome_completo", label: "Full name", valor: "Lia Mendes" },
          { key: "cpf", label: "CPF", valor: null },
        ],
      },
    ],
  });
});

describe("Contact scripts", () => {
  it("Module disabled: nothing on screen and no request", () => {
    deps.auth.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    const { container } = render(<RoteirosDoContato contactId="c1" />);
    expect(container.innerHTML).toBe("");
    expect(deps.hook).toHaveBeenCalledWith("c1", false);
  });

  it("Enabled: script name, readable status and every question with its answer", () => {
    deps.auth.mockReturnValue({ activeOrg: { modulos_ligados: ["fluxos_atendimento"] } });
    render(<RoteirosDoContato contactId="c1" />);
    expect(screen.getByText("Sign-up")).toBeTruthy();
    expect(screen.getByText("Collecting script responses")).toBeTruthy();
    expect(screen.getByTestId("roteiro-campo-nome_completo").textContent).toContain("Lia Mendes");
    expect(screen.getByTestId("roteiro-campo-cpf").textContent).toContain("not answered");
  });
});

describe("RoteirosDoContato — deal selection (#3363)", () => {
  const scriptWith = (deal: unknown) => ({
    isLoading: false,
    data: [
      {
        enrollment_id: "e1",
        nome: "Qualificação",
        status: "coletando",
        iniciado_em: "2026-09-24T10:00:00Z",
        concluido_em: null,
        campos: [{ key: "destino_viagem", label: "Destino", valor: null, onde: "negocio" }],
        negocio: deal,
      },
    ],
  });

  beforeEach(() => {
    deps.auth.mockReturnValue({ activeOrg: { modulos_ligados: ["fluxos_atendimento"] } });
  });

  it("Two open deals: REQUIRES a choice without a default", () => {
    deps.hook.mockReturnValue(
      scriptWith({
        vinculo: null,
        candidatos: [
          { id: "l1", titulo: "Viagem Chile" },
          { id: "l2", titulo: "Viagem Bahia" },
        ],
        escolha_pendente: true,
      }),
    );
    render(<RoteirosDoContato contactId="c1" />);

    const selector = screen.getByTestId("roteiro-escolha-do-negocio") as HTMLSelectElement;
    expect(selector).toBeTruthy();
    expect(selector.value).toBe("");
    expect((screen.getByTestId("roteiro-confirmar-negocio") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Viagem Bahia")).toBeTruthy();
  });

  it("Choosing sends the selected card's lead_id", async () => {
    const mutate = vi.fn();
    deps.escolher.mockReturnValue({ mutate, isPending: false });
    deps.hook.mockReturnValue(
      scriptWith({
        vinculo: null,
        candidatos: [
          { id: "l1", titulo: "Viagem Chile" },
          { id: "l2", titulo: "Viagem Bahia" },
        ],
        escolha_pendente: true,
      }),
    );
    render(<RoteirosDoContato contactId="c1" />);

    await userEvent.selectOptions(screen.getByTestId("roteiro-escolha-do-negocio"), "l2");
    await userEvent.click(screen.getByTestId("roteiro-confirmar-negocio"));

    expect(mutate).toHaveBeenCalledWith({ enrollmentId: "e1", leadId: "l2" });
  });

  it("A single deal requires no question and identifies the destination", () => {
    deps.hook.mockReturnValue(
      scriptWith({
        vinculo: { id: "l1", titulo: "Viagem Chile" },
        candidatos: [{ id: "l1", titulo: "Viagem Chile" }],
        escolha_pendente: false,
      }),
    );
    render(<RoteirosDoContato contactId="c1" />);

    expect(screen.queryByTestId("roteiro-escolha-do-negocio")).toBeNull();
    expect(screen.getByTestId("roteiro-negocio-fixado").textContent).toContain("Viagem Chile");
  });
});
