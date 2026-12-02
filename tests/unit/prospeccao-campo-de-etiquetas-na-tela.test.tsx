import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

const AGENT = "55555555-5555-4555-8555-555555555555";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const STAGE = "44444444-4444-4444-8444-444444444444";
const PIPELINE = "33333333-3333-4333-8333-333333333333";
const CAMPAIGN = "11111111-1111-4111-8111-111111111111";
const CAMPAIGN_B = "11111111-1111-4111-8111-222222222222";

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("@/app/app/prospecting/_create-agent", () => ({
  ProspectingAgentBuilder: (props: {
    campaign: { id: string };
    onCreated: (id: string, agent: unknown, setup: unknown) => Promise<void>;
  }) => (
    <button
      type="button"
      onClick={() =>
        void props.onCreated(
          props.campaign.id,
          { agent: { id: "55555555-5555-4555-8555-555555555555", name: "Agent" }, model_label: "m" },
          {
            channel_session_id: "22222222-2222-4222-8222-222222222222",
            pipeline_id: "33333333-3333-4333-8333-333333333333",
            stage_id: "44444444-4444-4444-8444-444444444444",
            qualified_stage_id: "44444444-4444-4444-8444-444444444444",
            instruction: "Oferecer uma avaliação comercial.",
            qualification: "Confirmou a necessidade.",
          },
        )
      }
    >
      Entregar agente
    </button>
  ),
}));

import { ProspectingClient } from "@/app/app/prospecting/_client";

const campaign = (id: string, name: string, niche: string) => ({
  id,
  name,
  status: "draft",
  search_status: "succeeded",
  error: null,
  search: { niche, city: "Sorocaba" },
  config: null,
  result_count: 1,
  skipped_count: 0,
  cost_usd: "0.10",
  next_send_at: null,
});

function open(...campaigns: ReturnType<typeof campaign>[]) {
  api.get.mockResolvedValue({
    data: {
      configured: true,
      organization_locale: "pt-BR",
      campaigns: campaigns,

      candidates: campaigns.map((c) => ({
        id: `cand-${c.id}`,
        campaign_id: c.id,
        progress: "new",
        message_status: null,
        error: null,
        conversation_id: null,
        data: {
          name: "Business",
          phone: "+5511999990000",
          website: null,
          category: "Services",
          address: "Rua X",
          maps_url: null,
          rating: 4.8,
          reviews: 120,
          emails: [],
          socials: [],
        },
      })),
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


async function formByConversation(nameLocal: string) {
  fireEvent.click(await screen.findByRole("button", { name: new RegExp(nameLocal) }));
  fireEvent.click(await screen.findByRole("button", { name: "Entregar agente" }));
  await screen.findByRole("region", { name: "Agent selected" });
}

const field = () => screen.getByLabelText("Contact tags");
const start = () => screen.getByRole("button", { name: "Start AI outreach" });
const notice = () => screen.queryByRole("alert");

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("in 'Configure by conversation' the operator sees what will be recorded", () => {
  it("the field appears filled with the niche that fits, and Start remains on", async () => {
    open(campaign(CAMPAIGN, "Clínicas A", "estetica, odonto"));
    await formByConversation("Clínicas A");
    expect(field()).toHaveValue("estetica, odonto");
    expect(start()).toBeEnabled();
  });

  it("safest label o Start WITH the warning visible, and deleting unlocks", async () => {
    open(campaign(CAMPAIGN, "Clínicas A", "estetica"));
    await formByConversation("Clínicas A");
    fireEvent.change(field(), { target: { value: "a, b, c, d, e, f" } });
    expect(start()).toBeDisabled();
    expect(notice()).toHaveTextContent("There's a maximum of 5 tags.");
    fireEvent.change(field(), { target: { value: "a, b, c, d, e" } });
    expect(start()).toBeEnabled();
    expect(notice()).toBeNull();
  });
});

describe("the niche that doesn't fit never locks or shortens", () => {
  it.each([
    ["mais de 40 caracteres", "clinicas de estetica e harmonizacao facial em sorocaba"],
    ["seis partes", "estetica, odonto, dermato, harmonizacao, botox, pilates"],
  ])("%s: empty field, no warning and Start on", async (caseValue, nicho) => {
    open(campaign(CAMPAIGN, "Clínicas A", nicho));
    await formByConversation("Clínicas A");
    expect(field()).toHaveValue("");
    expect(notice()).toBeNull();
    expect(start()).toBeEnabled();
  });
});

describe("the text entered is from the campaign, not from the screen", () => {
  it("Type too much in A, go to B and back: the text and warning from A are still there", async () => {
    open(campaign(CAMPAIGN, "Clínicas A", "estetica"), campaign(CAMPAIGN_B, "Clínicas B", "odonto"));
    await formByConversation("Clínicas A");
    const long = "x".repeat(41);
    fireEvent.change(field(), { target: { value: long } });
    expect(notice()).toHaveTextContent("Each tag has up to 40 characters.");

    await formByConversation("Clínicas B");
    fireEvent.change(field(), { target: { value: "odonto, vip" } });
    expect(notice()).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Clínicas A/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Each tag has up to 40 characters.");
    expect(field()).toHaveValue(long);
    expect(start()).toBeDisabled();
  });
});
