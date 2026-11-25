import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { NODE_TYPES, type FlowGraph } from "@/lib/followup/graph-schema";
import type { RFNode } from "@/lib/followup/graph-mappers";

import { NodeConfigPanel } from "./NodeConfigPanel";
import { NODE_VISUALS } from "./nodes/nodeVisuals";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => false,
}));
    // The assignment list comes from a route; the form only needs a
    // display name here, and jsdom has no server.
vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({
    data: [{ user_id: "99999999-0000-4000-8000-000000000009", role: "agent", full_name: "Ana Souza" }],
  }),
}));

    // #2630 — pipeline stages come from a per-pipeline route (jsdom has no server);
    // this test measures the CONTROL, not stage loading.
const PIPELINE_STAGE = "11111111-1111-4111-8111-111111111111";
vi.mock("@/hooks/followup/useEtapasDeGatilho", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/hooks/followup/useEtapasDeGatilho")>();
  return {
    ...real,
    useEtapasDeGatilho: () => ({
      etapas: [
        {
          stageId: PIPELINE_STAGE,
          stageName: "Sent proposal",
          pipelineId: "funil-1",
          pipelineName: "Funil Comercial",
          isPerda: false,
          settingsDoFunil: null,
        },
      ],
      carregando: false,
      falhou: false,
    }),
  };
});

function noDe(type: (typeof NODE_TYPES)[number]): RFNode {
  const visual = NODE_VISUALS[type];
  return {
    id: `${type}-1`,
    type,
    position: { x: 0, y: 0 },
    data: { label: visual.defaultLabel, config: visual.defaultConfig() },
  };
}

function renderForm(type: (typeof NODE_TYPES)[number], onDelete = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NodeConfigPanel node={noDe(type)} onChange={() => {}} onDelete={onDelete} />
    </QueryClientProvider>,
  );
  return onDelete;
}

describe("NodeConfigPanel — delete node", () => {
  it.each(NODE_TYPES)("offers Delete node for type %s and calls onDelete", async (type) => {
    const onDelete = renderForm(type);
    const button = screen.getByTestId("delete-node");
    expect(button).toHaveTextContent("Delete node");
    await userEvent.setup({ delay: null }).click(button);
    expect(onDelete).toHaveBeenCalledOnce();
  });
});

  /** Panel with the endpoints connected by the canvas: node change, graph change. */
function renderWith(
  type: (typeof NODE_TYPES)[number],
  extras: {
    onChange?: (patch: unknown) => void;
    settings?: FlowGraph["settings"];
    onSettingsChange?: (s: FlowGraph["settings"]) => void;
    surface?: "followup" | "crm_automation" | "atendimento";
  } = {},
) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onChange = extras.onChange ?? vi.fn();
  render(
    <QueryClientProvider client={client}>
      <NodeConfigPanel
        node={noDe(type)}
        onChange={onChange}
        onDelete={vi.fn()}
        {...(extras.surface ? { surface: extras.surface } : {})}
        {...(extras.settings ? { settings: extras.settings } : {})}
        {...(extras.onSettingsChange ? { onSettingsChange: extras.onSettingsChange } : {})}
      />
    </QueryClientProvider>,
  );
  return onChange;
}

