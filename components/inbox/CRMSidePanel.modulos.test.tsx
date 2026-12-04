import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";
import {
  MODULOS_DA_LATERAL,
  normalizarModulos,
  type ModuloDaLateral,
} from "@/lib/inbox/modulos-da-lateral";

const ORG = "00000000-0000-4000-8000-0000000005aa";
const CONTACT = "c0000000-0000-4000-8000-000000000001";
const CONVERSATION = "cv-1";

const SIDEBAR_OF_TODAY = [
  "contato",
  "tags-do-contato",
  "carteira",
  "anuncio",
  "perfil-enriquecido",
  "tags-da-conversa",
  "demandas",
  "tarefas",
  "followup",
  "memoria",
  "roteiros",
  "leads",
  "compras",
  "pedidos",
  "atividade",
  "acervo",
];

const h = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  salvar: vi.fn(),
  capturado: { onDragEnd: null as ((r: unknown) => void) | null },
  gravado: null as null | ModuloDaLateral[],
}));

vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-eu", role: "manager", support: null, is_platform_admin: false },
    activeOrg: { orgId: ORG, name: "Org", role: "manager" },
  }),
  usePermission: () => true,
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => h.get(...args),
    patch: (...args: unknown[]) => h.patch(...args),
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
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({ useContactTagVocabulary: () => ({ data: [] }) }));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({ useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => <div data-testid="roteiros" /> }));
vi.mock("@/components/contacts/CartaoDaCarteira", () => ({
  CartaoDaCarteira: () => <div data-testid="carteira-do-contato" />,
}));

vi.mock("@hello-pangea/dnd", () => ({
  DragDropContext: ({ onDragEnd, children }: { onDragEnd: (r: unknown) => void; children: ReactNode }) => {
    h.capturado.onDragEnd = onDragEnd;
    return <div>{children}</div>;
  },
  Droppable: ({ children }: { children: (p: Record<string, unknown>) => ReactNode }) =>
    children({ innerRef: () => {}, droppableProps: {}, placeholder: null }),
  Draggable: ({ children }: { children: (p: Record<string, unknown>, s: Record<string, unknown>) => ReactNode }) =>
    children({ innerRef: () => {}, draggableProps: {}, dragHandleProps: {} }, { isDragging: false }),
}));

vi.mock("@/app/actions/inbox/modulosDaLateral", () => ({
  salvarModulosDaLateral: (...args: unknown[]) => h.salvar(...args),
}));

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

h.get.mockImplementation(async (url?: string) => {
  const raw = url ?? "";
  if (raw.includes("crm-summary")) return summary;
  if (raw.includes("team/assignable")) return { data: [] };
  return { data: [] };
});

h.salvar.mockImplementation(async (entry: ModuloDaLateral[]) => {
  const modules = normalizarModulos(entry);
  h.gravado = modules;
  return { ok: true, modulos: modules };
});

beforeEach(() => {
  vi.clearAllMocks();
  h.capturado.onDragEnd = null;
  h.gravado = null;
});

function mount() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CRMSidePanel conversation={conversationLocal} modulosIniciais={h.gravado ?? undefined} />
    </QueryClientProvider>,
  );
}

function reload(screenLocal: ReturnType<typeof mount>) {
  screenLocal.unmount();
  return mount();
}

const modulesInScreen = () =>
  Array.from(document.querySelectorAll("[data-modulo]")).map((el) => el.getAttribute("data-modulo"));

const openDialog = async () => {
  const u = userEvent.setup();
  await u.click(screen.getByRole("button", { name: "Customize sidebar" }));
  const dialog = await screen.findByRole("dialog");
  return { u, dialogo: dialog };
};

const switchLocal = (dialogLocal: HTMLElement, id: string) =>
  within(within(dialogLocal).getByTestId(`modulo-${id}`)).getByRole("switch") as HTMLButtonElement;

