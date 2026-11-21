import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RunTrace } from "@/app/app/ai/agents/[id]/_components/RunTrace";

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

const PROPOSTA_PREVIA = {
  tool: "save_lead_note",
  arguments: { headline: "Prefere ligação à tarde", body: "Ligar depois das 14h" },
};

const PASSO_TOOL_NAME = { step: 1, tool_name: "crm_get_lead", args: { id: "lead-1" } };

afterEach(() => {
  cleanup();
});

describe("RunTrace lê as DUAS origens de tool_call (#2550)", () => {
  it("na prévia ({ tool, arguments }) mostra o nome real e os argumentos em JSON", () => {
    render(<RunTrace toolCalls={[PROPOSTA_PREVIA]} />);

    expect(screen.getByText("save_lead_note")).toBeInTheDocument();
    expect(screen.queryByText("(no name)")).toBeNull();

    const args = screen.getByText(/Prefere ligação à tarde/);
    expect(args.tagName).toBe("PRE");
    expect(args.textContent).toContain('"headline"');
    expect(args.textContent).toContain('"Prefere ligação à tarde"');
    expect(args.textContent).not.toBe("—");
  });

  it("({ tool_name, args }) — o formato que o componente já lia, continua igual", () => {
    render(<RunTrace toolCalls={[PASSO_TOOL_NAME]} />);

    expect(screen.getByText("crm_get_lead")).toBeInTheDocument();
    expect(screen.queryByText("(no name)")).toBeNull();

    const args = screen.getByText(/"lead-1"/);
    expect(args.tagName).toBe("PRE");
    expect(args.textContent).toContain('"id"');
  });

  it("sem nenhum dos dois formatos, segue caindo em (sem nome) e Args —", () => {
    render(<RunTrace toolCalls={[{ step: 1, result: "ok" }]} />);

    expect(screen.getByText("(no name)")).toBeInTheDocument();
    // vários "—" na tela (latência, horários, Args…): o Args é um deles.
    const tracos = screen.getAllByText("—");
    expect(tracos.some((el) => el.tagName === "PRE")).toBe(true);
  });
});