describe("NodeConfigPanel — internal reminder form", () => {
  it("⭐ offers title, deadline, assignment, and priority for internal_task", () => {
    const onChange = renderWith("internal_task");

    const titulo = screen.getByLabelText("Task title");
    expect(titulo, "the field a user dragging the box could not reach").toHaveValue(
      "Call {{contact.name}}",
    );
    expect(screen.getByLabelText("Due in (days)")).toBeInTheDocument();
    expect(screen.getByLabelText("Priority")).toBeInTheDocument();
    expect(screen.getByLabelText("Assign to")).toBeInTheDocument();

    fireEvent.change(titulo, { target: { value: "Ligar antes do fim do dia" } });

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        config: expect.objectContaining({ titulo: "Ligar antes do fim do dia" }),
      }),
    );
  });

  it("rejects an empty title and keeps the last valid configuration", () => {
    const onChange = renderWith("internal_task");

    fireEvent.change(screen.getByLabelText("Task title"), { target: { value: "" } });

    expect(screen.getByRole("alert"), "the rejection is visible instead of silent").toBeInTheDocument();
    expect(
      onChange,
      "a half-saved node becomes a task without a title, which the database CHECK rejects without explanation",
    ).not.toHaveBeenCalled();
  });

  it('⭐ shows the "internal only" marker and saves it in the flow settings', async () => {
    const onSettingsChange = vi.fn();
    renderWith("trigger", { onSettingsChange });

    const mark = screen.getByTestId("somente-interno").querySelector('[role="switch"]');
    expect(
      mark,
      'the publish guard tells the operator to "remove the marker" and there was no place in the UI to set it',
    ).not.toBeNull();

    await userEvent.setup({ delay: null }).click(mark!);

    expect(onSettingsChange).toHaveBeenCalledWith(
      expect.objectContaining({ somente_interno: true }),
    );
  });
});

    // #1130 (@vgamkt), decision in doc 69 (b): each service flow chooses whether
    // to restart for someone who already completed it; the default is NO.
describe("NodeConfigPanel — restartable service flow", () => {
  it("starts disabled; when enabled, saves `pode_recomecar` in the service-flow settings", async () => {
    const onSettingsChange = vi.fn();
    renderWith("trigger", { surface: "atendimento", onSettingsChange });

    const key = screen.getByTestId("roteiro-pode-recomecar").querySelector('[role="switch"]');
    expect(key).not.toBeNull();
    expect(key).toHaveAttribute("aria-checked", "false");

    await userEvent.setup({ delay: null }).click(key!);
    expect(onSettingsChange).toHaveBeenCalledWith(expect.objectContaining({ pode_recomecar: true }));
  });

  it("disabling removes the key from the graph (back to default) without losing other settings", async () => {
    const onSettingsChange = vi.fn();
    renderWith("trigger", {
      surface: "atendimento",
      settings: { max_tentativas_pergunta: 4, gatilhos: ["agendar"], pode_recomecar: true },
      onSettingsChange,
    });

    const key = screen.getByTestId("roteiro-pode-recomecar").querySelector('[role="switch"]');
    expect(key).toHaveAttribute("aria-checked", "true");
    await userEvent.setup({ delay: null }).click(key!);

    const saved = onSettingsChange.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(saved).toEqual({ max_tentativas_pergunta: 4, gatilhos: ["agendar"] });
  });
});

describe("NodeConfigPanel — start when the card enters the stage (#2630)", () => {
  it("⭐ selects the pipeline stage and saves `etapas_do_funil` by ID in the graph", async () => {
    const onSettingsChange = vi.fn();
    renderWith("trigger", { surface: "atendimento", onSettingsChange });

    const checkbox = screen.getByRole("checkbox", { name: "Proposta enviada · Funil Comercial" });
    expect(checkbox).not.toBeChecked();

    await userEvent.setup({ delay: null }).click(checkbox);

    expect(onSettingsChange).toHaveBeenCalledWith(
      expect.objectContaining({ etapas_do_funil: [PIPELINE_STAGE], max_tentativas_pergunta: 3 }),
    );
  });

  it("deselecting the last stage removes the key without losing other settings", async () => {
    const onSettingsChange = vi.fn();
    renderWith("trigger", {
      surface: "atendimento",
      settings: { max_tentativas_pergunta: 4, etapas_do_funil: [PIPELINE_STAGE] },
      onSettingsChange,
    });

    const checkbox = screen.getByRole("checkbox", { name: "Proposta enviada · Funil Comercial" });
    expect(checkbox).toBeChecked();

    await userEvent.setup({ delay: null }).click(checkbox);

    const saved = onSettingsChange.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(saved).toEqual({ max_tentativas_pergunta: 4 });
  });
});
