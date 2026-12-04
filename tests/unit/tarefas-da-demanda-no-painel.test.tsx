import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";
import type { Role } from "@/lib/auth/types";

vi.mock("@/components/inbox/TarefasDaDemanda", () => ({
  TarefasDaDemanda: ({ demandaId: requestId, podeEditar: canEdit }: { demandaId: string | null; podeEditar: boolean }) =>
    requestId ? (
      <div data-testid="duble-tarefas" data-demanda={requestId} data-pode-editar={String(canEdit)} />
    ) : null,
}));

const CONTACT = "c0000000-0000-4000-8000-000000000001";
const CURRENT = "d0000000-0000-4000-8000-000000000001";

const conversation = {
  id: "cv-1",
  organization_id: "org-1",
  contact_id: CONTACT,
  current_demanda_id: CURRENT,
  tags: [],
  contacts: { id: CONTACT, display_name: "Fulana", name: null, phone_number: "5511999", tags: [] },
} as unknown as React.ComponentProps<typeof CRMSidePanel>["conversation"];

const REQUEST_OPEN = {
  id: CURRENT,
  revision: 1,
  aberta_em: new Date(Date.now() - 3_600_000).toISOString(),
  origem: "inbound",
  estado: "aberta",
  proximo_passo: "Ligar amanhã",
  proximo_passo_em: null,
  prazo_em: null,
};

const answer = (requests: unknown[]) => ({
  data: { leads: [], orders: [], activities: [], demandas: requests, fatos: [], historico: [] },
});

const get = vi.fn();
vi.mock("@/lib/api/client", () => ({
  apiClient: { get: (...args: unknown[]) => get(...args), post: vi.fn(), patch: vi.fn() },
}));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));


vi.mock("@/components/contacts/CartaoDaCarteira", () => ({ CartaoDaCarteira: () => null }));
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

const session = vi.hoisted(() => ({ papel: "agent" as Role }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-1", is_platform_admin: false, support: null },
    activeOrg: { orgId: "org-1", role: session.papel },
  }),
}));

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  session.papel = "agent";
});

describe("inbox panel — the task section of the demand (#2842)", () => {
  it("(A) ⭐ viewer sees the section, but without being able to create it", async () => {
    session.papel = "viewer";
    get.mockResolvedValue(answer([REQUEST_OPEN]));
    renderPanel();

    const section = await screen.findByTestId("duble-tarefas");
    expect(section.getAttribute("data-pode-editar")).toBe("false");
  });

  it("(A) agent creates", async () => {
    get.mockResolvedValue(answer([REQUEST_OPEN]));
    renderPanel();

    const section = await screen.findByTestId("duble-tarefas");
    expect(section.getAttribute("data-pode-editar")).toBe("true");
  });

  it("(B) ⭐ current demand CLOSED: the section disappears, along with 'No open demand'", async () => {

    get.mockResolvedValue(answer([]));
    renderPanel();

    const requests = await screen.findByTestId("inbox-demandas");
    await waitFor(() => expect(requests.textContent).toMatch(/No open cases/i));
    expect(screen.queryByTestId("duble-tarefas")).toBeNull();
  });

  it("(B) current demand OPEN: the section appears attached to it", async () => {
    get.mockResolvedValue(answer([REQUEST_OPEN]));
    renderPanel();

    const section = await screen.findByTestId("duble-tarefas");
    expect(section.getAttribute("data-demanda")).toBe(CURRENT);
  });
});
