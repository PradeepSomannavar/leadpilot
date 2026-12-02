import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const get = vi.hoisted(() => vi.fn());
const togglePanelContact = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("@/app/actions/inbox/togglePainelDoContato", () => ({ togglePainelDoContato: togglePanelContact }));

const ORG = "00000000-0000-4000-8000-0000000005aa";
const CONTACT = "c0000000-0000-4000-8000-000000000001";
const CONVERSATION = "cv-1";

const conversation = {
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
  channel_sessions: { provider: "waha" },
  contacts: {
    id: CONTACT,
    display_name: "Fulana",
    name: null,
    phone_number: "5511999",
    tags: [],
    is_anonymized: false,
  },
};

const summary = {
  data: {
    leads: [
      {
        id: "l-1",
        title: "Felipe",
        status: "open",
        value_cents: null,
        currency: null,
        updated_at: "2026-09-15T12:00:00Z",
        pipeline_id: "p-1",
        stage_id: "s-1",
        custom_fields: {},
        field_defs: [],
        funil_nome: "Source",
        etapa_nome: "New",
        etapas_do_funil: [{ id: "s-1", name: "New", is_won: false, is_lost: false }],
      },
    ],
    orders: [],
    activities: [],
    demandas: [],
    fatos: [],
    historico: [],
  },
};

get.mockImplementation(async (url?: string) => {
  const bruto = url ?? "";
  if (bruto === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
  if (bruto.includes("crm-summary")) return summary;
  return { data: [] };
});

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));
vi.mock("@/hooks/inbox/useConversationsRealtime", () => ({
  useConversationsRealtime: () => ({
    data: { pages: [{ data: [conversation] }] },
    realtimeStatus: "ok",
    seguranca: { divergencias: 0 },
  }),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({
  prepareRealtimeAuthentication: vi.fn().mockResolvedValue(undefined),
  createClient: () => ({
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app/inbox",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));


vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-1", role: "admin", support: null, is_platform_admin: false },
    activeOrg: { orgId: ORG, name: "Org", role: "admin" },
  }),
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: () => undefined }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/components/inbox/ConversationList", () => ({ ConversationList: () => null }));
vi.mock("@/components/inbox/InboxFilters", () => ({ InboxFilters: () => null }));
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/ConversationHeader", () => ({ ConversationHeader: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({ InboxKeyboardShortcuts: () => null }));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));
vi.mock("@/components/inbox/NumeroForaDoAr", () => ({ NumeroForaDoAr: () => null }));
vi.mock("@/components/inbox/PainelIniciarConversa", () => ({ BotaoIniciarConversa: () => null }));

vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false, isLoading: false }),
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
vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";

beforeAll(() => {

  Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true, writable: true });
  Element.prototype.getBoundingClientRect = function (): DOMRect {
    return {
      width: 1040,
      left: 0,
      right: 1040,
      top: 0,
      bottom: 800,
      x: 0,
      y: 0,
      height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

beforeEach(() => {
  togglePanelContact.mockClear();
  window.localStorage.clear();
});

function build(panelRecolhidoInitial = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout initialSelectedId={CONVERSATION} painelRecolhidoInicial={panelRecolhidoInitial} />
    </QueryClientProvider>,
  );
}


function grid(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-realtime-status]");
  if (!el) throw new Error("a grade do Inbox não renderizou");
  return el;
}

const trailOfRecord = "xl:grid-cols-[272px_1fr_296px]";
const trailRail = "xl:grid-cols-[272px_1fr_2.75rem]";

const buttonCollect = () => screen.getByRole("button", { name: "Collapse contact panel" });
const buttonExpand = () => screen.getByRole("button", { name: "Expand contact panel" });

describe("Inbox — collapse contact panel (#3004)", () => {
  it("open: panel draws content and control at the top", async () => {
    build();
    await screen.findByTestId("inbox-demandas");
    expect(screen.queryByTestId("inbox-painel-recolhido")).toBeNull();
    expect(grid().className).toContain(trailOfRecord);
    expect(grid().className).not.toContain(trailRail);

    expect(buttonCollect()).toBeInTheDocument();
  });

  it("clicking collapses the entire panel: only the track remains, and the conversation gains width", async () => {
    const user = userEvent.setup();
    build();
    await screen.findByTestId("inbox-demandas");

    await user.click(buttonCollect());


    expect(screen.queryByTestId("inbox-demandas")).toBeNull();
    expect(screen.queryByText("Recent deals")).toBeNull();

    expect(screen.getByTestId("inbox-painel-recolhido")).toBeInTheDocument();
    expect(buttonExpand()).toBeInTheDocument();

    await waitFor(() => expect(grid().className).toContain(trailRail));
    expect(grid().className).not.toContain(trailOfRecord);


    expect(togglePanelContact).toHaveBeenCalledWith(false);
  });

  it("clicking again brings the panel back, with the tab at the same width as before", async () => {
    const user = userEvent.setup();
    build();
    await screen.findByTestId("inbox-demandas");

    await user.click(buttonCollect());
    await waitFor(() => expect(screen.getByTestId("inbox-painel-recolhido")).toBeInTheDocument());

    await user.click(buttonExpand());


    expect(screen.queryByTestId("inbox-painel-recolhido")).toBeNull();
    expect(await screen.findByTestId("inbox-demandas")).toBeInTheDocument();
    await waitFor(() => expect(grid().className).toContain(trailOfRecord));
    expect(grid().className).not.toContain(trailRail);

    expect(togglePanelContact).toHaveBeenLastCalledWith(true);
  });

  it("the server's preference wins in the first painting: he is born collected", async () => {
    build(true);
    expect(await screen.findByTestId("inbox-painel-recolhido")).toBeInTheDocument();
    expect(screen.queryByTestId("inbox-demandas")).toBeNull();
    expect(grid().className).toContain(trailRail);

    expect(togglePanelContact).not.toHaveBeenCalled();
  });

  it("the plug divider disappears when there is no plug to adjust", async () => {
    const user = userEvent.setup();
    build();
    await screen.findByTestId("inbox-demandas");

    expect(screen.getAllByRole("separator")).toHaveLength(2);

    await user.click(buttonCollect());


    expect(screen.getAllByRole("separator")).toHaveLength(1);
  });
  it("collapsed with the divider adjusted (xl): the inline style swaps the plug for the rail", async () => {


    window.localStorage.setItem("inbox:divisorias:xl", JSON.stringify({ lista: 300, ficha: 320 }));
    build(true);
    await screen.findByTestId("inbox-painel-recolhido");
    await waitFor(() =>
      expect(grid().style.gridTemplateColumns).toBe("300px minmax(0px, 1fr) 2.75rem"),
    );
  });

  it("collapsed on a column-less screen (768–1279px): no empty track on the right", async () => {
    window.innerWidth = 1000;
    try {
      window.localStorage.setItem("inbox:divisorias:md", JSON.stringify({ lista: 320, ficha: 300 }));
      build(true);
      await waitFor(() => expect(grid().style.gridTemplateColumns).toBe("320px minmax(0px, 1fr)"));
    } finally {
      window.innerWidth = 1440;
    }
  });
});
