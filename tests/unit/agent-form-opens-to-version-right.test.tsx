import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents/a1",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

const PROMPT_GOOD = "# QUEM VOCÊ É\n\nVocê é a Vitória, da recepção da Clínica Vitalis.";
const PROMPT_PADRAO = "You are a support agent. Respond politely and clearly, in English.";

const CREDENTIALS = [
  { id: "11111111-1111-4111-8111-111111111111", provider: "anthropic", label: "chave", is_active: true },
];
const SESSIONS = [{ id: "22222222-2222-4222-8222-222222222222", label: "WhatsApp", status: "WORKING" }];

const AGENT = {
  id: "a1",
  organization_id: "org-1",
  name: "Vitoria",
  description: null,
  model: "claude-sonnet-5",
  system_prompt: PROMPT_GOOD,
  is_active: false,
  is_default: false,
  config: {},
  guardrails: [],
  active_kb_version_id: null,
  kind: "mcp_agent",
  published_version_id: "v7",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function version(n: number, status: string, prompt: string) {
  return {
    id: `v${n}`,
    organization_id: "org-1",
    agent_id: "a1",
    version_number: n,
    status,
    system_prompt: prompt,
    provider: "anthropic",
    model: "claude-sonnet-5",
    credential_id: CREDENTIALS[0]!.id,
    tool_ids: [],
    channel_session_id: SESSIONS[0]!.id,
    max_steps: 10,
    token_budget: 50000,
    cost_budget_cents: 50,
    history_message_window: 20,
    history_token_window: 8000,
    handoff_keywords: [],
    handoff_tool_enabled: true,
    cases_enabled: true,
    split_messages: true,
    split_max_chars: 600,
    followup: { enabled: false, flow_pointer_ids: [] },
    operator_enabled: false,
    operator_model: null,
    operator_tool_ids: [],
    pipeline_ids: [],
    trigger_config: null,
    published_at: null,
    superseded_at: null,
    created_at: "2026-01-01T00:00:00Z",
    created_by: null,
  };
}

type Version = ReturnType<typeof version>;

function textOfPrompt(props: {
  draft: Version | null;
  published: Version | null;
  base: Version | null;
  draftObsoleto: Version | null;
}): string {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="edit"
        agent={AGENT as never}
        credentials={CREDENTIALS as never}
        channelSessions={SESSIONS as never}
        draft={props.draft as never}
        published={props.published as never}
        base={props.base as never}
        draftObsoleto={props.draftObsoleto as never}
      />
    </QueryClientProvider>,
  );
  const field = screen
    .getAllByRole("textbox")
    .find((el) => el.tagName === "TEXTAREA" && el.className.includes("font-mono"));
  if (!field) throw new Error("não achei o campo de instruções");
  return (field as HTMLTextAreaElement).value;
}

describe("the editor opens the version the rule chose", () => {
  it("with OBSOLETE draft and published good, open the published", () => {


    const text = textOfPrompt({
      draft: null,
      published: version(7, "published", PROMPT_GOOD),
      base: version(7, "published", PROMPT_GOOD),
      draftObsoleto: version(6, "draft", PROMPT_PADRAO),
    });
    expect(text, "a tela abriu o rascunho velho por cima da publicada").toContain("Vitória");
    expect(text).not.toBe(PROMPT_PADRAO);
  });

  it("PAUSED agent opens the latest version, not the default text", () => {


    const text = textOfPrompt({
      draft: null,
      published: null,
      base: version(5, "superseded", PROMPT_GOOD),
      draftObsoleto: null,
    });
    expect(text, "o prompt sumiu num agente pausado").toContain("Vitória");
  });

  it("with a current draft, open the draft", () => {
    const text = textOfPrompt({
      draft: version(8, "draft", "rascunho novo em andamento"),
      published: version(7, "published", PROMPT_GOOD),
      base: version(8, "draft", "rascunho novo em andamento"),
      draftObsoleto: null,
    });
    expect(text).toBe("rascunho novo em andamento");
  });
});
