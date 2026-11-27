import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as ModuloDeEtapas from "@/hooks/followup/useEtapasDeGatilho";
import type { EtapaDeGatilho } from "@/hooks/followup/useEtapasDeGatilho";

const getMock = vi.fn();
const patchMock = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...a: unknown[]) => getMock(...a),
    patch: (...a: unknown[]) => patchMock(...a),
  },
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));

/** Stages come from the hook, not the network: this measures the UI, not the fetch. */
let triggerStages: EtapaDeGatilho[] = [];
vi.mock("@/hooks/followup/useEtapasDeGatilho", async (importOriginal) => {
  const real = await importOriginal<typeof ModuloDeEtapas>();
  return { ...real, useEtapasDeGatilho: () => ({ etapas: triggerStages, carregando: false, falhou: false }) };
});

import { TriggerConfigControl } from "./TriggerConfigControl";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

/** `delay: null` — otherwise Radix Select can exceed Vitest's timeout under load. */
const makeUser = () => userEvent.setup({ delay: null });

const FLOW = "66666666-6666-4666-8666-666666666666";
const ORCAMENTO = "aaaaaaaa-1111-4111-8111-111111111111";
const NEGOTIATION = "bbbbbbbb-2222-4222-8222-222222222222";
const STAGE_IN_OTHER_PIPELINE = "cccccccc-3333-4333-8333-333333333333";

const STAGES: EtapaDeGatilho[] = [
  { stageId: ORCAMENTO, stageName: "Orçamento enviado", pipelineId: "funil-1", pipelineName: "Sales", isPerda: false, settingsDoFunil: null },
  { stageId: NEGOTIATION, stageName: "Negociação", pipelineId: "funil-1", pipelineName: "Sales", isPerda: false, settingsDoFunil: null },
  { stageId: STAGE_IN_OTHER_PIPELINE, stageName: "Triagem", pipelineId: "funil-2", pipelineName: "Suporte", isPerda: false, settingsDoFunil: null },
];

/** The saved stage trigger without the new option — today's production state. */
const STAGE_TRIGGER = { kind: "stage_change", params: { stage_id: ORCAMENTO } };
const SILENCE_TRIGGER = { kind: "silence", params: { threshold_minutes: 180 } };

function renderForm(triggerConfig: Record<string, unknown>) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } } })}>
      <TriggerConfigControl flowId={FLOW} triggerConfig={triggerConfig} />
    </QueryClientProvider>,
  );
}

async function openPanel(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByTestId("trigger-config-button"));
  return screen.getByTestId("trigger-config-panel");
}

function patchBody(): Record<string, unknown> {
  expect(patchMock).toHaveBeenCalledTimes(1);
  const [, body] = patchMock.mock.calls[0]!;
  return (body as { trigger_config: Record<string, unknown> }).trigger_config;
}

beforeEach(() => {
  vi.clearAllMocks();
  triggerStages = STAGES;
  getMock.mockResolvedValue({ data: [] });
  patchMock.mockResolvedValue({ data: { id: FLOW } });
});

describe("the 'move card when the customer replies' option (#3974)", () => {
  it("appears on the stage trigger with a readable label beside cancel-on-reply", async () => {
    const user = makeUser();
    renderForm(STAGE_TRIGGER);
    await openPanel(user);

    expect(screen.getByLabelText("When the customer replies, move the card to")).toBeInTheDocument();
    // The existing option remains in the same window.
    expect(screen.getByLabelText("Cancel if the lead replies")).toBeInTheDocument();
  });

  it("defaults to 'do not move': reopening an existing trigger adds no new behavior", async () => {
    const user = makeUser();
    renderForm(STAGE_TRIGGER);
    await openPanel(user);

    expect(screen.getByTestId("trigger-move-on-reply")).toHaveTextContent("Don't move the card");
  });

  it("saves `move_to_stage_on_reply` after selecting a stage", async () => {
    const user = makeUser();
    renderForm(STAGE_TRIGGER);
    await openPanel(user);

    await user.click(screen.getByTestId("trigger-move-on-reply"));
    await user.click(await screen.findByRole("option", { name: /Negociação/ }));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    const trigger = patchBody();
    expect(trigger).toMatchObject({
      kind: "stage_change",
      params: { stage_id: ORCAMENTO },
      move_to_stage_on_reply: NEGOTIATION,
    });
  });

  it("does NOT save the key when no stage is selected — the engine reads absence as 'do not move'", async () => {
    const user = makeUser();
    renderForm(STAGE_TRIGGER);
    await openPanel(user);

    // Change another field to enable Save.
    await user.click(screen.getByLabelText("Cancel if the lead replies"));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    expect(patchBody()).not.toHaveProperty("move_to_stage_on_reply");
  });

  it("offers only stages from the SAME pipeline as the trigger stage (cross-pipeline moves are rejected)", async () => {
    const user = makeUser();
    renderForm(STAGE_TRIGGER);
    await openPanel(user);

    await user.click(screen.getByTestId("trigger-move-on-reply"));

    expect(await screen.findByRole("option", { name: /Negociação/ })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /Triagem/ })).toBeNull();
  });

  it("does not appear on the silence trigger, which has no card", async () => {
    const user = makeUser();
    renderForm(SILENCE_TRIGGER);
    await openPanel(user);

    expect(screen.queryByTestId("trigger-move-on-reply")).toBeNull();
  });
});
