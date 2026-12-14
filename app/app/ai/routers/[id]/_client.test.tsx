import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const {
  authMock,
  flowsMock,
  testeMock,
  updateMock,
  saveMock,
  pipelinesMock,
  stagesMock,
  estagiosMock: pipelineStagesMock,
  routerDataMock,
  refreshMock,
} = vi.hoisted(() => ({
  authMock: vi.fn(),
  flowsMock: vi.fn(),
  // An explicit return type prevents tsc from inferring the default `undefined`
  // and rejecting test mockReturnValue calls (#2415).
  pipelinesMock: vi.fn((): { data: unknown } => ({ data: undefined })),
  stagesMock: vi.fn((): { data: unknown } => ({ data: undefined })),
  // #2569 — stages for the saved pipeline, via the lightweight route (`/pipelines/<id>/stages`).
  estagiosMock: vi.fn(
    (_id?: string | null): { data: unknown; isPending?: boolean } => ({ data: undefined }),
  ),
  testeMock: vi.fn(() => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, data: undefined as unknown })),
  updateMock: vi.fn(async () => ({})),
  saveMock: vi.fn(async () => ({})),
  // #2415 — what React Query returns on refetch: undefined means no cached query.
  routerDataMock: vi.fn((): { data: unknown } => ({ data: undefined })),
  // #4340 — stable across renders so the test can observe the refresh after moving.
  refreshMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: refreshMock }) }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: authMock, usePermission: () => true, useActiveOrgCountry: () => "BR" }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/followup/useFollowupFlows", () => ({ useFollowupFlows: flowsMock }));
// #2155 — the destination pipeline/stage selector uses the SAME hooks as webhooks.
// Without this mock, rendering fails with "No QueryClient set" (there is no provider here).
vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  usePipelines: pipelinesMock,
  usePipelineStages: stagesMock,
}));
vi.mock("@/hooks/ai/useRouters", () => {
  const mut = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useRouter: () => routerDataMock(),
    useUpdateRouter: () => ({ mutate: vi.fn(), mutateAsync: updateMock, isPending: false }),
    useDeleteRouter: mut,
    useSaveMembers: () => ({ mutate: vi.fn(), mutateAsync: saveMock, isPending: false }),
    useTestRouter: testeMock,
    // #2569 — the editor fetches saved-pipeline stages through this hook, with
    // the pipeline ID identifying WHICH stages are valid.
    usePipelineStageSummaries: (id: string | null) => pipelineStagesMock(id),
  };
});

import { RouterEditorClient } from "./_client";

afterEach(cleanup);

function renderEditor() {
  return render(
    <RouterEditorClient
      routerId="r1"
      initialState={{
        router: {
          id: "r1",
          name: "Router",
          channel_session_id: "s1",
          is_active: true,
          config: {},
          fallback_agent_id: null,
          passagem_ao_cliente: null,
        },
        members: [
          {
            id: "m1",
            agent_id: "a1",
            intent_name: "financiamento",
            intent_description: "quer financiar",
            examples: [],
            position: 0,
            flow_pointer_id: null,
          } as never,
        ],
      }}
      agents={[{ id: "a1", name: "Agent" }]}
      channelSessions={[]}
      classifierModels={[]}
    />,
  );
}

describe("intent flow selector × module", () => {
  it("hides the selector and does not fetch flows when the module is disabled", () => {
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    flowsMock.mockReturnValue({ data: undefined });
    renderEditor();
    // Positive control: the intent was rendered.
    expect(screen.getByDisplayValue("financiamento")).toBeTruthy();
    expect(screen.queryByTestId("seletor-de-roteiro")).toBeNull();
    expect(flowsMock).toHaveBeenCalledWith(expect.objectContaining({ enabled: false }));
  });

  it("shows the selector when the module is enabled", () => {
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: ["fluxos_atendimento"] } });
    flowsMock.mockReturnValue({ data: [{ id: "f1", name: "Sign-up" }] });
    renderEditor();
    expect(screen.getByTestId("seletor-de-roteiro")).toBeTruthy();
  });
});

