import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const ORG = "00000000-0000-4000-8000-0000000005bb";
const CONTACT = "c0000000-0000-4000-8000-0000000000b1";

const scenario = vi.hoisted(() => ({
  papel: "agent" as string,
  suporte: null as null | { access_mode: string },
  recusa: null as "sem_interesse" | "outra" | null,
  resumoFalha: false,
  get: vi.fn(),
  post: vi.fn(),
}));



vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-eu", role: scenario.papel, support: scenario.suporte, is_platform_admin: false },
    activeOrg: { orgId: "00000000-0000-4000-8000-0000000005bb", name: "Org", role: scenario.papel },
  }),
  usePermission: () => true,
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => scenario.get(...args),
    post: (...args: unknown[]) => scenario.post(...args),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app/inbox",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false, isLoading: false }),
}));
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
vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));
vi.mock("@/components/contacts/CartaoDaCarteira", () => ({ CartaoDaCarteira: () => null }));

import { CRMSidePanel } from "@/components/inbox/CRMSidePanel";

const conversation = {
  id: "cv-1",
  organization_id: ORG,
  contact_id: CONTACT,
  channel_session_id: "cs-1",
  status: "open",
  tags: [],
  assigned_to_user_id: null,
  bot_silenced_until: null,
  service_revision: 1,
  current_demanda_id: null,
  last_inbound_at: "2026-11-14T12:00:00Z",
  unread_count_for_assignee: 0,
  channel_sessions: null,
  contacts: {
    id: CONTACT,
    display_name: "Oficina do Zé",
    name: null,
    phone_number: "5585999998888",
    tags: [],
    is_anonymized: false,
  },
} as unknown as ConversationWithContact;

scenario.get.mockImplementation(async (url?: string) => {
  if (String(url ?? "").includes("crm-summary")) {
    if (scenario.resumoFalha) throw new Error("rede fora");
    return {
      data: {
        leads: [],
        orders: [],
        activities: [],
        demandas: [],
        fatos: [],
        historico: [],
        recusa_de_ofertas: scenario.recusa,
      },
    };
  }
  return { data: [] };
});
scenario.post.mockImplementation(async () => ({
  data: { gravado: true, negocios_fechados: 1, followups_encerrados: 1 },
}));

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CRMSidePanel conversation={conversation} />
    </QueryClientProvider>,
  );
}

const readingsDoSummary = () =>
  scenario.get.mock.calls.filter((c) => String(c[0]).includes("crm-summary")).length;

async function waitSummary() {
  if (scenario.resumoFalha) await screen.findAllByText("Couldn't read this data.");
  else await screen.findByText("No deals.");
}

beforeEach(() => {
  scenario.papel = "agent";
  scenario.suporte = null;
  scenario.recusa = null;
  scenario.resumoFalha = false;
  scenario.get.mockClear();
  scenario.post.mockClear();
});

describe("conversation panel · no interest", () => {
  it("without refusal: the button appears, confirm first, save it in the form route and reread the summary", async () => {
    const u = userEvent.setup();
    build();
    const button = await screen.findByTestId("marcar-sem-interesse");
    const before = readingsDoSummary();

    await u.click(button);
    expect(scenario.post).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Only an administrator can undo it, in the LGPD tab\./)).toBeInTheDocument();
    await u.click(within(dialog).getByRole("button", { name: "Mark as not interested" }));

    await waitFor(() => expect(scenario.post).toHaveBeenCalledTimes(1));
    expect(String(scenario.post.mock.calls[0]?.[0])).toBe(`/api/v1/contacts/${CONTACT}/sem-interesse`);
    await waitFor(() => expect(readingsDoSummary()).toBeGreaterThan(before));
  });

  it("with 'no interest' refusal: the badge appears and the button disappears", async () => {
    scenario.recusa = "sem_interesse";
    build();
    await waitSummary();
    expect(within(screen.getByTestId("inbox-contato")).getByText("Not interested in offers")).toBeInTheDocument();
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
  });

  it("with refusal from another origin: neither seal nor button on top", async () => {
    scenario.recusa = "outra";
    build();
    await waitSummary();
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
    expect(screen.queryByText("Not interested in offers")).toBeNull();
  });

  it("summary in error: button does not appear (screen failed to see refusal)", async () => {
    scenario.resumoFalha = true;
    build();
    await waitSummary();
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
  });

  it("reader (viewer) does not see the button", async () => {
    scenario.papel = "viewer";
    build();
    await waitSummary();
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
  });

  it("read-only support does not see the button", async () => {
    scenario.papel = "admin";
    scenario.suporte = { access_mode: "support_readonly" };
    build();
    await waitSummary();
    expect(screen.queryByTestId("marcar-sem-interesse")).toBeNull();
  });
});
