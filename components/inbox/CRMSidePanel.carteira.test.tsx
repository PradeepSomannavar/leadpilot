import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const ORG = "00000000-0000-4000-8000-0000000005aa";
const CONTACT = "c0000000-0000-4000-8000-000000000001";
const CONVERSATION = "cv-1";
const MARIA = "d0000000-0000-4000-8000-00000000000a";

const scenario = vi.hoisted(() => ({
  papel: "manager" as string,
  get: vi.fn(),
  patch: vi.fn(),
}));

vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-eu", role: scenario.papel, support: null, is_platform_admin: false },
    activeOrg: { orgId: "00000000-0000-4000-8000-0000000005aa", name: "Org", role: scenario.papel },
  }),
  usePermission: () => true,
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => scenario.get(...args),
    patch: (...args: unknown[]) => scenario.patch(...args),
    post: vi.fn(),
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

import { CRMSidePanel } from "./CRMSidePanel";

const conversationLocal = {
  id: CONVERSATION,
  organization_id: ORG,
  contact_id: CONTACT,
  channel_session_id: "cs-1",
  status: "open",
  tags: [],
  assigned_to_user_id: null,
  bot_silenced_until: null,
  service_revision: 1,
  current_demanda_id: null,
  last_inbound_at: "2026-09-15T12:00:00Z",
  unread_count_for_assignee: 0,
  channel_sessions: null,
  contacts: {
    id: CONTACT,
    display_name: "Fulana",
    name: null,
    phone_number: "5511999",
    tags: [],
    is_anonymized: false,
  },
} as unknown as ConversationWithContact;

const summary = {
  data: { leads: [], orders: [], activities: [], demandas: [], fatos: [], historico: [] },
};

const MEMBERS = { data: [{ user_id: MARIA, role: "agent", full_name: "Maria Vendas" }] };

let ownerInPortfolio: string | null = MARIA;
let failureOfRead = false;
let canChange = true;

scenario.get.mockImplementation(async (url?: string) => {
  const raw = url ?? "";
  if (raw.includes("/carteira")) {
    if (failureOfRead) throw new Error("rede fora");
    return {
      data: {
        contact_id: CONTACT,
        dono_user_id: ownerInPortfolio,
        qualificado: true,
        pode_alterar: canChange,
      },
    };
  }
  if (raw.includes("team/assignable")) return MEMBERS;
  if (raw.includes("crm-summary")) return summary;
  return { data: [] };
});
scenario.patch.mockImplementation(async () => ({ data: { contact_id: CONTACT, carteira_user_id: MARIA } }));

beforeEach(() => {
  scenario.papel = "manager";
  scenario.get.mockClear();
  scenario.patch.mockClear();
  ownerInPortfolio = MARIA;
  failureOfRead = false;
  canChange = true;
});

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CRMSidePanel conversation={conversationLocal} />
    </QueryClientProvider>,
  );
}

const block = () => screen.getByTestId("inbox-bloco-carteira");

const urlsRequested = () => scenario.get.mock.calls.map((c) => String(c[0]));

describe("#3026 — portfolio block in the Inbox contact panel", () => {
  it("Shows the portfolio OWNER using the same card as the contact record", async () => {
    mount();

    const section = await screen.findByTestId("inbox-bloco-carteira");
    expect(within(section).getByTestId("carteira-do-contato")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(section).getByTestId("carteira-dono").textContent).toContain("Maria Vendas"),
    );
  });

  it("An unowned contact shows empty state without writing anything automatically", async () => {
    ownerInPortfolio = null;
    mount();

    const sectionLocal = await screen.findByTestId("inbox-bloco-carteira");
    await waitFor(() => expect(within(sectionLocal).getByTestId("carteira-vazio")).toBeInTheDocument());
    expect(within(sectionLocal).queryByTestId("carteira-dono")).toBeNull();
    expect(scenario.patch).not.toHaveBeenCalled();
  });

  it("CONTROL: read failure does NOT become an absent portfolio", async () => {
    failureOfRead = true;
    mount();

    await waitFor(() => expect(screen.queryByTestId("carteira-do-contato")).toBeNull());
    expect(screen.queryByTestId("carteira-vazio")).toBeNull();
    expect(screen.queryByTestId("carteira-dono")).toBeNull();
  });
});

describe("#3026 — set portfolio through the SAME record entry point", () => {
  it("With permission, the button writes through the existing portfolio route, not a new one", async () => {
    const u = userEvent.setup();
    mount();

    const sectionLocal2 = await screen.findByTestId("inbox-bloco-carteira");
    const selector = (await within(sectionLocal2).findByTestId("carteira-seletor")) as HTMLSelectElement;
    await waitFor(() => expect(selector.value).toBe(MARIA));

    await u.selectOptions(selector, "__sem_dono__");
    const save = within(sectionLocal2).getByTestId("carteira-salvar") as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    await u.click(save);

    await waitFor(() => expect(scenario.patch).toHaveBeenCalledTimes(1));
    expect(scenario.patch.mock.calls[0]![0]).toBe(`/api/v1/contacts/${CONTACT}/carteira`);
    expect(scenario.patch.mock.calls[0]![1]).toEqual({ dono_user_id: null, origem: "manual" });
  });

  it("CONTROL: an 'agent' OUTSIDE the customer sees the block without a button (`pode_alterar: false`)", async () => {
    scenario.papel = "agent";
    canChange = false;
    mount();

    const sectionLocal3 = await screen.findByTestId("inbox-bloco-carteira");
    await waitFor(() => expect(within(sectionLocal3).getByTestId("carteira-dono")).toBeInTheDocument());
    expect(within(sectionLocal3).queryByTestId("carteira-seletor")).toBeNull();
    expect(within(sectionLocal3).queryByTestId("carteira-salvar")).toBeNull();
  });

  it("#3746 — an 'agent' owning the customer sees the selector and saves through the same entry point", async () => {
    scenario.papel = "agent";
    canChange = true;
    const u = userEvent.setup();
    mount();

    const sectionLocal4 = await screen.findByTestId("inbox-bloco-carteira");
    const selectorLocal = (await within(sectionLocal4).findByTestId("carteira-seletor")) as HTMLSelectElement;
    await waitFor(() => expect(selectorLocal.value).toBe(MARIA));

    await u.selectOptions(selectorLocal, "__sem_dono__");
    const saveLocal = within(sectionLocal4).getByTestId("carteira-salvar") as HTMLButtonElement;
    await waitFor(() => expect(saveLocal.disabled).toBe(false));
    await u.click(saveLocal);

    await waitFor(() => expect(scenario.patch).toHaveBeenCalledTimes(1));
    expect(scenario.patch.mock.calls[0]![0]).toBe(`/api/v1/contacts/${CONTACT}/carteira`);
  });

  it("CONTROL: a 'viewer' cannot see the block — portfolio GET requires agent+", async () => {
    scenario.papel = "viewer";
    mount();

    await screen.findByTestId("inbox-demandas");
    expect(screen.queryByTestId("inbox-bloco-carteira")).toBeNull();
    expect(screen.queryByTestId("carteira-do-contato")).toBeNull();
    expect(urlsRequested().some((u) => u.includes("/carteira"))).toBe(false);
  });
});