describe("router context size", () => {
  it("shows four messages for a legacy router and saves eight when selected by an admin", async () => {
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    flowsMock.mockReturnValue({ data: undefined });
    updateMock.mockClear();
    renderEditor();
    const field = screen.getByLabelText("Previous messages for routing");
    expect(field).toHaveValue(4);
    fireEvent.change(field, { target: { value: "8" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({ context_message_count: 8 }) }));
  });
});

describe("Test classification with Jev (Jev wave 2, section 2.2)", () => {
  const RESULT = {
    intent_name: "financiamento",
    confidence: 0.82,
    min_confidence: 0.6,
    agent_id: "a1",
    agent_name: "Agente Financiamento",
  };
  const DO_JEV = {
    estado: "observando" as const,
    respondeu: true,
    intent_name: "suporte",
    confidence: 0.91,
    agent_id: "a2",
    agent_name: "Agente Suporte",
    decide: false,
  };

  function withResult(data: unknown) {
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    flowsMock.mockReturnValue({ data: undefined });
    testeMock.mockReturnValue({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, data });
    renderEditor();
  }

  it("keeps the usual screen without Jev's side when Jev is disabled", () => {
    withResult({ ...RESULT, jev: null });
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).toBe("Agente Financiamento");
    expect(screen.queryByTestId("teste-com-o-jev")).toBeNull();
  });

  it("shows both choices side by side in observe mode; your AI's choice handles the conversation", () => {
    withResult({ ...RESULT, jev: DO_JEV });
    expect(screen.getByTestId("teste-escolha-da-ia").textContent).toContain("Agente Financiamento");
    expect(screen.getByTestId("teste-escolha-da-ia").textContent).toContain("82%");
    expect(screen.getByTestId("teste-escolha-do-jev").textContent).toContain("Agente Suporte");
    expect(screen.getByTestId("teste-escolha-do-jev").textContent).toContain("suporte · 91%");
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).toBe("Agente Financiamento");
    expect(screen.getByTestId("teste-quem-decide").textContent).toMatch(/only observes/);
  });

  it("uses Jev's choice to handle the conversation in decide mode", () => {
    withResult({ ...RESULT, jev: { ...DO_JEV, estado: "decidindo", decide: true } });
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).toBe("Agente Suporte");
    expect(screen.getByTestId("teste-quem-decide").textContent).toMatch(/in production, its choice counts, and your AI stays on standby\./);
  });

  it("distinguishes a skipped fallback from a missing response in on-demand mode", () => {
    withResult({ ...RESULT, confidence: null, ia_consultada: false, modo_roteador: "sob_demanda", jev: { ...DO_JEV, estado: "decidindo", decide: true } });
    expect(screen.getByTestId("teste-escolha-da-ia").textContent).toContain("There was no need to consult the usual AI.");
    expect(screen.getByTestId("teste-quem-decide").textContent).toContain("Jev decided on its own; the usual AI wasn't called.");
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).toBe("Agente Suporte");
  });

  it("explains the low-confidence fallback in on-demand mode even when Jev responded", () => {
    withResult({ ...RESULT, ia_consultada: true, modo_roteador: "sob_demanda", jev: { ...DO_JEV, confidence: 0.3, estado: "decidindo", decide: false } });
    expect(screen.getByTestId("teste-quem-decide").textContent).toContain("Jev needed a fallback.");
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).toBe("Agente Financiamento");
  });

  it("does not use Jev's choice without your AI in decide mode (R2)", () => {
    withResult({
      ...RESULT,
      intent_name: null,
      confidence: null,
      agent_id: null,
      agent_name: null,
      jev: { ...DO_JEV, estado: "decidindo", decide: false },
    });
    expect(screen.getByTestId("teste-escolha-da-ia").textContent).toContain("did not respond");
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).not.toContain("Agente Suporte");
    expect(screen.getByTestId("teste-quem-decide").textContent).toMatch(/Jev decides this task, but without your AI’s response, the usual rule applies — never Jev alone\./);
  });

  it("shows only Jev's result above in decide mode; below-minimum AI confidence does not claim the default would apply", () => {
    withResult({ ...RESULT, confidence: 0.4, jev: { ...DO_JEV, estado: "decidindo", decide: true } });
    const result = screen.getByTestId("teste-resultado");
    expect(result.textContent).not.toMatch(/would fall into standard support/);
    expect(result.textContent).toContain("Intent: suporte");
    expect(result.textContent).toContain("91%");
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).toBe("Agente Suporte");

  // Control: Jev below the threshold is the one that would fall back to the default.
    cleanup();
    withResult({ ...RESULT, jev: { ...DO_JEV, confidence: 0.3, estado: "decidindo", decide: true } });
    expect(screen.getByTestId("teste-resultado").textContent).toMatch(/30% — below the minimum of 60%/);
  });

  it("uses the usual rule when neither your AI nor Jev responds in decide mode", () => {
    withResult({
      ...RESULT,
      intent_name: null,
      confidence: null,
      agent_id: null,
      agent_name: null,
      jev: {
        ...DO_JEV,
        estado: "decidindo",
        decide: false,
        respondeu: false,
        intent_name: null,
        confidence: null,
        agent_id: null,
        agent_name: null,
      },
    });
    const decisionExplanation = screen.getByTestId("teste-quem-decide").textContent;
    expect(decisionExplanation).toMatch(/Jev decides this task, but without your AI’s response, the usual rule applies — never Jev alone\./);
    expect(decisionExplanation).not.toMatch(/your AI would decide/);
  });

  it("uses your AI's response in production when Jev does not respond in decide mode", () => {
    withResult({
      ...RESULT,
      jev: { ...DO_JEV, estado: "decidindo", decide: false, respondeu: false, intent_name: null, confidence: null, agent_id: null, agent_name: null },
    });
    expect(screen.getByTestId("teste-quem-decide").textContent).toMatch(/in production, your AI would decide in its place\./);
    expect(screen.getByTestId("teste-agente-que-atenderia").textContent).toBe("Agente Financiamento");
  });

  it("uses the usual rule when your AI does not respond in observe mode", () => {
    withResult({ ...RESULT, intent_name: null, confidence: null, agent_id: "a9", agent_name: "Agente Reserva", jev: DO_JEV });
    const decisionExplanation = screen.getByTestId("teste-quem-decide").textContent;
    expect(decisionExplanation).toMatch(/only observes/);
    expect(decisionExplanation).toMatch(/Without your AI’s response, in production the usual rule applies:/);
    expect(decisionExplanation).not.toMatch(/your AI’s choice counts/);
  });

  it("marks your AI's below-minimum choice the same way as Jev's", () => {
    withResult({ ...RESULT, confidence: 0.42, jev: { ...DO_JEV, estado: "decidindo", decide: true } });
    expect(screen.getByTestId("teste-escolha-da-ia").textContent).toMatch(/42% — below the minimum/);
  });

  it("shows that Jev did not respond when enabled, without inventing a confidence score", () => {
    withResult({
      ...RESULT,
      jev: { ...DO_JEV, respondeu: false, intent_name: null, confidence: null, agent_id: null, agent_name: null },
    });
    expect(screen.getByTestId("teste-escolha-do-jev").textContent).toContain("did not respond");
    expect(screen.getByTestId("teste-escolha-do-jev").textContent).not.toContain("%");
  // Link to the reason shown on Jev's card.
    expect(within(screen.getByTestId("teste-escolha-do-jev")).getByRole("link", { name: "See the reason on Jev’s card" })).toHaveAttribute(
      "href",
      "/app/ai/providers",
    );
  });
});

