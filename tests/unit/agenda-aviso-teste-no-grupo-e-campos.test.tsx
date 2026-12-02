import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ResultadoDoTesteDeAgendamento } from "@/hooks/agenda/useAvisoDeAgendamento";
import type { EstadoDaTelaDoAvisoDeAgendamento } from "@/lib/agenda/tela-do-aviso-de-agendamento";

const { consulta: query, testar: sendTest, toast, resultado: result } = vi.hoisted(() => ({
  consulta: vi.fn(),
  testar: vi.fn(),
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
  resultado: { atual: undefined as ResultadoDoTesteDeAgendamento | undefined },
}));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/agenda/useAvisoDeAgendamento", () => ({
  CHAVE_DO_AVISO_DE_AGENDAMENTO: ["agenda-aviso-de-agendamento"],
  useAvisoDeAgendamento: () => query(),
  useGruposDaConexao: (id: string | null) => ({
    data: id ? [{ chatId: GROUP, subject: "Equipe da agenda", presente: true }] : [],
    isLoading: false,
    isError: false,
  }),
  useSalvarAvisoDeAgendamento: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTestarAvisoDeAgendamento: () => ({ mutateAsync: sendTest, isPending: false, data: result.atual }),
}));

import { AvisoDeAgendamento } from "@/app/app/agenda/avisos/_components/AvisoDeAgendamento";

const CONNECTION = "11111111-1111-4111-8111-111111111111";
const GROUP = "120363000000000001@g.us";

function state(config: Partial<NonNullable<EstadoDaTelaDoAvisoDeAgendamento["config"]>> | null = {}) {
  return {
    config:
      config === null
        ? null
        : {
            usa_numero_do_aviso_de_caso: false,
            channel_session_id: CONNECTION,
            telefone: "+5531998966398",
            grupo: GROUP,
            ligado: true,
            atualizado_em: "2026-10-25T12:00:00.000Z",
            ...config,
          },
    aviso_de_caso: null,
    conexoes: [{ id: CONNECTION, nome: "Calendar", status: "WORKING", aceitaMensagemLivre: true }],
    entregas: [],
    fuso: "America/Sao_Paulo",
  } as EstadoDaTelaDoAvisoDeAgendamento;
}

function build(e: EstadoDaTelaDoAvisoDeAgendamento = state()) {
  query.mockReturnValue({ data: e, isLoading: false, error: null });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AvisoDeAgendamento />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  result.atual = undefined;
});
afterEach(cleanup);

describe("'Send test' tells you where it went", () => {
  it("number and group: the message talks about both and the line names the group", async () => {
    const r: ResultadoDoTesteDeAgendamento = { enviado: true, destinoMascarado: "••••6398", grupo: { enviado: true } };
    sendTest.mockResolvedValue(r);
    result.atual = r;
    build();

    fireEvent.click(screen.getByRole("button", { name: /Send test/ }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Test alert sent to the number and the group. Check WhatsApp."),
    );
    expect(screen.getByTestId("teste-enviado-para").textContent).toBe(
      "Sent to ••••6398 and to the group Equipe da agenda",
    );
  });

  it("group that failed: the number is still sent and the group failure appears separately", async () => {
    sendTest.mockResolvedValue({
      enviado: true,
      destinoMascarado: "••••6398",
      grupo: { enviado: false, codigo: "falha_no_envio" },
    } satisfies ResultadoDoTesteDeAgendamento);
    build();

    fireEvent.click(screen.getByRole("button", { name: /Send test/ }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Test alert sent. Check the WhatsApp for that number."),
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(String(toast.error.mock.calls[0]?.[0])).toMatch(/^The test didn't reach the group\./);
  });



  it("number that did not leave and group that left: the number error and sending to the group appear both", async () => {
    const r: ResultadoDoTesteDeAgendamento = {
      enviado: false,
      codigo: "falha_no_envio",
      grupo: { enviado: true },
    };
    sendTest.mockResolvedValue(r);
    result.atual = r;
    build();

    fireEvent.click(screen.getByRole("button", { name: /Send test/ }));
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Test alert sent to the group. Check WhatsApp."),
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(String(toast.error.mock.calls[0]?.[0])).not.toMatch(/group/);
    expect(screen.getByTestId("teste-enviado-para").textContent).toBe("Sent to the group Equipe da agenda");
  });

  it("control: no group saved, the line only talks about the number", () => {
    result.atual = { enviado: true, destinoMascarado: "••••6398", grupo: null };
    build(state({ grupo: null }));
    expect(screen.getByTestId("teste-enviado-para").textContent).toBe("Sent to ••••6398");
  });
});

describe("the number without +55 gets a warning that does not block", () => {
  it("number from another country shows the question and Save remains free", () => {
    build(state({ telefone: "+15551234567" }));
    expect(screen.getByTestId("telefone-fora-do-brasil").textContent).toContain("Is it from outside Brazil?");
    expect(screen.getByRole("button", { name: "Save" })).not.toHaveProperty("disabled", true);
  });

  it("control: number with +55 does not show the question", () => {
    build();
    expect(screen.queryByTestId("telefone-fora-do-brasil")).toBeNull();
  });
});

describe("the stuck 'Receive notices' button tells you what's missing", () => {
  it("no configuration: connection and number are missing", () => {
    build(state(null));
    expect(screen.getByRole("switch", { name: "Receive appointment alerts on WhatsApp" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByTestId("o-que-falta-para-ligar").textContent).toBe(
      "To turn it on, choose the connection that sends and fill in the number that receives the alerts.",
    );
  });

  it("incomplete number: the number is missing", () => {
    build(state({ telefone: "+55319" }));
    expect(screen.getByTestId("o-que-falta-para-ligar").textContent).toBe(
      "To turn it on, fill in the full number that receives the alerts.",
    );
  });

  it("complete number and no connection chosen: only the connection is missing", () => {
    build(state({ channel_session_id: null, grupo: null }));
    expect(screen.getByRole("switch", { name: "Receive appointment alerts on WhatsApp" })).toHaveProperty(
      "disabled",
      true,
    );
    expect(screen.getByTestId("o-que-falta-para-ligar").textContent).toBe(
      "To turn it on, choose the connection that sends the alerts.",
    );
  });

  it("control: with connection and number, nothing appears", () => {
    build();
    expect(screen.queryByTestId("o-que-falta-para-ligar")).toBeNull();
  });
});
