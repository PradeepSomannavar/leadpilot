import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";



beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

import type { EstadoDoAviso } from "@/hooks/ai/useAvisoDeCaso";

const query = vi.fn();
const saveRegistered = vi.fn(async (body: Record<string, unknown>) => undefined);
vi.mock("@/hooks/ai/useAvisoDeCaso", () => ({
  CHAVE_DO_AVISO: ["ai-aviso-de-caso"],
  useAvisoDeCaso: () => query(),
  useSalvarAvisoDeCaso: () => ({ mutateAsync: saveRegistered, isPending: false }),
  useRemoverAvisoDeCaso: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useTestarAvisoDeCaso: () => ({ mutateAsync: vi.fn(), isPending: false, data: undefined }),
}));

beforeEach(() => saveRegistered.mockClear());

import { AvisoNoWhatsApp } from "@/app/app/ai/cases/avisos/_components/AvisoNoWhatsApp";

const CHANNEL_QR = "11111111-1111-4111-8111-111111111111";
const CHANNEL_OFFICIAL = "22222222-2222-4222-8222-222222222222";

const LOOP_EMPTY = {
  comAviso: { casos: 0, respondidos: 0, medianaMinutos: null },
  semAviso: { casos: 0, respondidos: 0, medianaMinutos: null },
  medianaAteOAvisoMinutos: null,
};

function state(patch: Partial<EstadoDoAviso> = {}): EstadoDoAviso {
  return {
    config: {
      channel_session_id: CHANNEL_QR,
      telefone: "+5531998966398",
      rotulo: "Ana's on-call shift",
      ligado: true,
      resposta_whatsapp_habilitada: false,
      atualizado_em: "2026-09-18T12:00:00.000Z",
      destino_modo: "fixo",
    },


    equipe: [],
    conexoes: [
      { id: CHANNEL_QR, nome: "Plantão", status: "WORKING", aceitaMensagemLivre: true, atendeClientes: false },
      { id: CHANNEL_OFFICIAL, nome: "Oficial", status: "WORKING", aceitaMensagemLivre: false, atendeClientes: true },
    ],
    avisos: [],
    pode_ligar: true,
    entregas: [],
    laco: LOOP_EMPTY,
    ...patch,
  };
}

function build(date: EstadoDoAviso | undefined, extra: { isLoading?: boolean; error?: unknown } = {}) {
  query.mockReturnValue({ data: date, isLoading: extra.isLoading ?? false, error: extra.error ?? null });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <AvisoNoWhatsApp />
    </QueryClientProvider>,
  );
}

describe("the connection selector", () => {
  it("only offers those who send free texts — the capacity, never the provider", () => {
    build(state());


    expect(screen.queryByText("Oficial")).toBeNull();
  });

  it("without any suitable connection, the selector is disabled", () => {
    build(
      state({
        conexoes: [
          { id: CHANNEL_OFFICIAL, nome: "Oficial", status: "WORKING", aceitaMensagemLivre: false, atendeClientes: true },
        ],
        config: null,
      }),
    );


    expect(screen.getByLabelText("Connection that sends alerts")).toBeDisabled();
  });
});

