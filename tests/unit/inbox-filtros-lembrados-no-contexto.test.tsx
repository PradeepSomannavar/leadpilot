import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({
  org: "org-a" as string | null,
  pedidos: [] as { org: string | null; numero: string | null }[],
}));

const get = vi.fn(async (bruta?: string): Promise<unknown> => {
  const url = bruta ?? "";
  if (url.startsWith("/api/v1/conversations?")) {
    context.pedidos.push({ org: context.org, numero: new URLSearchParams(url.split("?")[1]).get("channel_session_id") });
    return { data: [], meta: { has_more: false } };
  }
  if (url === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
  if (url === "/api/v1/conversations/counts") return { data: {} };
  return { data: [] };
});

vi.mock("@/lib/api/client", () => ({ apiClient: { get: (url: string) => get(url) } }));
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
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-1", role: "admin" },
    activeOrg: context.org ? { orgId: context.org } : null,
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

vi.mock("@/components/inbox/InboxFilters", () => ({
  InboxFilters: ({ value, onChange }: {
    value: { tab: string; channel_session_id?: string; onlyUnread?: boolean };
    onChange: (v: unknown) => void;
  }) => <>
    <output data-testid="filtros">{JSON.stringify(value)}</output>
    <button onClick={() => onChange({ ...value, channel_session_id: `numero-${context.org}`, onlyUnread: true })}>Lembrar número</button>
    <button onClick={() => onChange({ ...value, channel_session_id: undefined, onlyUnread: false })}>Turn off</button>
  </>,
}));
vi.mock("@/components/inbox/ConversationList", () => ({ ConversationList: () => null }));
vi.mock("@/components/inbox/CRMSidePanel", () => ({ CRMSidePanel: () => null }));
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/ConversationHeader", () => ({ ConversationHeader: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({
  InboxKeyboardShortcuts: () => null,
}));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";


import { CHAVE_DOS_FILTROS, lerFiltrosLembrados } from "@/lib/inbox/filtros-lembrados";

const A = { channel_session_id: "numero-org-a", onlyUnread: true };
const B = { channel_session_id: "numero-org-b" };

function build() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const screenLocal = () => <QueryClientProvider client={client}><InboxLayout /></QueryClientProvider>;
  const view = render(screenLocal());
  return { mudarOrg(org: string | null) { context.org = org; view.rerender(screenLocal()); } };
}

beforeEach(() => {
  vi.restoreAllMocks();
  context.org = "org-a";
  context.pedidos = [];
  localStorage.clear();
  localStorage.setItem(CHAVE_DOS_FILTROS, JSON.stringify({ "org-a": A, "org-b": B }));
});

describe("Inbox effects preserve context memory", () => {
  it("restore never writes the initial value over the remembered preference", async () => {
    const write = vi.spyOn(Storage.prototype, "setItem");
    build();
    await waitFor(() => expect(screen.getByTestId("filtros")).toHaveTextContent("numero-org-a"));
    const writes = write.mock.calls.filter(([key]) => key === CHAVE_DOS_FILTROS);
    expect(writes.length).toBeGreaterThan(0);
    for (const [, valueLocal] of writes) expect(JSON.parse(valueLocal)["org-a"]).toEqual(A);
  });

  it("switching A/B/A and passing through missing context does not save the previous number in the new organization", async () => {
    const view = build();
    await waitFor(() => expect(screen.getByTestId("filtros")).toHaveTextContent("numero-org-a"));
    const write = vi.spyOn(Storage.prototype, "setItem");
    view.mudarOrg("org-b");
    await waitFor(() => expect(screen.getByTestId("filtros")).toHaveTextContent("numero-org-b"));
    expect(context.pedidos.filter((p) => p.org === "org-b").some((p) => p.numero === "numero-org-a")).toBe(false);
    for (const [, valueLocal] of write.mock.calls.filter(([key]) => key === CHAVE_DOS_FILTROS)) {
      expect(JSON.parse(valueLocal)["org-b"]).toEqual(B);
    }
    view.mudarOrg(null);
    view.mudarOrg("org-a");
    await waitFor(() => expect(screen.getByTestId("filtros")).toHaveTextContent("numero-org-a"));
    expect(lerFiltrosLembrados(localStorage, "org-b")).toEqual(B);
    view.mudarOrg("org-b");
    view.mudarOrg("org-a");
    expect(screen.getByTestId("filtros")).toHaveTextContent("numero-org-a");
    expect(lerFiltrosLembrados(localStorage, "org-b")).toEqual(B);
  });

  it("disconnect persists without deleting the other organization's preference", async () => {
    build();
    await waitFor(() => expect(screen.getByTestId("filtros")).toHaveTextContent("numero-org-a"));
    fireEvent.click(screen.getByRole("button", { name: "Turn off" }));
    await waitFor(() => expect(lerFiltrosLembrados(localStorage, "org-a")).toEqual({}));
    expect(lerFiltrosLembrados(localStorage, "org-b")).toEqual(B);
  });

  it("blocked storage allows you to choose filters for the visit", () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "localStorage")!;
    Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("bloqueado"); } });
    try {
      build();
      fireEvent.click(screen.getByRole("button", { name: "Lembrar número" }));
      expect(screen.getByTestId("filtros")).toHaveTextContent("numero-org-a");
    } finally {
      Object.defineProperty(window, "localStorage", descriptor);
    }
  });
});
