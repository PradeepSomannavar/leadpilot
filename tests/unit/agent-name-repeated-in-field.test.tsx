import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { translate } from "@/lib/i18n/dicionario";

const ORG = "33333333-3333-4333-8333-333333333333";
const CHANNEL = "22222222-2222-4222-8222-222222222222";
const CREDENTIAL = "11111111-1111-4111-8111-111111111111";



beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

const actions = vi.hoisted(() => ({ salvar: vi.fn(), publicar: vi.fn(), criar: vi.fn() }));
const empurrar = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: empurrar, refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/app/ai/agents/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));
vi.mock("@/app/app/ai/agents/[id]/_actions", () => ({
  saveAgentDraftAction: actions.salvar,
  publishAgentAction: actions.publicar,
  createMcpAgentAction: actions.criar,
}));

import { toast } from "sonner";
import { AgentForm } from "@/app/app/ai/agents/[id]/_components/AgentForm";

function openCreation() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <AgentForm
        mode="create"
        provedorPadrao="anthropic"
        credentials={
          [
            {
              id: CREDENTIAL,
              organization_id: ORG,
              provider: "anthropic",
              label: "chave da casa",
              api_key_last4: "1234",
              validated_at: "2026-01-01T00:00:00Z",
              validation_error: null,
              models_available: [],
              is_active: true,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ] as never
        }
        channelSessions={[{ id: CHANNEL, display_name: "WhatsApp da clínica", status: "WORKING" }] as never}
      />
    </QueryClientProvider>,
  );
}


async function fillForm(name: string) {
  fireEvent.change(document.querySelector("#name")!, { target: { value: name } });
  const template = await waitFor(() => {
    const el = document.querySelector("#model");
    if (!el || el.tagName !== "INPUT") throw new Error("o campo de modelo ainda é o combobox");
    return el as HTMLInputElement;
  });
  fireEvent.change(template, { target: { value: "claude-sonnet-5" } });

  fireEvent.click(document.querySelector("#credential_id")!);
  const option = await screen.findByRole("option", { name: /chave da casa/ });
  fireEvent.click(option);
}

async function create() {
  fireEvent.click(screen.getByRole("button", { name: /Create agent/i }));
  await waitFor(() => expect(actions.criar).toHaveBeenCalled());
}

const RESPONSES: Record<string, unknown> = {
  "/api/v1/ai/providers/anthropic/models": { data: { models: [] } },
  "/api/v1/mcp/tools": { data: { tools: [] } },
  "/api/v1/ai/followup-flows": { data: [] },
};
const notPlanned: string[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  actions.criar.mockResolvedValue({ ok: false, error: "agent_name_taken" });
  vi.stubGlobal("fetch", async (url: string) => {
    if (!(url in RESPONSES)) {
      notPlanned.push(url);
      return new Response("{}", { status: 404, headers: { "content-type": "application/json" } });
    }
    return new Response(JSON.stringify(RESPONSES[url]), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
});

afterEach(() => {
  const out = notPlanned.splice(0);
  vi.unstubAllGlobals();
  expect(out, "consulta não prevista no teste").toEqual([]);
});

describe("create agent with name that already exists in the organization", () => {
  it("the phrase appears in the name FIELD, linked to it — and not in a toast", async () => {
    openCreation();
    await fillForm("Recepção");
    await create();

    const phrase = await screen.findByTestId("erro-do-nome");
    expect(phrase).toHaveTextContent("An agent with this name already exists.");

    const fieldOfName = document.getElementById("name")!;
    expect(fieldOfName.getAttribute("aria-describedby")).toBe("erro-do-nome");
    expect(fieldOfName).toHaveAttribute("aria-invalid", "true");

    expect(phrase).toHaveAttribute("role", "alert");


    expect(toast.error, "a recusa do nome virou toast genérico").not.toHaveBeenCalled();
    expect(empurrar).not.toHaveBeenCalled();
  });

  it("typing in the name deletes the sentence — it was about the rejected name", async () => {
    openCreation();
    await fillForm("Recepção");
    await create();
    expect(await screen.findByTestId("erro-do-nome")).toBeInTheDocument();

    fireEvent.change(document.getElementById("name")!, { target: { value: "Recepção 2" } });
    expect(screen.queryByTestId("erro-do-nome")).not.toBeInTheDocument();
    expect(document.getElementById("name")).toHaveAttribute("aria-invalid", "false");
  });

  it("the phrase exists in pt (key), es (dictionary) and en (catalog)", () => {
    const phrase = "An agent with this name already exists.";
    expect(translate(phrase)).toBe(phrase);
    expect(translate("Já existe um agente com esse nome.")).toBe(phrase);
  });
});
