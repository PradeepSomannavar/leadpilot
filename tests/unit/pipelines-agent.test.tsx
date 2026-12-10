import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { AgentPipelines } from "@/app/app/ai/agents/[id]/_components/PipelinesAgent";
import type { PipelineResponseItem } from "@/hooks/pipelines/usePipelines";
import { NAV_DESTINATIONS, NAV_GROUPS } from "@/lib/navigation/registry";

function pipeline(id: string, name: string, is_default = false): PipelineResponseItem {
  return { id, name, slug: name.toLowerCase(), description: null, position: 1, is_default, is_client_pipeline: false };
}

const ORDERS = pipeline("11111111-1111-4111-8111-111111111111", "Orders", true);
const ANDREA = pipeline("22222222-2222-4222-8222-222222222222", "Comercial - Andrea");
const SUPPORT = pipeline("33333333-3333-4333-8333-333333333333", "Suporte - IA");
const ALL = [ORDERS, ANDREA, SUPPORT];

describe("the marking", () => {
  it("lists the organization's funnels and marks only the chosen ones", () => {
    render(<AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={() => {}} />);
    expect(screen.getByLabelText("Comercial - Andrea")).toBeChecked();
    expect(screen.getByLabelText("Orders")).not.toBeChecked();
    expect(screen.getByLabelText("Suporte - IA")).not.toBeChecked();
  });

  it("mark ADD without deleting what was already there", async () => {


    const onChange = vi.fn();
    render(<AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={onChange} />);
    await userEvent.click(screen.getByLabelText("Suporte - IA"));
    expect(onChange).toHaveBeenCalledWith(expect.arrayContaining([ANDREA.id, SUPPORT.id]));
    expect((onChange.mock.calls[0]?.[0] as string[]).length).toBe(2);
  });

  it("uncheck REMOVE only that one", async () => {
    const onChange = vi.fn();
    render(<AgentPipelines funis={ALL} value={[ANDREA.id, SUPPORT.id]} onChange={onChange} />);
    await userEvent.click(screen.getByLabelText("Comercial - Andrea"));
    expect(onChange).toHaveBeenCalledWith([SUPPORT.id]);
  });

  it("in reading mode, nothing is clickable", () => {
    render(<AgentPipelines funis={ALL} value={[]} onChange={() => {}} disabled />);
    expect(screen.getByLabelText("Orders")).toBeDisabled();
  });
});

describe("WHAT THE SCREEN EXPLAINS", () => {
  it("any funnels marked are explained, not left blank", () => {


    render(<AgentPipelines funis={ALL} value={[]} onChange={() => {}} />);
    const notice = screen.getByTestId("agente-sem-funil");
    expect(notice.textContent).toMatch(/With no pipeline checked, it talks with clients normally, but doesn't touch any deals at all — it doesn't move, close, or tag them\./i);
    expect(notice.textContent).toMatch(/With no pipeline checked, it talks with clients normally, but doesn't touch any deals at all — it doesn't move, close, or tag them\./i);
  });

  it("NOTIFIES when the intake funnel has been left out — the silent case", () => {
    render(<AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={() => {}} />);
    const notice = screen.getByTestId("agente-entrada-de-fora");
    expect(notice.textContent).toContain("Orders");
    expect(notice.textContent).toMatch(/The assistant will respond and deals will pile up there without it being able to organize them\./i);
  });

  it("DOES NOT notify you when the input funnel is marked", () => {
    render(<AgentPipelines funis={ALL} value={[ORDERS.id]} onChange={() => {}} />);
    expect(screen.queryByTestId("agente-entrada-de-fora")).toBeNull();
  });

  it("DOES NOT notify you when nothing has been marked — one warning at a time", () => {


    render(<AgentPipelines funis={ALL} value={[]} onChange={() => {}} />);
    expect(screen.queryByTestId("agente-entrada-de-fora")).toBeNull();
  });

  it("tells WHICH funnel receives new conversations", () => {
    render(<AgentPipelines funis={ALL} value={[]} onChange={() => {}} />);
    expect(screen.getByText(/\(this is where new conversations go\)/i)).toBeInTheDocument();
  });

  it("organization without any funnel receives instruction, not an empty list", () => {
    render(<AgentPipelines funis={[]} value={[]} onChange={() => {}} />);
    expect(screen.getByText(/Create one in Deal boards to enable the assistant\./i)).toBeInTheDocument();
  });
});

describe("linguagem", () => {
  it("no technical jargon appears on screen", () => {


    const { container } = render(
      <AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={() => {}} />,
    );
    const text = container.textContent ?? "";
    for (const forbidden of ["escopo", "pipeline_ids", "uuid", "array", "permission"]) {
      expect(text.toLowerCase(), `a palavra "${forbidden}" vazou para a tela`).not.toContain(
        forbidden,
      );
    }
  });

  it("the main text says what HAPPENS, not the field name", () => {
    const { container } = render(<AgentPipelines funis={ALL} value={[]} onChange={() => {}} />);
    const text = container.textContent ?? "";
    expect(text).toMatch(/It can talk to any customer, but only move, edit, or close deals on the boards you select\./i);
  });
});

describe("the translation gap (step 4)", () => {
  const MUDO = { [ANDREA.id]: { traduzidos: 0, total: 5, mudo: true } };
  const TRANSLATED = { [ANDREA.id]: { traduzidos: 5, total: 5, mudo: false } };

  it("MARKED funnel that the assistant does not know how to navigate is flagged", () => {


    render(
      <AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={() => {}} cobertura={MUDO} />,
    );
    expect(screen.getByTestId(`funil-mudo-${ANDREA.id}`)).toBeInTheDocument();
    const block = screen.getByTestId("agente-funis-mudos");
    expect(block.textContent).toContain("Comercial - Andrea");

    expect(block.textContent).toMatch(/, but nobody told the assistant what each stage of that pipeline means — it will respond and leave deals stuck where they are\./i);
  });

  it("the warning points to the path that EXISTS in the menu, and leads to it", () => {
    const stages = NAV_DESTINATIONS.find((d) => d.href === "/app/settings/tenant/pipelines");
    const group = NAV_GROUPS.find((g) => g.id === stages?.group);
    expect(stages && group?.hub).toBeTruthy();
    render(
      <AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={() => {}} cobertura={MUDO} />,
    );
    const path = screen.getByTestId("agente-funis-mudos-caminho");
    expect(path.textContent).toBe(`${group!.label} › ${group!.hub!.label} › ${stages!.label}`);
    expect(path.getAttribute("href")).toBe(stages!.href);
    expect(screen.getByTestId("agente-funis-mudos").textContent).not.toContain("Settings");
  });

  it("funnel NOT marked with the same gap is quiet", () => {
    render(<AgentPipelines funis={ALL} value={[]} onChange={() => {}} cobertura={MUDO} />);
    expect(screen.queryByTestId(`funil-mudo-${ANDREA.id}`)).toBeNull();
    expect(screen.queryByTestId("agente-funis-mudos")).toBeNull();
  });

  it("funnel marked AND translated does not generate any warning", () => {
    render(
      <AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={() => {}} cobertura={TRANSLATED} />,
    );
    expect(screen.queryByTestId("agente-funis-mudos")).toBeNull();
  });

  it("without coverage data, the CALA screen on translation", () => {


    render(<AgentPipelines funis={ALL} value={[ANDREA.id]} onChange={() => {}} />);
    expect(screen.queryByTestId("agente-funis-mudos")).toBeNull();
  });
});
