import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";


beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

const h = vi.hoisted(() => ({ criar: vi.fn(), atualizar: vi.fn() }));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(async () => ({ data: [] })),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  },
}));
vi.mock("@/hooks/webhooks/useAutomationRules", () => ({
  useCreateAutomationRule: () => ({ isPending: false, mutateAsync: h.criar }),
  useUpdateAutomationRule: () => ({ isPending: false, mutateAsync: h.atualizar }),
}));
vi.mock("@/hooks/webhooks/useWebhookSources", () => ({
  useWebhookSources: () => ({ data: { data: [] } }),
  usePipelines: () => ({ data: { data: [] } }),
  usePipelineStages: () => ({ data: undefined }),
}));

import { RuleEditor } from "@/app/app/webhooks/_components/RuleEditor";
import type { AutomationRuleRow } from "@/hooks/webhooks/useAutomationRules";

const rule: AutomationRuleRow = {
  id: "regra-1",
  organization_id: "org-1",
  name: "Data prevista mudou",
  trigger_event: "lead.updated",
  conditions: [{ field: "event.fields", op: "campo_alterado", value: "expected_close_date" }],
  actions: [{ type: "add_tag", config: { tags: ["data"] } }],
  trigger_config: {},
  is_active: true,
  last_run_at: null,
  run_count: 0,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  last_change_actor_kind: null,
  last_change_at: null,
};

beforeEach(() => {
  h.criar.mockReset();
  h.atualizar.mockReset();
});

describe("condition 'was changed' in editor (#1749)", () => {
  it("⭐ the field is chosen from a list with a readable name, and the choice saves the name of the column", async () => {
    const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={customer}>
        <RuleEditor open onOpenChange={vi.fn()} rule={rule} />
      </QueryClientProvider>,
    );

    const selector = screen.getByRole("combobox", { name: "Deal field" });
    expect(selector.textContent, "a linha abriu sem o seletor de campo").toContain("Expected close date");
    expect(screen.queryByPlaceholderText("Value"), "voltou a caixa de texto livre").toBeNull();

    fireEvent.click(selector);
    fireEvent.click(await screen.findByRole("option", { name: "Value" }));

    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(h.atualizar).toHaveBeenCalledTimes(1));
    const payload = h.atualizar.mock.calls[0]![0] as { conditions: unknown };
    expect(payload.conditions).toEqual([{ field: "event.fields", op: "campo_alterado", value: "value_cents" }]);
  });

  it("the 'has been changed' operator is only offered in the changed field line", async () => {
    const customer = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={customer}>
        <RuleEditor
          open
          onOpenChange={vi.fn()}
          rule={{ ...rule, conditions: [{ field: "lead.title", op: "eq", value: "x" }] }}
        />
      </QueryClientProvider>,
    );

    const operators = screen.getAllByRole("combobox").find((c) => c.textContent?.trim() === "is");
    expect(operators, "não achei o seletor de operador").toBeTruthy();
    fireEvent.click(operators!);
    const list = await screen.findByRole("listbox");
    expect(within(list).queryByRole("option", { name: "was changed" })).toBeNull();
    expect(within(list).getByRole("option", { name: "contains" })).toBeTruthy();
  });
});
