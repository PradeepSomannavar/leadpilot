import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));
vi.mock("next/link", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import { RunDetailDrawer } from "@/app/app/ai/agents/[id]/_components/RunDetailDrawer";

const QUESTION = "Vocês entregam em Campinas no sábado?";
const ANSWER = "Entregamos, sim: até as 18h.";
const PROPOSAL = {
  tool: "save_lead_note",
  arguments: { headline: "Prefere ligação à tarde" },
};

function rowOfExecution(byTop: Record<string, unknown>) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organization_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    agent_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
    agent_version_id: null,
    conversation_id: null,
    contact_id: null,
    channel_session_id: null,
    inbound_message_id: null,
    outbound_message_id: null,
    status: "completed",
    abort_reason: null,
    error_code: null,
    error_message: null,
    tokens_in: 1234,
    tokens_out: 56,
    cost_cents: 7,
    latency_ms: 1250,
    steps_count: null,
    tool_calls: null,
    is_dry_run: true,
    started_at: "2026-11-12T13:00:00.000Z",
    completed_at: "2026-11-12T13:00:01.250Z",
    created_at: "2026-11-12T13:00:00.000Z",
    input_text: QUESTION,
    output_text: ANSWER,
    ...byTop,
  };
}

function desenhar(row: Record<string, unknown>) {

  return render(
    <RunDetailDrawer
      run={row as unknown as Parameters<typeof RunDetailDrawer>[0]["run"]}
      open
      onOpenChange={() => undefined}
    />,
  );
}

const formatTokens = (n: number) => n.toLocaleString();


const celulaOfTokens = () => screen.getByText("Tokens (in/out)").closest("div");

afterEach(() => {
  cleanup();
});

describe("test run drawer (#4426)", () => {
  it("shows the message sent, the AI response and keeps tokens, cost and latency", () => {
    desenhar(rowOfExecution({}));

    expect(screen.getByTestId("execucao-mensagem-do-teste")).toHaveTextContent(QUESTION);
    expect(screen.getByTestId("execucao-resposta-da-ia")).toHaveTextContent(ANSWER);

    expect(formatTokens(1234), "o locale do runtime não agrupa 1234 — a régua perderia o poder de discriminar").not.toBe("1234");
    expect(celulaOfTokens()).toHaveTextContent(`${formatTokens(1234)} / ${formatTokens(56)}`);
    expect(screen.getByText("US$ 0.0700")).toBeInTheDocument();
    expect(screen.getByText("1.25s")).toBeInTheDocument();

    expect(screen.queryByText("No trace available.")).toBeNull();
  });

  it("draws on the trace the action that the test proposed", () => {
    desenhar(rowOfExecution({ tool_calls: [PROPOSAL] }));



    expect(screen.getByText("save_lead_note")).toBeInTheDocument();
    expect(screen.getByText(/#1/)).toBeInTheDocument();
    expect(screen.getByText(/"Prefere ligação à tarde"/)).toBeInTheDocument();
    expect(screen.queryByText("No trace available.")).toBeNull();
  });

  it("actual execution does not inherit text or test steps (positive control)", () => {
    desenhar(
      rowOfExecution({
        is_dry_run: false,
        contact_id: "33333333-3333-4333-8333-333333333333",
        input_text: null,
        output_text: null,
      }),
    );

    expect(screen.queryByTestId("execucao-mensagem-do-teste")).toBeNull();
    expect(screen.queryByTestId("execucao-resposta-da-ia")).toBeNull();
    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(screen.queryByText(ANSWER)).toBeNull();
    expect(screen.queryByText("save_lead_note")).toBeNull();

    expect(screen.getByText("No trace available.")).toBeInTheDocument();

    expect(formatTokens(1234), "o locale do runtime não agrupa 1234 — a régua perderia o poder de discriminar").not.toBe("1234");
    expect(celulaOfTokens()).toHaveTextContent(`${formatTokens(1234)} / ${formatTokens(56)}`);
  });
});
