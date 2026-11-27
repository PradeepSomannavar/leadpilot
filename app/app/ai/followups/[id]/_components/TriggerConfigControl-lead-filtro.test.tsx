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

/** Stages/pipelines come from the hook: this measures the UI, not the fetch. */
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
const SALES_STAGE = "aaaaaaaa-1111-4111-8111-111111111111";
const SALES_PIPELINE = "b1000000-0000-4000-8000-000000000001";
const SUPPORT_PIPELINE = "b1000000-0000-4000-8000-000000000002";

const STAGES: EtapaDeGatilho[] = [
  { stageId: SALES_STAGE, stageName: "New", pipelineId: SALES_PIPELINE, pipelineName: "Sales", isPerda: false, settingsDoFunil: null },
  { stageId: "cccccccc-3333-4333-8333-333333333333", stageName: "New", pipelineId: SUPPORT_PIPELINE, pipelineName: "Suporte", isPerda: false, settingsDoFunil: null },
];

/** The trigger as it exists in production today: with no filter. */
const CARD_TRIGGER = { kind: "lead_created" };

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

describe("the 'Lead created' trigger filter (#4587)", () => {
  it("offers pipeline and tag on the card trigger, defaulting to 'any'", async () => {
    const user = makeUser();
    renderForm(CARD_TRIGGER);
    await openPanel(user);

    expect(screen.getByTestId("trigger-lead-pipeline")).toHaveTextContent("Any pipeline");
    expect(screen.getByTestId("trigger-lead-tag")).toHaveValue("");
  });

  it("saves both pipeline and tag in trigger_config", async () => {
    const user = makeUser();
    renderForm(CARD_TRIGGER);
    await openPanel(user);

    await user.click(screen.getByTestId("trigger-lead-pipeline"));
    await user.click(await screen.findByRole("option", { name: "Sales" }));
    await user.type(screen.getByTestId("trigger-lead-tag"), "  VIP ");
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    expect(patchBody()).toMatchObject({
      kind: "lead_created",
      params: { pipeline_id: SALES_PIPELINE, tag: "vip" },
    });
  });

  it("saving WITHOUT a filter does not persist `params` — existing flows are unchanged", async () => {
    const user = makeUser();
    renderForm(CARD_TRIGGER);
    await openPanel(user);

// Change the existing switch only to enable Save.
    await user.click(screen.getByLabelText("Cancel if the lead replies"));
    await user.click(screen.getByTestId("trigger-config-save"));

    await waitFor(() => expect(patchMock).toHaveBeenCalledTimes(1));
    const trigger = patchBody();
    expect(trigger.kind).toBe("lead_created");
    expect(trigger).not.toHaveProperty("params");
  });

  it("reopening a filtered flow shows the selection without exposing a UUID", async () => {
    const user = makeUser();
    renderForm({ kind: "lead_created", params: { pipeline_id: SALES_PIPELINE, tag: "vip" } });

    const button = screen.getByTestId("trigger-config-button");
    expect(button).toHaveTextContent("Sales");
    expect(button).toHaveTextContent("vip");
    expect(button.textContent).not.toContain(SALES_PIPELINE);

    await openPanel(user);
    expect(screen.getByTestId("trigger-lead-pipeline")).toHaveTextContent("Sales");
    expect(screen.getByTestId("trigger-lead-tag")).toHaveValue("vip");
  });

  it("does not appear on the silence trigger, which has no card", async () => {
    const user = makeUser();
    renderForm({ kind: "silence", params: { threshold_minutes: 180 } });
    await openPanel(user);

    expect(screen.queryByTestId("trigger-lead-pipeline")).toBeNull();
    expect(screen.queryByTestId("trigger-lead-tag")).toBeNull();
  });
});
