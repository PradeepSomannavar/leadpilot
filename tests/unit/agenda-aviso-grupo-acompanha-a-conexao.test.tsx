import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EstadoDaTelaDoAvisoDeAgendamento } from "@/lib/agenda/tela-do-aviso-de-agendamento";

const { consulta: query, salvar: save, grupos: groups } = vi.hoisted(() => ({
  consulta: vi.fn(),
  salvar: vi.fn(),
  grupos: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("@/hooks/agenda/useAvisoDeAgendamento", () => ({
  CHAVE_DO_AVISO_DE_AGENDAMENTO: ["agenda-aviso-de-agendamento"],
  useAvisoDeAgendamento: () => query(),
  useGruposDaConexao: (id: string | null) => groups(id),
  useSalvarAvisoDeAgendamento: () => ({ mutateAsync: save, isPending: false }),
  useTestarAvisoDeAgendamento: () => ({ mutateAsync: vi.fn(), isPending: false, data: undefined }),
}));

import { AvisoDeAgendamento } from "@/app/app/agenda/avisos/_components/AvisoDeAgendamento";

const CONNECTION_OWN = "11111111-1111-4111-8111-111111111111";
const CONNECTION_OF_CASE = "22222222-2222-4222-8222-222222222222";
const GROUP_OF_OWN = "120363000000000001@g.us";

function state(): EstadoDaTelaDoAvisoDeAgendamento {
  return {
    config: {
      usa_numero_do_aviso_de_caso: false,
      channel_session_id: CONNECTION_OWN,
      telefone: "+5531998966398",
      grupo: GROUP_OF_OWN,
      ligado: true,
      atualizado_em: "2026-10-25T12:00:00.000Z",
    },
    aviso_de_caso: { destino_mascarado: "+55 31 9****-6398", channel_session_id: CONNECTION_OF_CASE },
    conexoes: [
      { id: CONNECTION_OWN, nome: "Calendar", status: "WORKING", aceitaMensagemLivre: true },
      { id: CONNECTION_OF_CASE, nome: "Plantão", status: "WORKING", aceitaMensagemLivre: true },
    ],
    entregas: [],
    fuso: "America/Sao_Paulo",
  } as EstadoDaTelaDoAvisoDeAgendamento;
}

function build() {
  query.mockReturnValue({ data: state(), isLoading: false, error: null });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AvisoDeAgendamento />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  save.mockResolvedValue({});
  groups.mockImplementation((id: string | null) => ({
    data:
      id === CONNECTION_OWN
        ? [{ chatId: GROUP_OF_OWN, subject: "Equipe da agenda", presente: true }]
        : [],
    isLoading: false,
    isError: false,
  }));
});
afterEach(cleanup);

describe("the warning group tracks the connection sending", () => {
  it("control: without changing the connection, saving sends the saved group", async () => {
    build();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      usa_numero_do_aviso_de_caso: false,
      channel_session_id: CONNECTION_OWN,
      grupo: GROUP_OF_OWN,
    });
  });

  it("calling 'use the same number as the case notice' switches the connection and the PUT leaves without the group from the previous connection", async () => {
    build();
    fireEvent.click(screen.getByRole("switch", { name: "Use the same number as the case alert" }));

    expect(groups).toHaveBeenLastCalledWith(CONNECTION_OF_CASE);

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      usa_numero_do_aviso_de_caso: true,
      grupo: null,
    });
  });

  it("another connection's group does not appear as 'Saved group' after switching", () => {
    build();
    fireEvent.click(screen.getByRole("switch", { name: "Use the same number as the case alert" }));
    expect(screen.queryByText("Group saved")).toBeNull();
  });
});
