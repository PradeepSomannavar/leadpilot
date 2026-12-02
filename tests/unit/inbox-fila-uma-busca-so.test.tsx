import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ORG, AUTOMATICO: AUTOMATIC } = vi.hoisted(() => ({
  ORG: "00000000-0000-4000-8000-0000000000aa",
  AUTOMATICO: "/api/v1/ai/automatico-ativo",
}));

const calls = vi.hoisted(
  () =>
    [] as {
      url: string;
      resolver: (answer: unknown) => void;
      recusar: (error: unknown) => void;
    }[],
);
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (url: string) =>
      new Promise((resolve, refuse) => {
        calls.push({ url, resolver: resolve, recusar: refuse });
      }),
  },
}));

vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
}));
vi.mock("@/components/inbox/ConversationListItem", () => ({
  ConversationListItem: ({ conversation }: { conversation: { id: string } }) => (
    <div data-testid="linha">{conversation.id}</div>
  ),
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: () => ({ status: "subscribed", ultimaEntrega: { current: null } }),
}));
vi.mock("@/hooks/realtime/useRefetchDeSeguranca", () => ({ useRefetchDeSeguranca: () => ({}) }));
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
  useAuth: () => ({ user: { id: "u-1", role: "admin" }, activeOrg: { orgId: ORG } }),
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: () => undefined }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/inbox/CRMSidePanel", () => ({ CRMSidePanel: () => null }));
vi.mock("@/components/inbox/InboxFilters", () => ({ InboxFilters: () => null }));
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


function lists() {
  return calls.filter((c) => c.url.startsWith("/api/v1/conversations?"));
}

function singleList() {
  const searches = lists();
  expect(searches).toHaveLength(1);
  const [first] = searches;
  if (!first) throw new Error("nenhum GET da lista");
  return first;
}

function search(url: string) {
  const call = calls.find((c) => c.url === url);
  if (!call) {
    throw new Error(`nenhum GET para ${url} — pedidos: ${calls.map((c) => c.url).join(", ")}`);
  }
  return call;
}


function command(url: string) {
  return new URLSearchParams(url.split("?")[1] ?? "").get("comando");
}

function esqueletos(): number {
  return document.querySelectorAll("[data-esqueleto]").length;
}

async function deliver(url: string, answer: unknown) {
  await act(async () => {
    search(url).resolver(answer);
  });
}


async function assentar() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
}

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls.length = 0;
  window.history.replaceState(null, "", "/app/inbox");
});
afterEach(() => cleanup());

describe("the inbox list consults ONCE when the effective filter changes (#2365)", () => {
  it("⭐ automatic SEM org: the Queue waits for the org fact and searches only once", async () => {
    build();


    await waitFor(() => expect(calls.some((c) => c.url === AUTOMATIC)).toBe(true));


    expect(lists(), "a Fila consultou antes de saber se a org tem automático").toHaveLength(0);

    expect(esqueletos()).toBeGreaterThan(0);
    expect(screen.queryByText(/Sem conversas por aqui/)).not.toBeInTheDocument();

    await deliver(AUTOMATIC, { data: { ativo: false } });


    await waitFor(() => expect(lists()).toHaveLength(1));


    expect(command(singleList().url)).toBe("aguardando,ninguem,automatico");


    await assentar();
    expect(lists(), "segundo GET em série depois da resposta do automático").toHaveLength(1);
  });

  it("tab that DOES NOT depend on the fact (All) continue consulting at the time — the gate belongs to Fila", async () => {
    window.history.replaceState(null, "", "/app/inbox?filter=all");
    build();

    await waitFor(() => expect(lists()).toHaveLength(1));
    expect(command(singleList().url)).toBeNull();



    await assentar();
    expect(lists()).toHaveLength(1);
  });

  it("org Automatic COM: Queue requests `aguardando` and `ninguem` — one search, equal filter", async () => {
    build();
    await waitFor(() => expect(calls.some((c) => c.url === AUTOMATIC)).toBe(true));

    await deliver(AUTOMATIC, { data: { ativo: true } });

    await waitFor(() => expect(lists()).toHaveLength(1));
    expect(command(singleList().url)).toBe("aguardando,ninguem");

    await assentar();
    expect(lists()).toHaveLength(1);
  });
});