describe("router pipeline/stage destination (#2415)", () => {
  const ROUTER_FIXTURE = {
    id: "r1",
    name: "Router",
    channel_session_id: "s1",
    is_active: true,
    config: {},
    fallback_agent_id: null,
    passagem_ao_cliente: null,
  };
  // Legacy SSR arrived WITHOUT the destination fields (the issue being fixed).
  const MEMBER_WITHOUT_DESTINATION = {
    id: "m1",
    agent_id: "a1",
    intent_name: "financiamento",
    intent_description: "quer financiar",
    examples: [],
    position: 0,
    flow_pointer_id: null,
  } as never;
  // The complete detail API response already selected both fields.
  const MEMBER_WITH_DESTINATION = {
    id: "m1",
    agent_id: "a1",
    intent_name: "financiamento",
    intent_description: "quer financiar",
    examples: [],
    position: 0,
    flow_pointer_id: null,
    pipeline_id: "p1",
    stage_id: "e1",
  } as never;

  function element() {
    return (
      <RouterEditorClient
        routerId="r1"
        initialState={{ router: ROUTER_FIXTURE, members: [MEMBER_WITHOUT_DESTINATION] }}
        agents={[{ id: "a1", name: "Agent" }]}
        channelSessions={[]}
        classifierModels={[]}
      />
    );
  }

  function withOrgPipelines() {
    routerDataMock.mockReturnValue({ data: undefined });
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    flowsMock.mockReturnValue({ data: undefined });
    pipelinesMock.mockReturnValue({ data: { data: [{ id: "p1", name: "Funil Vendas" }] } });
  // #2569 — destination stages come from the pipeline route (`useEstagiosDoFunil`),
  // not the entire board.
    pipelineStagesMock.mockReturnValue({ data: [{ id: "e1", name: "Prospecting" }], isPending: false });
  }

  it("rehydrates the destination draft from the complete API response on refetch", () => {
    withOrgPipelines();
    const { rerender } = render(element());
  // Negative control: legacy SSR starts without a destination.
    expect(screen.getByRole("combobox", { name: "Destination pipeline (optional)" })).toHaveTextContent(
      "No destination — just choose the agent",
    );
  // Refetch returns pipeline_id + stage_id (the API response).
    routerDataMock.mockReturnValue({ data: { router: ROUTER_FIXTURE, members: [MEMBER_WITH_DESTINATION] } });
    rerender(element());
    expect(screen.getByRole("combobox", { name: "Destination pipeline (optional)" })).toHaveTextContent("Funil Vendas");
    expect(screen.getByRole("combobox", { name: "Destination stage" })).toHaveTextContent("Prospecting");
  });

  it("does not overwrite pending local edits on refetch", () => {
    withOrgPipelines();
    const { rerender } = render(element());
    fireEvent.change(screen.getByDisplayValue("financiamento"), { target: { value: "financiamento novo" } });
    routerDataMock.mockReturnValue({ data: { router: ROUTER_FIXTURE, members: [MEMBER_WITH_DESTINATION] } });
    rerender(element());
  // Preserve local edits; refetch must not erase what the person just entered.
    expect(screen.getByDisplayValue("financiamento novo")).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Destination pipeline (optional)" })).toHaveTextContent(
      "No destination — just choose the agent",
    );
  });
});

