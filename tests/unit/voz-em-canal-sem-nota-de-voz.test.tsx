import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

import {
  CHANNEL_CAPABILITIES,
  CHANNEL_PROVIDER_SOCIAL,
  CHANNEL_PROVIDER_TELEGRAM,
  PROVIDERS_DE_MENSAGEM,
  capabilitiesOf,
} from "@/lib/channels/capabilities";
import { getAdapter } from "@/lib/channels";
import { formatoDaVozParaCanal } from "@/lib/ai/voz/formato";
import { listSelectableChannels } from "@/lib/channels/selectable";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => `/app/ai/agents/${AGENT}`,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("@/app/app/ai/agents/[id]/_actions", () => ({
  saveAgentDraftAction: vi.fn(),
  publishAgentAction: vi.fn(),
  createMcpAgentAction: vi.fn(),
}));

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

describe("matrix — who delivers the AI voice note", () => {
  it("social network (Instagram/Facebook) declares `none`: Meta refuses mp3 and ogg/opus in DM", () => {
    expect(capabilitiesOf(CHANNEL_PROVIDER_SOCIAL).voiceNote).toBe("none");
  });

  it("Telegram bot declares `none`: the v1 adapter refuses all non-text sending", async () => {
    expect(capabilitiesOf(CHANNEL_PROVIDER_TELEGRAM).voiceNote).toBe("none");


    await expect(
      getAdapter(CHANNEL_PROVIDER_TELEGRAM).send({
        kind: "audio",
        to: "1",
        sessionRef: "s",
        organizationId: ORG,
        media: { url: "https://exemplo.test/a.ogg", mime: "audio/ogg" },
      } as never),
    ).rejects.toThrow(/telegram_media_not_supported/);
  });

  it("WhatsApp channels keep talking — the repair doesn’t silence those who deliver", () => {
    const whoSpeech = PROVIDERS_DE_MENSAGEM.filter((p) => CHANNEL_CAPABILITIES[p].voiceNote !== "none");
    expect([...whoSpeech].sort()).toEqual(["datafy", "meta_cloud", "waha", "zernio"]);
  });
});

describe("synthesis format per channel", () => {
  it("channel `none` has no format: no synthesis is requested", () => {
    expect(formatoDaVozParaCanal("none")).toBeNull();
  });

  it("the other two continue as before", () => {
    expect(formatoDaVozParaCanal("server-convert")).toBe("mp3");
    expect(formatoDaVozParaCanal("opus-only")).toBe("ogg_opus");
  });
});


function dbWith(rows: Record<string, unknown>[]): SupabaseClient {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "in", "order"]) b[m] = () => b;
  b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve);
  return { from: () => b } as unknown as SupabaseClient;
}

describe("screen channel list — `enviaNotaDeVoz`", () => {
  const row = (id: string, provider: string) => ({
    id,
    display_name: id,
    status: "WORKING",
    phone_number: null,
    waha_session_name: null,
    provider,
    metadata: null,
  });

  it("comes from the capability, never from the name of the provider", async () => {
    const channels = await listSelectableChannels(
      dbWith([
        row("pareado", "waha"),
        row("oficial", "meta_cloud"),
        row("instagram", CHANNEL_PROVIDER_SOCIAL),
        row("futuro", "provedor_que_este_build_nao_conhece"),
      ]),
      ORG,
    );
    const byId = Object.fromEntries(channels.map((c) => [c.id, c.enviaNotaDeVoz]));
    expect(byId).toEqual({ pareado: true, oficial: true, instagram: false, futuro: false });
  });
});

const AGENT_ROW = {
  id: AGENT,
  organization_id: ORG,
  name: "Sofia",
  description: "assistente",
  priority: 0,
  model: "claude-sonnet-5",
  system_prompt: "x",
  is_active: true,
  is_default: false,
  config: {},
  guardrails: [],
  active_kb_version_id: null,
  kind: "mcp_agent",
  published_version_id: null,
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function draft(voiceEnabled: boolean) {
  return {
    id: "v1",
    organization_id: ORG,
    agent_id: AGENT,
    version_number: 1,
    status: "draft",
    system_prompt: "Você é a Sofia, assistente da loja. Atenda com acolhimento.",
    provider: "anthropic",
    model: "claude-sonnet-5",
    credential_id: null,
    tool_ids: [],
    channel_session_id: CHANNEL,
    max_steps: 10,
    token_budget: 50000,
    cost_budget_cents: 50,
    history_message_window: 20,
    history_token_window: 8000,
    handoff_keywords: [],
    handoff_tool_enabled: true,
    cases_enabled: false,
    split_messages: false,
    split_max_chars: 600,
    followup: { enabled: false, flow_pointer_ids: [] },
    voz_enabled: voiceEnabled,
    voz_quando: "espelhar",
    operator_enabled: false,
    operator_model: null,
    operator_tool_ids: [],
    pipeline_ids: [],
    knowledge_source_ids: [],
    trigger_config: null,
    published_at: null,
    superseded_at: null,
    created_at: "2026-01-01T00:00:00Z",
    created_by: null,
  };
}

function openEditor(options: { vozEnabled: boolean; enviaNotaDeVoz: boolean }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const channel = {
    id: CHANNEL,
    display_name: "Instagram da loja",
    status: "WORKING",
    phone_number: null,
    aceitaMensagemLivre: false,
    reportaConversao: false,
    enviaNotaDeVoz: options.enviaNotaDeVoz,
    acessoDaAi: { mode: "open", testNumbersCount: 0 },
  };
  const version = draft(options.vozEnabled);
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={AGENT_ROW as never}
        credentials={[] as never}
        provedoresDaInstalacao={["anthropic"]}
        channelSessions={[channel] as never}
        draft={version as never}
        published={null}
        base={version as never}
        draftObsoleto={null}
      />
    </QueryClientProvider>,
  );
}

describe("agent screen — voice connected to a channel that does not deliver a voice note", () => {
  it("warn that the answer will come out in text", () => {
    openEditor({ vozEnabled: true, enviaNotaDeVoz: false });
    expect(screen.getByTestId("voz-canal-sem-nota")).toHaveTextContent(/There, the agent replies in text\./i);
  });

  it("channel delivering voice memo: no warning", () => {
    openEditor({ vozEnabled: true, enviaNotaDeVoz: true });
    expect(screen.queryByTestId("voz-canal-sem-nota")).toBeNull();
  });

  it("voice off: no warning — nothing to explain", () => {
    openEditor({ vozEnabled: false, enviaNotaDeVoz: false });
    expect(screen.queryByTestId("voz-canal-sem-nota")).toBeNull();
  });
});
