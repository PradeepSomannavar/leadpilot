import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { patch, sucesso: success, erro: error } = vi.hoisted(() => ({
  patch: vi.fn(),
  sucesso: vi.fn(),
  erro: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ apiClient: { patch } }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("sonner", () => ({ toast: { success: success, error: error } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));

import { FraseDoAviso } from "@/app/app/ai/agents/[id]/_components/FraseDoAviso";
import { TETO_DA_FRASE_DO_AVISO } from "@/lib/escalacao/frase-do-aviso-configurada";

const AGENT = "agente-1";

function field(): HTMLElement {
  return screen.getByLabelText("Handoff notice sentence");
}

beforeEach(() => {
  patch.mockReset().mockResolvedValue({});
  success.mockReset();
  error.mockReset();
});
afterEach(cleanup);

describe("handoff notice phrase card", () => {
  it("shows the saved phrase", () => {
    render(<FraseDoAviso agentId={AGENT} inicial="Já chamei o time, pode ficar tranquilo!" />);
    expect((field() as HTMLInputElement).value).toBe("Já chamei o time, pode ficar tranquilo!");
  });

  it("saving writes `ai_agents.config.aviso_de_handoff", async () => {
    render(<FraseDoAviso agentId={AGENT} />);
    fireEvent.change(field(), { target: { value: "  Já chamei o time.  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save sentence" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith(`/api/v1/ai/agents/${AGENT}`, {
      config: { aviso_de_handoff: "Já chamei o time." },
    });
    expect(success).toHaveBeenCalled();
  });

  it("clearing writes `null` — this restores the default", async () => {
    render(<FraseDoAviso agentId={AGENT} inicial="Já chamei o time." />);
    fireEvent.change(field(), { target: { value: "   " } });
    fireEvent.click(screen.getByRole("button", { name: "Save sentence" }));
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    expect(patch).toHaveBeenCalledWith(`/api/v1/ai/agents/${AGENT}`, {
      config: { aviso_de_handoff: null },
    });
  });

  it("does not submit a phrase above the limit", async () => {
    render(<FraseDoAviso agentId={AGENT} />);
    fireEvent.change(field(), { target: { value: "x".repeat(TETO_DA_FRASE_DO_AVISO + 1) } });
    fireEvent.click(screen.getByRole("button", { name: "Save sentence" }));
    expect(patch).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });

  it("does not save when nothing changed", () => {
    render(<FraseDoAviso agentId={AGENT} inicial="Já chamei o time." disabled={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Save sentence" }));
    expect(patch).not.toHaveBeenCalled();
  });

  it("the agent editor RENDERS the card", () => {
    const source = readFileSync(
      join(process.cwd(), "app/app/ai/agents/[id]/_components/AgentForm.tsx"),
      "utf8",
    );
    expect(source).toContain("<FraseDoAviso");
    expect(source).toContain("aviso_de_handoff");
  });
});