describe("#3008 — CONTROL: a new user sees today's sidebar", () => {
  it("Without a saved preference, all modules appear in today's order", async () => {
    mount();
    await screen.findByTestId("inbox-demandas");

    expect(modulesInScreen()).toEqual(SIDEBAR_OF_TODAY);
    expect(modulesInScreen()).toHaveLength(MODULOS_DA_LATERAL.length);
  });

  it("Blocks remain unchanged: contact, requests, activity, archive", async () => {
    mount();

    await screen.findByTestId("inbox-contato");
    expect(screen.getByTestId("inbox-demandas")).toBeInTheDocument();
    expect(screen.getByTestId("inbox-memoria")).toBeInTheDocument();
    expect(screen.getByTestId("inbox-campos-lead")).toBeInTheDocument();
    expect(screen.getByTestId("inbox-pedidos")).toBeInTheDocument();
    expect(screen.getByTestId("inbox-atividade")).toBeInTheDocument();
    expect(screen.getByTestId("inbox-bloco-acervo")).toBeInTheDocument();
    expect(screen.getByText("Open cases")).toBeInTheDocument();
    expect(screen.getByText("Contact memory")).toBeInTheDocument();
  });
});

describe("#3008 — disabling a module removes it from the sidebar and persists", () => {
  it("A disabled module is not rendered; other modules remain", async () => {
    h.gravado = normalizarModulos([
      { id: "acervo", visivel: false },
      { id: "contato", visivel: true },
    ]);
    mount();

    await screen.findByTestId("inbox-contato");
    expect(screen.queryByTestId("inbox-bloco-acervo")).toBeNull();
    expect(document.querySelector('[data-modulo="acervo"]')).toBeNull();
    expect(document.querySelector('[data-modulo="atividade"]')).not.toBeNull();
    expect(screen.getByTestId("inbox-demandas")).toBeInTheDocument();
  });

  it("Disabling through the SCREEN and saving removes the module now AND after reloading", async () => {
    const screenInitial = mount();
    await screen.findByTestId("inbox-bloco-acervo");
    const { u, dialogo: dialogLocal2 } = await openDialog();

    await u.click(switchLocal(dialogLocal2, "acervo"));
    await u.click(within(dialogLocal2).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.salvar).toHaveBeenCalledTimes(1));
    const sent = h.salvar.mock.calls[0]![0] as ModuloDaLateral[];
    expect(sent.find((m) => m.id === "acervo")).toEqual({ id: "acervo", visivel: false });
    expect(sent).toHaveLength(MODULOS_DA_LATERAL.length);

    await waitFor(() => expect(screen.queryByTestId("inbox-bloco-acervo")).toBeNull());

    reload(screenInitial);
    await screen.findByTestId("inbox-contato");
    expect(screen.queryByTestId("inbox-bloco-acervo")).toBeNull();
    expect(modulesInScreen()).not.toContain("acervo");
    expect(modulesInScreen()).toHaveLength(MODULOS_DA_LATERAL.length - 1);
  });

  it("Restore default restores today's sidebar — all modules in original order", async () => {
    h.gravado = normalizarModulos([{ id: "acervo", visivel: false }]);
    mount();
    await screen.findByTestId("inbox-contato");
    expect(modulesInScreen()).not.toEqual(SIDEBAR_OF_TODAY);

    const { u, dialogo: dialogLocal3 } = await openDialog();
    await u.click(within(dialogLocal3).getByRole("button", { name: "Restore default" }));
    await u.click(within(dialogLocal3).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.salvar).toHaveBeenCalledTimes(1));
    expect(h.salvar.mock.calls[0]![0]).toEqual(
      SIDEBAR_OF_TODAY.map((id) => ({ id, visivel: true })),
    );
  });
});

