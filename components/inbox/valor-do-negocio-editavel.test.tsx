import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

const state = vi.hoisted(() => ({ papel: "agent" as "agent" | "viewer" }));
const get = vi.hoisted(() => vi.fn());
const patch = vi.hoisted(() => vi.fn());
const post = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: (...args: unknown[]) => post(...args),
    patch: (...args: unknown[]) => patch(...args),
  },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { support: null, is_platform_admin: false },
    activeOrg: { orgId: "org-1", name: "Org", role: state.papel, currency: "BRL" },
  }),
}));
vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));
vi.mock("@/components/contacts/CartaoDaCarteira", () => ({ CartaoDaCarteira: () => null }));

window.HTMLElement.prototype.scrollIntoView = vi.fn();
window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
window.HTMLElement.prototype.setPointerCapture = vi.fn();
window.HTMLElement.prototype.releasePointerCapture = vi.fn();

const CONTACT = "c0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const DEAL = {
  id: "l-1",
  title: "Felipe",
  status: "open",
  value_cents: 50000,
  currency: "BRL",
  updated_at: "2026-09-15T12:00:00Z",
  pipeline_id: "p-1",
  stage_id: "s-1",
  custom_fields: {},
  field_defs: [],
  funil_nome: "Source",
  etapa_nome: "New",
  etapas_do_funil: [{ id: "s-1", name: "New", is_won: false, is_lost: false }],
};

function summary(leads: unknown[]) {
  return { data: { leads, orders: [], activities: [], demandas: [], fatos: [], historico: [] } };
}

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.papel = "agent";
  get.mockReset();
  patch.mockReset();
  post.mockReset();
  get.mockResolvedValue(summary([DEAL]));
  patch.mockResolvedValue({ data: { ...DEAL, value_cents: 123456 } });
});

describe("Inbox panel — editable deal value", () => {
  it("1. The field appears below pipeline stage and saves «1.234,56» as 123456 cents", async () => {
    renderPanel();
    const user = userEvent.setup();

    const stage = await screen.findByTestId("inbox-etapa-do-negocio");
    const block = await screen.findByTestId("inbox-valor-do-negocio");
    expect(
      stage.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const field = screen.getByTestId("inbox-valor-input") as HTMLInputElement;
    await user.clear(field);
    await user.type(field, "1.234,56");
    await user.click(screen.getByTestId("inbox-valor-salvar"));

    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith("/api/v1/leads/l-1", { value_cents: 123456 }),
    );
    const sent = patch.mock.calls[0]![1] as { value_cents: number };
    expect(Number.isInteger(sent.value_cents)).toBe(true);
    expect(sent.value_cents).toBe(123456);
  });

  it("2. Users below the role threshold see the value without an input", async () => {
    state.papel = "viewer";
    renderPanel();

    const blockLocal = await screen.findByTestId("inbox-valor-do-negocio");
    expect(blockLocal.textContent).toContain("R$");
    expect(blockLocal.textContent).toContain("500,00");
    expect(screen.queryByTestId("inbox-valor-input")).toBeNull();
    expect(screen.queryByTestId("inbox-valor-salvar")).toBeNull();
  });

  it("3. An empty field does not silently erase the existing value", async () => {
    renderPanel();
    const user = userEvent.setup();

    const fieldLocal = (await screen.findByTestId("inbox-valor-input")) as HTMLInputElement;
    await user.clear(fieldLocal);
    await user.click(screen.getByTestId("inbox-valor-salvar"));

    await new Promise((r) => setTimeout(r, 50));
    expect(patch).not.toHaveBeenCalled();
  });

  it("4. Invalid text neither erases the existing value nor sends a request", async () => {
    renderPanel();
    const user = userEvent.setup();

    const fieldLocal2 = (await screen.findByTestId("inbox-valor-input")) as HTMLInputElement;
    await user.clear(fieldLocal2);
    await user.type(fieldLocal2, "abc");
    await user.click(screen.getByTestId("inbox-valor-salvar"));

    await new Promise((r) => setTimeout(r, 50));
    expect(patch).not.toHaveBeenCalled();
  });
});