describe("the official number with approved model (migration 9094)", () => {
  const TEMPLATE = {
    id: "33333333-3333-4333-8333-333333333333",
    nome: "aviso_da_equipe",
    idioma: "pt_BR",
    corpo: "🔔 Aviso do CRM\n\n{{1}}\n\nAbra o CRM.",
  };
  const officialWithTemplate = {
    id: CHANNEL_OFFICIAL,
    nome: "Oficial",
    status: "WORKING",
    aceitaMensagemLivre: false,
    atendeClientes: false,
    modelos: [TEMPLATE],
  };
  const configOfficial = (template_id: string | null) => ({
    channel_session_id: CHANNEL_OFFICIAL,
    telefone: "+5531900000001",
    rotulo: null,
    ligado: false,
    resposta_whatsapp_habilitada: false,
    modelo_id: template_id,
    atualizado_em: "2026-10-23T12:00:00.000Z",
    destino_modo: "fixo" as const,
  });

  it("chosen, it asks for the model and shows a preview of the text that will appear", () => {
    build(state({ conexoes: [officialWithTemplate], config: configOfficial(TEMPLATE.id) }));
    expect(screen.getByTestId("bloco-do-modelo")).toBeInTheDocument();
    expect(screen.getByTestId("previa-do-modelo").textContent).toContain("{{1}}");

    expect(screen.getByRole("switch", { name: "Receive alerts on WhatsApp" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("Without the chosen model, it won't turn on or save", () => {
    build(state({ conexoes: [officialWithTemplate], config: configOfficial(null) }));
    expect(screen.getByTestId("bloco-do-modelo")).toBeInTheDocument();
    expect(screen.queryByTestId("previa-do-modelo")).toBeNull();
    expect(screen.getByRole("switch", { name: "Receive alerts on WhatsApp" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("the SAVED connection whose model is no longer valid remains in the selector, and says what is missing", () => {
    build(state({ conexoes: [{ ...officialWithTemplate, modelos: [] }], config: configOfficial(TEMPLATE.id) }));
    expect(screen.getByTestId("conexao-sem-modelo").textContent).toContain("This connection has no approved template with one variable.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "Receive alerts on WhatsApp" })).toBeDisabled();
  });

  it("free text connection does not require any template", () => {
    build(state({ conexoes: [state().conexoes[0]!, officialWithTemplate] }));
    expect(screen.queryByTestId("bloco-do-modelo")).toBeNull();
  });

  it("the model block becomes a sentence, with the path to creating a", () => {
    build(
      state({
        conexoes: [officialWithTemplate],
        config: configOfficial(null),
        avisos: [{ codigo: "oficial_sem_modelo", bloqueia: true, dados: { conexao: "Oficial", modelos: 1 } }],
      }),
    );
    const block = screen.getByTestId("alerta-oficial_sem_modelo");
    expect(block.dataset.bloqueia).toBe("sim");
    expect(block.textContent).toContain("Choose one of its templates with a single variable below — the alert goes inside it.");
  });
});

describe("status warnings become phrases", () => {
  it("each code has its own block, and the block is marked in the DOM", () => {
    build(
      state({
        avisos: [
          { codigo: "sem_endereco_publico", bloqueia: true },
          { codigo: "conexao_atende_clientes", bloqueia: false, dados: { conexao: "Plantão" } },
        ],
      }),
    );
    const lock = screen.getByTestId("alerta-sem_endereco_publico");
    expect(lock.dataset.bloqueia).toBe("sim");
    expect(lock.textContent).toContain("The system's public address hasn't been configured yet, so the alert's link wouldn't open anything.");

    const alert = screen.getByTestId("alerta-conexao_atende_clientes");
    expect(alert.dataset.bloqueia).toBe("nao");

    expect(alert.textContent).toContain("It works — but a number dedicated to alerts is safer.");
  });

  it("the warm-up shows the NUMBERS, which is the missing information", () => {
    build(
      state({
        avisos: [
          {
            codigo: "aquecimento",
            bloqueia: false,
            dados: { enviadosHoje: 7, teto: 20, fimEm: "2026-10-12T12:00:00.000Z" },
          },
        ],
      }),
    );
    const block = screen.getByTestId("aquecimento-de-hoje");
    expect(block.textContent).toContain("7");
    expect(block.textContent).toContain("20");
    expect(block.textContent).toContain("12/10");
  });

  it("the disposal says the total and the date — never a number that the bank doesn't keep", () => {
    build(
      state({
        avisos: [
          {
            codigo: "descarte_acontecendo",
            bloqueia: false,
            dados: { ignoradas: 3, ultimaEm: "2026-09-17T15:30:00.000Z" },
          },
        ],
      }),
    );
    const block = screen.getByTestId("descarte-de-hoje");
    expect(block.textContent).toContain("3");
    expect(block.textContent).toContain("09/17");
  });

  it("the disposal text follows the option to respond to cases via WhatsApp", () => {
    const discard = (commands: number) =>
      state({
        avisos: [
          {
            codigo: "descarte_acontecendo",
            bloqueia: false,
            dados: { ignoradas: 3, ultimaEm: "2026-09-17T15:30:00.000Z", comandos: commands },
          },
        ],
      });
    const { unmount } = build(discard(0));
    expect(screen.getByTestId("alerta-descarte_acontecendo").textContent).toContain(
      "Whoever replies to that number doesn't become a conversation, doesn't become a contact, and doesn't reach the CRM.",
    );
    expect(screen.getByTestId("alerta-descarte_acontecendo").textContent).not.toContain("RESPONDER");
    unmount();
    build(discard(1));
    expect(screen.getByTestId("alerta-descarte_acontecendo").textContent).toContain("RESPONDER");
  });

  it("healthy installation shows no warning block", () => {
    build(state());
    expect(screen.queryByTestId("alertas-do-aviso")).toBeNull();
  });
});

describe("the switch and test button", () => {
  it("the switch is stuck when the rule says it cannot be turned on", () => {
    build(state({ pode_ligar: false, config: null }));
    expect(screen.getByRole("switch", { name: "Receive alerts on WhatsApp" })).toBeDisabled();
  });

  it("Without a public address, the switch is locked EVEN with a saved connection and number", () => {


    build(
      state({
        pode_ligar: false,
        avisos: [{ codigo: "sem_endereco_publico", bloqueia: true }],
      }),
    );
    expect(screen.getByRole("switch", { name: "Receive alerts on WhatsApp" })).toBeDisabled();
  });

  it("with everything in order the switch unlocks", () => {
    build(state());
    expect(screen.getByRole("switch", { name: "Receive alerts on WhatsApp" })).toBeEnabled();
  });

  it("the test button is only active with a SAVEd configuration", () => {
    build(state({ config: null }));
    expect(screen.getByRole("button", { name: /test/i })).toBeDisabled();

    build(state());
    expect(screen.getAllByRole("button", { name: /test/i }).at(-1)).toBeEnabled();
  });

  it("the trial price is written BEFORE the click", () => {
    build(state());
    expect(screen.getByText(/counts toward that number's daily limit/i)).toBeInTheDocument();
  });
});

describe("the delivery list", () => {
  it("empty, explains what will appear there — and doesn't pretend that everything is fine", () => {
    build(state());
    const empty = screen.getByTestId("entregas-vazias");
    expect(empty.textContent).toContain("No case alerts in this list yet.");
    expect(empty.textContent).toContain("Attempts show up here when the assistant opens a case, even if they fail.");
    expect(screen.getByRole("heading", { name: "Latest case alerts" })).toBeInTheDocument();
    expect(screen.getByText(/the result of handoff-to-human alerts/i).textContent)
      .toContain("corresponding item in the Alert center");
  });

  it("shows the situation, the MASKED destination and the error phrase", () => {
    build(
      state({
        entregas: [
          {
            id: "e1",
            case_id: "c1",
            update_event_id: null,
            destino_mascarado: "••••6398",
            status: "falhou",
            erro_codigo: "teto_diario_do_numero",
            tentativas: 3,
            enviado_em: null,
            created_at: "2026-09-17T10:00:00.000Z",
          },
          {
            id: "e2",
            case_id: "c1",
            update_event_id: "u1",
            destino_mascarado: "••••6398",
            status: "enviado",
            erro_codigo: null,
            tentativas: 1,
            enviado_em: "2026-09-17T11:00:00.000Z",
            created_at: "2026-09-17T11:00:00.000Z",
          },
        ],
      }),
    );
    const list = screen.getByTestId("lista-de-entregas");
    expect(list.textContent).toContain("••••6398");
    expect(list.textContent).toContain("The number that sends alerts reached the daily limit of the warm-up period.");
    expect(list.querySelectorAll("li")[0]?.textContent).toContain("Opening");
    expect(list.querySelectorAll("li")[1]?.textContent).toContain("Client reply");

    expect(list.textContent).not.toContain("998966398");
  });
});

describe("what the screen says without anyone asking", () => {
  it("tells when the case notice comes out again, when it doesn't, and separates it from the transfer episode", () => {
    build(state());
    const noticeOfCase = screen.getByText(/again when it records the client's reply/i);
    expect(noticeOfCase.textContent).toContain("this second alert doesn't go out");
    expect(noticeOfCase.textContent).toContain("follow-up continues in the Notification center");
    const transfer = screen.getByText(/on handoffs to human support/i);
    expect(transfer.textContent).toContain("one alert attempt per episode");
    expect(transfer.textContent).toContain("without a conversation summary");
    expect(transfer.textContent).toContain(
      "After automatic support resumes, a new handoff can trigger another alert",
    );
    expect(transfer.textContent).toContain("Check the result in the Alert center");
    expect(transfer.textContent).toContain("reply to the customer through the CRM");
  });

  it("the no-sample loopback says there is no sample, and shows zero", () => {
    build(state());
    const loop = screen.getByTestId("laco-do-aviso");
    expect(loop.textContent).toContain("There aren't enough cases in the last 30 days to compare yet.");
    expect(loop.textContent).not.toContain("0 min");
  });

  it("with sample, the two groups appear side by side", () => {
    build(
      state({
        laco: {
          comAviso: { casos: 4, respondidos: 3, medianaMinutos: 12 },
          semAviso: { casos: 6, respondidos: 5, medianaMinutos: 190 },
          medianaAteOAvisoMinutos: 1,
        },
      }),
    );
    const loop = screen.getByTestId("laco-do-aviso");
    expect(loop.textContent).toContain("12 min");
    expect(loop.textContent).toContain("190 min");
  });
});

describe("removing the recipient (issue #3338)", () => {
  it("only appears with SAVED configuration — before that there is nothing to remove", () => {
    build(state({ config: null }));
    expect(screen.queryByRole("button", { name: /Remove recipient/i })).toBeNull();

    build(state());
    expect(
      screen.getAllByRole("button", { name: /Remove recipient/i }).at(-1),
    ).toBeInTheDocument();
  });

  it("the confirmation says the consequence BEFORE deleting, and gives you how to go back", () => {
    build(state());
    fireEvent.click(screen.getByRole("button", { name: "Remove recipient" }));

    const block = screen.getByTestId("confirmar-remocao");
    expect(block.textContent).toContain("The alert settings are deleted and this number goes back to being a regular number:");


    expect(block.textContent).toContain("Calendar");
    expect(block.textContent).toContain("Message to the team");
    expect(screen.getByRole("button", { name: "Keep" })).toBeInTheDocument();


    fireEvent.click(screen.getByRole("button", { name: "Keep" }));
    expect(screen.queryByTestId("confirmar-remocao")).toBeNull();
  });

  it("removal is ANOTHER thing than the switch: the screen says so", () => {
    build(state());
    expect(screen.getByText(/leaves the settings and goes back into the Inbox/i)).toBeInTheDocument();
  });
});

describe("the screen degrades without lying", () => {
  it("reading failure does not turn into linkable empty form", () => {
    build(undefined, { error: new Error("boom") });
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByText(/Couldn't open this screen right now\./i)).toBeInTheDocument();
  });
});

describe("the team member who is also a customer (#3900)", () => {
  it("the team pad says his number STILL goes into the CRM", () => {
    build(
      state({
        config: {
          channel_session_id: CHANNEL_QR,
          telefone: "+5531998966398",
          rotulo: "Ana's on-call shift",
          ligado: true,
          resposta_whatsapp_habilitada: false,
          atualizado_em: "2026-09-18T12:00:00.000Z",
          destino_modo: "responsavel",
        },
        equipe: [
          {
            user_id: "5f000000-0000-4000-8000-00000000a001",
            nome: "Ana",
            whatsapp: "+5531998887777",
          },
        ],
      }),
    );
    const phrase = screen.getByTestId("membro-que-tambem-e-cliente");
    expect(phrase.textContent).toContain("In that case the number still receives the alert and keeps coming into the CRM:");
    expect(phrase.textContent).toContain("unlike an internal number, which stops turning into a conversation.");
  });
});

describe("team WhatsApp when there is no saved configuration yet (#3935)", () => {
  const ATTENDANT = "5f000000-0000-4000-8000-00000000b001";
  const NUMBER_OF_ATTENDANT = "+5531988883935";
  const NUMBER_OF_NOTICE = "+5531977773935";

  function withoutConfiguration(patch: Partial<EstadoDoAviso> = {}) {
    return build(
      state({
        config: null,
        equipe: [{ user_id: ATTENDANT, nome: "Ana", whatsapp: NUMBER_OF_ATTENDANT }],
        ...patch,
      }),
    );
  }


  async function fillESave() {
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByLabelText("Connection that sends alerts"));
    await user.click(await screen.findByRole("option", { name: "Plantão" }));
    fireEvent.change(screen.getByLabelText("Number that receives alerts"), {
      target: { value: NUMBER_OF_NOTICE },
    });
    await user.click(screen.getByRole("button", { name: "Save" }));
  }

  function bodySent() {
    return saveRegistered.mock.calls[0]![0] as unknown as {
      responsaveis: Array<{ user_id: string; whatsapp?: string | null }>;
    };
  }

  it("the draft starts from the RECORDED numbers, not from empty fields", async () => {
    withoutConfiguration();
    await fillESave();

    const bodyLocal = bodySent();
    expect(bodyLocal.responsaveis).toHaveLength(1);
    expect(bodyLocal.responsaveis[0]!.user_id).toBe(ATTENDANT);


    expect(bodyLocal.responsaveis[0]!.whatsapp).toBe(NUMBER_OF_ATTENDANT);
  });

  it("whoever doesn't have a number goes as `null` — deleting it on purpose is still possible", async () => {
    withoutConfiguration({ equipe: [{ user_id: ATTENDANT, nome: "Ana", whatsapp: null }] });
    await fillESave();

    expect(bodySent().responsaveis[0]!.whatsapp).toBeNull();
  });

  it("the team that could not be read appears as failed, not as \"there is no one\"", () => {
    build(
      state({
        config: { ...state().config!, destino_modo: "responsavel" },
        equipe: [],
        equipe_indisponivel: true,
      }),
    );

    expect(screen.getByTestId("equipe-indisponivel").textContent).toContain("Refresh the page before saving:");

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.queryByText("There are no other people in this organization yet.")).toBeNull();
  });

  it("control: with the LIDA team and empty, the phrase is as usual and the save works", () => {
    build(
      state({
        config: { ...state().config!, destino_modo: "responsavel" },
        equipe: [],
        equipe_indisponivel: false,
      }),
    );

    expect(screen.queryByTestId("equipe-indisponivel")).toBeNull();
    expect(screen.getByText("There are no other people in this organization yet.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });
});
