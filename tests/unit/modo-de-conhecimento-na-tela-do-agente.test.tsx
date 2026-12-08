import { useState } from "react";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { patch, sucesso: success, erroNaTela: errorInScreen } = vi.hoisted(() => ({
  patch: vi.fn(),
  sucesso: vi.fn(),
  erroNaTela: vi.fn(),
}));

vi.mock("@/lib/api/client", () => ({ apiClient: { patch } }));
vi.mock("sonner", () => ({ toast: { success: success, error: vi.fn() } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: errorInScreen }));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));

import { AgentKnowledgeBases } from "@/app/app/ai/agents/[id]/_components/BasesDoAgente";
import type { CollectionMaterial } from "@/app/app/ai/agents/[id]/_components/BasesDoAgente";
import { readKnowledgeMode } from "@/lib/agent-engine/agent/modo-de-conhecimento";
import { agentConfigPatchSchema } from "@/lib/ai/guardrails-schema";

const AGENT = "77777777-7777-4777-8777-777777777777";

const POLICY: CollectionMaterial = {
  id: "mat-politica",
  name: "Exchange policy",
  source_type: "text",
  chunks_count: 4,
  last_index_status: "ready",
};

function Bench({
  modoInicial: modoInitial = "busca",
  novo: newValue = false,
}: {
  modoInicial?: unknown;

  novo?: boolean;
}) {
  const [value, setValue] = useState<string[]>([POLICY.id]);
  return (
    <AgentKnowledgeBases
      materiais={[POLICY]}
      value={value}
      onChange={setValue}
      agentId={newValue ? undefined : AGENT}
      modoInicial={modoInitial}
    />
  );
}

function selector(): HTMLSelectElement {
  return screen.getByTestId("modo-de-conhecimento") as HTMLSelectElement;
}

beforeEach(() => {
  patch.mockResolvedValue({ data: {} });
});
afterEach(() => {
  cleanup();
  patch.mockReset();
  success.mockReset();
  errorInScreen.mockReset();
});

describe("knowledge mode on the agent screen (#4358)", () => {
  it("the mode recorded in the agent appears selected — reading the current one, not the default", () => {
    render(<Bench modoInicial="leitura_direta" />);

    expect(selector().value).toBe("leitura_direta");
    expect([...selector().options].map((o) => o.value)).toEqual(["busca", "leitura_direta"]);
  });

  it("choosing direct_read writes knowledge_mode to the agent config", async () => {
    render(<Bench />);

    fireEvent.change(selector(), { target: { value: "leitura_direta" } });

    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    const [route, body] = patch.mock.calls[0] as [string, { config: unknown }];
    expect(route).toBe(`/api/v1/ai/agents/${AGENT}`);
    expect(body).toEqual({ config: { knowledge_mode: "leitura_direta" } });
    await waitFor(() => expect(success).toHaveBeenCalled());
  });

  it("what the screen records is what the schema accepts and the runtime reads", async () => {
    render(<Bench />);
    fireEvent.change(selector(), { target: { value: "leitura_direta" } });
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));

    const [, body] = patch.mock.calls[0] as [string, { config: unknown }];


    const acceptedBySchema = agentConfigPatchSchema.parse(body.config);

    expect(readKnowledgeMode(acceptedBySchema)).toBe("leitura_direta");
  });

  it("PATCH that fails returns the screen to recorded mode and warns", async () => {
    patch.mockRejectedValueOnce(new Error("500"));
    render(<Bench />);

    fireEvent.change(selector(), { target: { value: "leitura_direta" } });

    await waitFor(() => expect(errorInScreen).toHaveBeenCalled());
    expect(selector().value).toBe("busca");
    expect(success).not.toHaveBeenCalled();
  });

  it("the text says that the person who decides to consult is the model, and does not promise to always search", () => {
    render(<Bench />);

    const text = document.body.textContent ?? "";

    expect(text).not.toContain("em vez de improvisar");
    expect(text).not.toContain("Ele procura ali antes de responder");

    expect(text).toContain("Who decides, on every message, is the model:");
    expect(text).toContain("It may answer without checking anything — the agent's instructions are the place to require the lookup.");
  });

  it("the text for each mode describes what it actually does", () => {
    render(<Bench modoInicial="busca" />);
    expect(screen.getByTestId("modo-de-conhecimento-explicacao").textContent).toContain(
      "The agent gets the search tool and decides, on every message, whether to use it.",
    );

    fireEvent.change(selector(), { target: { value: "leitura_direta" } });

    expect(screen.getByTestId("modo-de-conhecimento-explicacao").textContent).toContain(
      "The list of materials (name and summary) goes into the context of every message, with no call from the model; it opens the whole material when needed.",
    );
  });

  it("positive control: marking material continues to go through the form, without PATCH", () => {
    render(<Bench />);

    fireEvent.click(screen.getByTestId(`base-${POLICY.id}`));

    expect(patch).not.toHaveBeenCalled();
    expect(screen.getByTestId(`base-${POLICY.id}`)).not.toBeChecked();
  });

  it("positive control: NEW agent (without id) does not offer the selector — there is no config to write", () => {
    render(<Bench novo />);

    expect(screen.queryByTestId("modo-de-conhecimento")).toBeNull();

    expect(screen.getByTestId(`base-${POLICY.id}`)).toBeTruthy();
  });
});
