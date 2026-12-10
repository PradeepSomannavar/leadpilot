import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RunTrace } from "@/app/app/ai/agents/[id]/_components/RunTrace";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (text: string) => text }));

const PROPOSAL_PREVIEW = {
  tool: "save_lead_note",
  arguments: { headline: "Prefere ligação à tarde", body: "Ligar depois das 14h" },
};

const STEP_TOOL_NAME = { step: 1, tool_name: "crm_get_lead", args: { id: "lead-1" } };

afterEach(() => {
  cleanup();
});

describe("RunTrace reads BOTH sources of tool_call (#2550)", () => {
  it("in preview ({ tool, arguments }) shows the real name and arguments in JSON", () => {
    render(<RunTrace toolCalls={[PROPOSAL_PREVIEW]} />);

    expect(screen.getByText("save_lead_note")).toBeInTheDocument();
    expect(screen.queryByText("(no name)")).toBeNull();

    const args = screen.getByText(/Prefere ligação à tarde/);
    expect(args.tagName).toBe("PRE");
    expect(args.textContent).toContain('"headline"');
    expect(args.textContent).toContain('"Prefere ligação à tarde"');
    expect(args.textContent).not.toBe("—");
  });

  it("({ tool_name, args }) — the format that the component already read remains the same", () => {
    render(<RunTrace toolCalls={[STEP_TOOL_NAME]} />);

    expect(screen.getByText("crm_get_lead")).toBeInTheDocument();
    expect(screen.queryByText("(no name)")).toBeNull();

    const args = screen.getByText(/"lead-1"/);
    expect(args.tagName).toBe("PRE");
    expect(args.textContent).toContain('"id"');
  });

  it("without either format, it continues to fall into (unnamed) and Args —", () => {
    render(<RunTrace toolCalls={[{ step: 1, result: "ok" }]} />);

    expect(screen.getByText("(no name)")).toBeInTheDocument();

    const tracos = screen.getAllByText("—");
    expect(tracos.some((el) => el.tagName === "PRE")).toBe(true);
  });
});