describe("#3008 — reordering persists", () => {
  it("The stored order renders the sidebar in the chosen order", async () => {
    h.gravado = normalizarModulos([
      { id: "acervo", visivel: true },
      { id: "atividade", visivel: true },
      { id: "pedidos", visivel: true },
    ]);
    mount();

    await screen.findByTestId("inbox-contato");
    const inScreen = modulesInScreen();
    expect(inScreen.slice(0, 3)).toEqual(["acervo", "atividade", "pedidos"]);
    expect(inScreen).toHaveLength(MODULOS_DA_LATERAL.length);
    expect(new Set(inScreen).size).toBe(MODULOS_DA_LATERAL.length);
  });

  it("DRAGGING sends the new order and the sidebar redraws accordingly", async () => {
    mount();
    await screen.findByTestId("inbox-bloco-acervo");

    const { u, dialogo: dialogLocal4 } = await openDialog();
    await waitFor(() => expect(h.capturado.onDragEnd).not.toBeNull());

    await act(async () => {
      h.capturado.onDragEnd?.({
        draggableId: "acervo",
        source: { droppableId: "modulos-da-lateral", index: SIDEBAR_OF_TODAY.length - 1 },
        destination: { droppableId: "modulos-da-lateral", index: 0 },
        reason: "DROP",
        type: "DEFAULT",
        mode: "FLUID",
      });
    });

    await u.click(within(dialogLocal4).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.salvar).toHaveBeenCalledTimes(1));

    const sentLocal = h.salvar.mock.calls[0]![0] as ModuloDaLateral[];
    expect(sentLocal[0]).toEqual({ id: "acervo", visivel: true });
    expect(sentLocal).toHaveLength(MODULOS_DA_LATERAL.length);
    expect(new Set(sentLocal.map((m) => m.id)).size).toBe(MODULOS_DA_LATERAL.length);
    expect(sentLocal.map((m) => m.id)).not.toEqual(SIDEBAR_OF_TODAY);

    await waitFor(() => expect(modulesInScreen()[0]).toBe("acervo"));
  });

  it("Buttons allow reordering without dragging — moving the last module up places it first", async () => {
    mount();
    await screen.findByTestId("inbox-bloco-acervo");

    const { u, dialogo: dialogLocal5 } = await openDialog();
    const upload = within(within(dialogLocal5).getByTestId("modulo-acervo")).getByRole("button", {
      name: /Move up/,
    });
    for (let i = 0; i < SIDEBAR_OF_TODAY.length - 1; i += 1) {
      await u.click(within(within(dialogLocal5).getByTestId("modulo-acervo")).getByRole("button", { name: /Move up/ }));
    }
    expect(upload).toBeInTheDocument();

    await u.click(within(dialogLocal5).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.salvar).toHaveBeenCalledTimes(1));
    expect((h.salvar.mock.calls[0]![0] as ModuloDaLateral[])[0]).toEqual({
      id: "acervo",
      visivel: true,
    });
  });

  it("Canceling neither saves nor changes the sidebar", async () => {
    mount();
    await screen.findByTestId("inbox-bloco-acervo");

    const { u, dialogo: dialogLocal6 } = await openDialog();
    await u.click(switchLocal(dialogLocal6, "acervo"));
    await u.click(within(dialogLocal6).getByRole("button", { name: "Cancel" }));

    expect(h.salvar).not.toHaveBeenCalled();
    expect(modulesInScreen()).toEqual(SIDEBAR_OF_TODAY);
    expect(screen.getByTestId("inbox-bloco-acervo")).toBeInTheDocument();
  });
});

describe("#3008 — save failure does not mislead the person configuring", () => {
  it("Action rejection preserves the sidebar and warns", async () => {
    h.salvar.mockResolvedValueOnce({ ok: false, erro: "falha" });
    mount();
    await screen.findByTestId("inbox-bloco-acervo");

    const { u, dialogo: dialogLocal7 } = await openDialog();
    await u.click(switchLocal(dialogLocal7, "acervo"));
    await u.click(within(dialogLocal7).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(h.salvar).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("inbox-bloco-acervo")).toBeInTheDocument();
    expect(modulesInScreen()).toEqual(SIDEBAR_OF_TODAY);
  });
});

describe("#3008 — on mobile, the settings strip does not cover the Sheet X", () => {
  const zIndex = (el: Element) => Number(/(?:^|\s)z-(\d+)(?:\s|$)/.exec(el.className)?.[1] ?? 0);

  it("The closing X stays above the sticky strip, mounted as in InboxLayout", async () => {
    const { Sheet, SheetContent, SheetTitle } = await import("@/components/ui/sheet");
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Sheet open>
          <SheetContent side="right" className="w-[min(22rem,90vw)] overflow-y-auto p-0">
            <SheetTitle className="sr-only">Ficha do contato</SheetTitle>
            <CRMSidePanel conversation={conversationLocal} />
          </SheetContent>
        </Sheet>
      </QueryClientProvider>,
    );

    const banner = await screen.findByTestId("inbox-cabecalho-do-painel");
    const close = screen.getByRole("button", { name: "Close" });

    expect(zIndex(banner)).toBeGreaterThan(0);
    expect(zIndex(close)).toBeGreaterThan(zIndex(banner));
  });
});
