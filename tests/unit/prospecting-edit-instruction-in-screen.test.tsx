import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const AGENT = "55555555-5555-4555-8555-555555555555";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const STAGE = "44444444-4444-4444-8444-444444444444";
const PIPELINE = "33333333-3333-4333-8333-333333333333";
const CAMPAIGN = "11111111-1111-4111-8111-111111111111";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/app/app/prospecting/_create-agent", () => ({
  ProspectingAgentBuilder: () => <div />,
}));

import { ProspectingClient } from "@/app/app/prospecting/_client";

const INSTRUCTION = "Apresente o serviço para clínicas da região e peça permissão para seguir.";
const CRITERION = "Confirmar se a clínica recebe agendamentos pelo WhatsApp todos os dias.";

const CONFIG = {
  agent_id: AGENT,
  channel_session_id: CHANNEL,
  pipeline_id: PIPELINE,
  stage_id: STAGE,
  qualified_stage_id: STAGE,
  instruction: INSTRUCTION,
  qualification: CRITERION,
  ofertas: ["site"],
  daily_limit: 10,
  interval_minutes: 15,
  legal_basis_ref: "legítimo interesse, registro 1",
};

function open(status: "paused" | "running") {
  api.get.mockResolvedValue({
    data: {
      configured: true,
      organization_locale: "pt-BR",
      campaigns: [
        {
          id: CAMPAIGN,
          name: "Clínicas de Sorocaba",
          status,
          channel_session_id: CHANNEL,
          search_status: "succeeded",
          error: null,
          search: { niche: "clinicas", city: "Sorocaba" },
          config: CONFIG,
          result_count: 0,
          skipped_count: 0,
          cost_usd: "0.10",
          next_send_at: null,
        },
      ],
      candidates: [],
      agents: [{ id: AGENT, name: "Agent" }],
      channels: [{ id: CHANNEL, display_name: "Comercial", phone_number: null, status: "WORKING" }],
      stages: [{ id: STAGE, name: "Novos", pipeline_id: PIPELINE, pipeline_name: "Comercial" }],
    },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ProspectingClient />
    </QueryClientProvider>,
  );
}

const buttonEdit = () => screen.queryByRole("button", { name: "Edit instructions and criteria" });

beforeEach(() => {
  vi.clearAllMocks();
  api.post.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe("the button only exists when the campaign is paused", () => {
  it("paused: 'Edit instruction and criteria' appears next to 'Edit pace'", async () => {
    open("paused");
    expect(await screen.findByRole("button", { name: "Edit pace" })).toBeInTheDocument();
    expect(buttonEdit()).toBeInTheDocument();
  });

  it("running: the screen does not offer to edit the text — just pause", async () => {
    open("running");
    expect(await screen.findByRole("button", { name: "Pause outreach" })).toBeInTheDocument();
    expect(buttonEdit()).toBeNull();
  });
});

describe("the form is created with the text recorded and only saves after confirming", () => {
  it("shows current instruction and criteria, and does not call the API on the first click", async () => {
    open("paused");
    fireEvent.click(await screen.findByRole("button", { name: "Edit instructions and criteria" }));
    expect(screen.getByDisplayValue(INSTRUCTION)).toBeInTheDocument();
    expect(screen.getByDisplayValue(CRITERION)).toBeInTheDocument();

    expect(
      screen.getByText(/Applies only to businesses not yet approached/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save instructions and criteria" }));

    expect(
      screen.getByText(/Confirm changing this campaign's text/),
    ).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("confirm sends edit_briefing with the new text", async () => {
    open("paused");
    fireEvent.click(await screen.findByRole("button", { name: "Edit instructions and criteria" }));
    fireEvent.change(screen.getByDisplayValue(INSTRUCTION), {
      target: { value: "Ofereça a auditoria do site e proponha uma conversa de 15 minutos." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save instructions and criteria" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm change" }));

    expect(api.post).toHaveBeenCalledWith("/api/v1/prospecting", {
      action: "edit_briefing",
      id: CAMPAIGN,
      instruction: "Ofereça a auditoria do site e proponha uma conversa de 15 minutos.",
      qualification: CRITERION,
      ofertas: ["site"],
    });
    expect(await screen.findByText("Instructions and criteria updated. The campaign remains paused."))
      .toBeInTheDocument();
  });

  it("text below the floor does not allow saving — the server would refuse with 422", async () => {
    open("paused");
    fireEvent.click(await screen.findByRole("button", { name: "Edit instructions and criteria" }));
    fireEvent.change(screen.getByDisplayValue(INSTRUCTION), { target: { value: "ok" } });
    expect(screen.getByRole("button", { name: "Save instructions and criteria" })).toBeDisabled();
  });

  it("cancel closes the form without calling the API", async () => {
    open("paused");
    fireEvent.click(await screen.findByRole("button", { name: "Edit instructions and criteria" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByDisplayValue(INSTRUCTION)).toBeNull();
    expect(api.post).not.toHaveBeenCalled();
  });
});