describe("saved pipeline/stage destination on first render (#2569)", () => {
  const ROUTER_FIXTURE = {
    id: "r1",
    name: "Router",
    channel_session_id: "s1",
    is_active: true,
    config: {},
    fallback_agent_id: null,
    passagem_ao_cliente: null,
  };
  const MEMBER_WITH_PIPELINE_AND_STAGE = {
    id: "m1",
    agent_id: "a1",
    intent_name: "financiamento",
    intent_description: "quer financiar",
    examples: [],
    position: 0,
    flow_pointer_id: null,
    pipeline_id: "p1",
    stage_id: "e1",
  } as never;
  const MEMBER_WITH_PIPELINE_NO_STAGE = {
    ...(MEMBER_WITH_PIPELINE_AND_STAGE as unknown as Record<string, unknown>),
    stage_id: null,
  } as never;
  const MEMBER_WITHOUT_PIPELINE = {
    ...(MEMBER_WITH_PIPELINE_AND_STAGE as unknown as Record<string, unknown>),
    pipeline_id: null,
    stage_id: null,
  } as never;

  function element(members: unknown) {
    return (
      <RouterEditorClient
        routerId="r1"
        initialState={{ router: ROUTER_FIXTURE as never, members: members as never }}
        agents={[{ id: "a1", name: "Agent" }]}
        channelSessions={[]}
        classifierModels={[]}
      />
    );
  }

  const pipeline = () => screen.getByRole("combobox", { name: "Destination pipeline (optional)" });
  const stage = () => screen.getByRole("combobox", { name: "Destination stage" });

  function cleanBaseline() {
    saveMock.mockClear();
    routerDataMock.mockReturnValue({ data: undefined });
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    flowsMock.mockReturnValue({ data: undefined });
  }

/** Actual state when the screen opens: pipeline and stage lists have not returned yet. */
  function beforeLists() {
    pipelinesMock.mockReturnValue({ data: undefined });
    pipelineStagesMock.mockReturnValue({ data: undefined, isPending: true });
  }

/** After `/pipelines` and `/pipelines/<id>/stages` respond. */
  function withLists() {
    pipelinesMock.mockReturnValue({ data: { data: [{ id: "p1", name: "Funil Vendas" }] } });
    pipelineStagesMock.mockImplementation((id?: string | null) => ({
      data: id === "p1" ? [{ id: "e1", name: "Prospecting" }] : [],
      isPending: false,
    }));
  }

  beforeAll(() => {
  // Radix Select uses pointer capture and scrollIntoView; jsdom implements neither.
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.setPointerCapture ??= () => {};
    Element.prototype.releasePointerCapture ??= () => {};
    Element.prototype.scrollIntoView ??= () => {};
  });

  it("keeps the trigger populated and shows the stage selector when pipeline and stage are saved", () => {
    cleanBaseline();
    beforeLists();
    const { rerender } = render(element([MEMBER_WITH_PIPELINE_AND_STAGE]));

  // First render, before the lists load: a destination IS saved. An empty
  // trigger used to be read as "no destination"—the remaining issue.
    expect(pipeline().textContent).toBe("Selected pipeline");
    expect(pipeline().textContent).not.toContain("No destination");
  // The stage selector depends on the PIPELINE, not on the stage list loading.
    expect(stage()).toBeTruthy();

    withLists();
    rerender(element([MEMBER_WITH_PIPELINE_AND_STAGE]));
  // No clicks: the saved pipeline and stage names are displayed.
    expect(pipeline().textContent).toBe("Funil Vendas");
    expect(stage().textContent).toBe("Prospecting");
  // Stages were requested for the intent's pipeline.
    expect(pipelineStagesMock).toHaveBeenCalledWith("p1");
  });

  it("shows the saved pipeline and \"First open stage\" when its stage is null", () => {
    cleanBaseline();
    beforeLists();
    const { rerender } = render(element([MEMBER_WITH_PIPELINE_NO_STAGE]));

    expect(pipeline().textContent).toBe("Selected pipeline");
    expect(pipeline().textContent).not.toContain("No destination");
    expect(stage().textContent).toBe("First open stage");

    withLists();
    rerender(element([MEMBER_WITH_PIPELINE_NO_STAGE]));
    expect(pipeline().textContent).toBe("Funil Vendas");
    expect(stage().textContent).toBe("First open stage");
  });

  it("keeps \"No destination — just choose the agent\" and hides the stage selector without a pipeline", () => {
    cleanBaseline();
    withLists();
    render(element([MEMBER_WITHOUT_PIPELINE]));

    expect(pipeline().textContent).toBe("No destination — just choose the agent");
    expect(screen.queryByRole("combobox", { name: "Destination stage" })).toBeNull();
  });

  it("clears the stage when changing pipelines and sends the new pipeline_id with a null stage_id", async () => {
    const user = userEvent.setup();
    cleanBaseline();
    pipelinesMock.mockReturnValue({
      data: {
        data: [
          { id: "p1", name: "Funil Vendas" },
          { id: "p2", name: "Funil Suporte" },
        ],
      },
    });
  // One stage per pipeline: the stage from `p1` does not exist in `p2`.
    pipelineStagesMock.mockImplementation((id?: string | null) => ({
      data:
        id === "p1"
          ? [{ id: "e1", name: "Prospecting" }]
          : id === "p2"
            ? [{ id: "e2", name: "Negociação" }]
            : [],
      isPending: false,
    }));
    render(element([MEMBER_WITH_PIPELINE_AND_STAGE]));
    expect(stage().textContent).toBe("Prospecting");

    await user.click(pipeline());
    await user.click(await screen.findByRole("option", { name: "Funil Suporte" }));

  // The `p1` stage does not belong to `p2`: destination returns to "first open."
    expect(pipeline().textContent).toBe("Funil Suporte");
    expect(stage().textContent).toBe("First open stage");

    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(saveMock).toHaveBeenCalledWith([
      expect.objectContaining({ pipeline_id: "p2", stage_id: null }),
    ]);
  });
});

