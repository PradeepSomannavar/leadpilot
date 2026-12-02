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
  ProspectingAgentBuilder: (props: {
    campaign: { id: string };
    onCreated: (id: string, agent: unknown, setup: unknown) => Promise<void>;
  }) => (
    <button
      type="button"
      onClick={() =>
        void props.onCreated(
          props.campaign.id,
          { agent: { id: AGENT, name: "Agent" }, model_label: "m" },
          {
            channel_session_id: CHANNEL,
            pipeline_id: PIPELINE,
            stage_id: STAGE,
            qualified_stage_id: STAGE,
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
import { rodapeDeSaida } from "@/lib/prospecting/rodape-de-saida";

function open() {
  api.get.mockResolvedValue({
    data: {
      configured: true,
      organization_locale: "pt-BR",
      campaigns: [
        {
          id: CAMPAIGN,
          name: "Clínicas A",
          status: "draft",
          search_status: "succeeded",
          error: null,
          search: { niche: "estetica", city: "Sorocaba" },
          config: null,
          result_count: 1,
          skipped_count: 0,
          cost_usd: "0.10",
          next_send_at: null,
        },
      ],
      candidates: [
        {
          id: "cand-1",
          campaign_id: CAMPAIGN,
          progress: "new",
          message_status: null,
          error: null,
          conversation_id: null,
          data: {
            name: "Business",
            phone: "+5511999990000",
            website: null,
            category: "Serviços",
            address: "Rua X",
            maps_url: null,
            rating: 4.8,
            reviews: 120,
            emails: [],
            socials: [],
          },
        },
      ],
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

const PREFIX = "The opening already says how to stop:";


function phraseOfPreview(): string {
  const hint = screen.getByText((_, el) => el?.tagName === "SPAN" && el.textContent!.startsWith(PREFIX));
  return hint.textContent!.slice(PREFIX.length).trim();
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("the radio preview 'In the first message' quotes the text that the sending takes", () => {
  it("empty field: the default phrase; valid own text: the owner's text", async () => {
    open();
    fireEvent.click(await screen.findByRole("button", { name: /Clínicas A/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Entregar agente" }));
    await screen.findByRole("region", { name: "Agent selected" });

    expect(phraseOfPreview()).toBe(rodapeDeSaida("pt-BR"));

    const own = "Se não fizer sentido agora, responda PARAR e eu não insisto.";
    fireEvent.change(screen.getByLabelText("Stop option text"), {
      target: { value: own },
    });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(phraseOfPreview()).toBe(own);
  });
});
