// app/app/campaigns/[id]/edit/_client.test.tsx
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EditCampaign } from "./_client";

const preview = vi.hoisted(() => ({
  isPending: false,
  mutate: vi.fn(),
  data: {
    total: 20_001,
    elegiveis: 500,
    excluidos: 0,
    motivos: {} as Record<string, number>,
    truncado: false,
    amostra: [] as Array<{ nome: string | null; motivo: string | null }>,
    legenda: {} as Record<string, string>,
  },
}));

const CAMPAIGN = {
  id: "c1",
  name: "Reativação de clientes parados",
  status: "draft",
  channel_session_id: "",
  base_legal: "consent",
  lia_ref: null,
  audience_filter: { com_alguma_tag: ["vip"], limite: 100 },
  message_body: "Oi {{nome}}",
  pipeline_id: null,
  stage_id: null,
  agent_id: null,
};

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/campaigns/useCampaigns", () => ({
  useCampaign: () => ({ data: CAMPAIGN, isLoading: false }),
  useEditCampaign: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAudiencePreview: () => preview,
// QR-connected number: the form shows the text field, which is what this test exercises.
  useCampaignTemplates: () => ({ data: { modo: "text", modelos: [] }, isLoading: false }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [], isLoading: false }),
  channelLabel: (c: { display_name?: string | null }) => c.display_name ?? "Unnamed number",
}));
vi.mock("@/hooks/campaigns/useCampaignDestination", () => ({
  usePipelines: () => ({ data: [], isLoading: false }),
  useStages: () => ({ data: [], isLoading: false }),
  usePublishedAgents: () => ({ data: [], isLoading: false }),
}));

const WARNING = /The selection hit this preview's 20,000-deal cap/;

describe("campaign edit preview: the 20.000 limit warning", () => {
  beforeEach(() => {
    preview.data.truncado = false;
    preview.isPending = false;
  });

  it("truncated selection: editing shows the warning", async () => {
    preview.data.truncado = true;
    render(<EditCampaign id="c1" />);
    expect(await screen.findByText(WARNING)).toBeInTheDocument();
  });

  it("complete selection: no warning", async () => {
    render(<EditCampaign id="c1" />);
    expect(await screen.findByDisplayValue("Reativação de clientes parados")).toBeInTheDocument();
    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
  });
});