describe('sender rules', () => {
  it('loads the association and saves the phone change', () => {
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    flowsMock.mockReturnValue({ data: undefined });
    routerDataMock.mockReturnValue({ data: undefined });
    updateMock.mockClear();
    const agentId = '11111111-1111-4111-8111-111111111111';
    const fallback = '22222222-2222-4222-8222-222222222222';
    render(<RouterEditorClient routerId="r1" initialState={{
      router: { id: 'r1', name: 'R', channel_session_id: 's1', is_active: true, fallback_agent_id: fallback, passagem_ao_cliente: null,
        config: { sender_routes: [{ phone: '+5511999998888', agent_id: agentId }] } }, members: [],
    }} agents={[{ id: agentId, name: 'Secretária' }, { id: fallback, name: 'Paciente' }]} channelSessions={[]} classifierModels={[]} />);
    const phone = screen.getByLabelText('Phone with country code');
    expect(phone).toHaveValue('+5511999998888');
    fireEvent.change(phone, { target: { value: '+5511888887777' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save$/ }));
    expect(updateMock).toHaveBeenCalledWith(expect.objectContaining({ config: expect.objectContaining({
      sender_routes: [{ phone: '+5511888887777', agent_id: agentId }],
    }) }));
  });
});

describe("#4340 — move the router to the replacement number", () => {
  function renderRemovedNumber(availableNumbers: Array<{ id: string; rotulo: string }>) {
    authMock.mockReturnValue({ activeOrg: { modulos_ligados: [] } });
    flowsMock.mockReturnValue({ data: undefined });
    routerDataMock.mockReturnValue({ data: undefined });
    updateMock.mockClear();
    return render(
      <RouterEditorClient
        routerId="r1"
        initialState={{
          router: {
            id: "r1",
            name: "Roteador do atendimento",
            channel_session_id: "s1",
            is_active: true,
            config: {},
            fallback_agent_id: null,
            passagem_ao_cliente: null,
          },
          members: [],
        }}
        agents={[]}
  // s1 is not among the available channels: the old number was archived.
        channelSessions={[]}
        classifierModels={[]}
        numeroRemovido
        numerosLivres={availableNumbers}
      />,
    );
  }

  it("preselects the only available number so the move takes one click", async () => {
    renderRemovedNumber([{ id: "s2", rotulo: "Atendimento · 5511999999999" }]);

    const button = screen.getByTestId("mover-roteador-de-numero") as HTMLButtonElement;
  // There is no second field: the only possible destination is already
  // selected, so the button starts enabled and the action takes one click.
    expect(button.disabled).toBe(false);

    fireEvent.click(button);

    expect(updateMock, "o clique não pediu a mudança do roteador").toHaveBeenCalledWith({
      channel_session_id: "s2",
    });
  // The notice and badge come from SSR: without refresh, "number removed"
  // would remain on screen next to the success toast.
    await waitFor(() =>
      expect(refreshMock, "a tela não recarregou o SSR depois de mover").toHaveBeenCalled(),
    );
  });

  it("explains when no number is available instead of offering an impossible destination", () => {
    renderRemovedNumber([]);

    expect(screen.queryByTestId("mover-roteador-de-numero")).toBeNull();
    expect(screen.getByText("No free number to move to: connect the new number in Channels.")).toBeTruthy();
  });
});
