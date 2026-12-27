import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PublishConfirmDialog } from "@/app/app/ai/agents/[id]/_components/PublishConfirmDialog";
import type { AgentVersionRow } from "@/hooks/ai/useAgentVersions";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

function version(field: Partial<AgentVersionRow>): AgentVersionRow {
  return {
    id: "v7",
    version_number: 7,
    provider: "anthropic",
    model: "claude-sonnet-5",

    system_prompt: "p".repeat(100),
    tool_ids: [],
    ...field,
  } as AgentVersionRow;
}

function open(draft: AgentVersionRow, published: AgentVersionRow | null) {
  render(
    <PublishConfirmDialog
      open
      onOpenChange={() => {}}
      draft={draft}
      published={published}
      onConfirm={() => {}}
      isPending={false}
    />,
  );
  const dialog = screen.getByRole("alertdialog");
  return dialog.textContent ?? "";
}

describe("Publish v? — the text that the operator reads", () => {
  it("explains the version change without the word superseded", () => {
    const text = open(version({ version_number: 8 }), version({}));

    expect(text, "jargão de status voltou para a tela").not.toMatch(/superseded/i);
    expect(text).toContain("The current version (v7) stays saved in the history, but stops handling conversations.");
  });

  it("no published version, says it is the first and does not mention 'current version'", () => {
    const text = open(version({ version_number: 1 }), null);

    expect(text).not.toMatch(/superseded/i);
    expect(text, "a v1 não tem versão atual para 'deixar de atender'").not.toContain("(nenhuma)");
    expect(text).not.toContain("deixa de atender");
    expect(text).toContain("It's the first publication of this agent.");
  });

  it("shows the COMPANY by the name that the operator knows, not the raw id", () => {
    const text = open(
      version({ version_number: 8, provider: "openai", model: "gpt-5-mini" }),
      version({}),
    );

    expect(text, "o rótulo em inglês voltou").not.toContain("Provider:");
    expect(text).not.toMatch(/\bprovider\b/i);
    expect(text).toContain("Company:");
    expect(text).toContain("Anthropic (Claude) → OpenAI (GPT)");
  });

  it("the prompt delta becomes 'extra characters', not '+65 chars'", () => {
    const text = open(
      version({ version_number: 8, system_prompt: "p".repeat(165) }),
      version({}),
    );

    expect(text, "'chars' voltou ao diálogo").not.toMatch(/chars/i);
    expect(text).not.toContain("+65");
    expect(text).toContain("65 more characters");
  });

  it("shortened prompt counts to minus, no loose negative sign", () => {
    const text = open(version({ version_number: 8 }), version({ system_prompt: "p".repeat(165) }));

    expect(text).toContain("65 fewer characters");
    expect(text).not.toContain("-65");
  });
});
