import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ modulos: [] as string[] }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: vi.fn(async () => ({ data: [] })), post: vi.fn(), patch: vi.fn(), put: vi.fn(), del: vi.fn() },
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useEnabledModules: () => h.modulos,
  useEnabledCapabilities: () => [],
  useAuth: () => ({ activeOrg: { modulos_ligados: h.modulos } }),
}));
vi.mock("@/hooks/team/useSectors", () => ({ useSectors: () => ({ data: { data: [] }, isError: false }) }));
vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useCreateAutomationRule: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateAutomationRule: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));
vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  useWebhookSources: () => ({ data: { data: [] } }),
  usePipelines: () => ({ data: { data: [] } }),
  usePipelineStages: () => ({ data: undefined }),
}));

import { RuleEditor } from "@/app/app/webhooks/_components/RuleEditor";
import { AutomationPalette } from "@/app/app/webhooks/automacoes/[id]/_components/AutomationPalette";
import type { AutomationRuleRow } from "@/hooks/webhooks/useAutomationRules";

const LABEL = "Set the conversation's department";

afterEach(() => cleanup());

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

function rule(actions: AutomationRuleRow["actions"]): AutomationRuleRow {
  return {
    id: "regra-1",
    organization_id: "org-1",
    name: "Boleto vai para o Financeiro",
    trigger_event: "message.received",
    conditions: [],
    actions,
    trigger_config: {},
    is_active: false,
    last_run_at: null,
    run_count: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    last_change_actor_kind: null,
    last_change_at: null,
  };
}

function buildEditor(modules: string[], actions: AutomationRuleRow["actions"]) {
  h.modulos = modules;
  const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={customer}>
      <RuleEditor open onOpenChange={vi.fn()} rule={rule(actions)} />
    </QueryClientProvider>,
  );
}

async function openAddAction() {
  const trigger = (await screen.findByText("Add action")).closest("button");
  fireEvent.click(trigger!);

  await screen.findByRole("option", { name: "Add tag" });
}

describe("Defining the sector of the conversation follows the Sectors module", () => {
  it("linked module: the 'Add action' selector offers", async () => {
    buildEditor(["setores"], [{ type: "add_tag", config: { tags: ["x"] } }]);
    await openAddAction();
    expect(screen.getByRole("option", { name: LABEL })).toBeInTheDocument();
  });

  it("module off: 'Add action' selector does not offer", async () => {
    buildEditor([], [{ type: "add_tag", config: { tags: ["x"] } }]);
    await openAddAction();
    expect(screen.queryByRole("option", { name: LABEL })).toBeNull();
  });

  it("module turned off in a rule that already records the action: the saved box remains on the screen", async () => {
    buildEditor([], [{ type: "define_sector", config: { sector_id: "" } }]);
    expect(await screen.findByText(LABEL)).toBeInTheDocument();
  });

  it("canvas palette: offers with the module on and hides with it off", () => {
    h.modulos = ["setores"];
    render(<AutomationPalette evento="message.received" temCondicoes={false} onAdd={() => {}} />);
    expect(screen.getByTestId("paleta-define_sector")).toBeInTheDocument();
    cleanup();

    h.modulos = [];
    render(<AutomationPalette evento="message.received" temCondicoes={false} onAdd={() => {}} />);
    expect(screen.queryByTestId("paleta-define_sector")).toBeNull();

    expect(screen.getByTestId("paleta-add_tag")).toBeInTheDocument();
  });
});
