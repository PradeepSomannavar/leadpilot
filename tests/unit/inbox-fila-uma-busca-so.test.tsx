import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { ORG, AUTOMATICO } = vi.hoisted(() => ({
  ORG: "00000000-0000-4000-8000-0000000000aa",
  AUTOMATICO: "/api/v1/ai/automatico-ativo",
}));

const chamadas = vi.hoisted(
  () =>
    [] as {
      url: string;
      resolver: (resposta: unknown) => void;
      recusar: (erro: unknown) => void;
    }[],
);
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (url: string) =>
      new Promise((resolver, recusar) => {
        chamadas.push({ url, resolver, recusar });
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

/** As buscas da LISTA — o que este teste conta. */
function listas() {
  return chamadas.filter((c) => c.url.startsWith("/api/v1/conversations?"));
}

function unicaLista() {
  const buscas = listas();
  expect(buscas).toHaveLength(1);
  const [primeira] = buscas;
  if (!primeira) throw new Error("nenhum GET da lista");
  return primeira;
}

function busca(url: string) {
  const chamada = chamadas.find((c) => c.url === url);
  if (!chamada) {
    throw new Error(`nenhum GET para ${url} — pedidos: ${chamadas.map((c) => c.url).join(", ")}`);
  }
  return chamada;
}

/** O `comando` que a URL pediu — `null` quando não há filtro de comando. */
function comando(url: string) {
  return new URLSearchParams(url.split("?")[1] ?? "").get("comando");
}

function esqueletos(): number {
  return document.querySelectorAll("[data-esqueleto]").length;
}

async function entregar(url: string, resposta: unknown) {
  await act(async () => {
    busca(url).resolver(resposta);
  });
}

/** Deixa o próximo ciclo do react-query rodar — é onde o 2º GET apareceria. */
async function assentar() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
}

function montar() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  chamadas.length = 0;
  window.history.replaceState(null, "", "/app/inbox");
});
afterEach(() => cleanup());

describe("a lista do inbox consulta UMA vez quando o filtro efetivo muda (#2365)", () => {
  it("⭐ org SEM automático: a Fila espera o fato da org e busca uma vez só", async () => {
    montar();

    // A pergunta org-wide sai primeiro — e é ELA que decide o filtro da Fila.
    await waitFor(() => expect(chamadas.some((c) => c.url === AUTOMATICO)).toBe(true));
    // ANTES do conserto, aqui já havia UM GET da lista (chave `aguardando`) — o
    // que a resposta do automático descartava. É este o dado jogado no lixo.
    expect(listas(), "a Fila consultou antes de saber se a org tem automático").toHaveLength(0);
    // E a espera não mente sobre o estado: esqueleto, nunca "caixa vazia".
    expect(esqueletos()).toBeGreaterThan(0);
    expect(screen.queryByText(/Sem conversas por aqui/)).not.toBeInTheDocument();

    await entregar(AUTOMATICO, { data: { ativo: false } });

    // UMA requisição, com o filtro DEFINITIVO da Fila de uma org sem automático.
    await waitFor(() => expect(listas()).toHaveLength(1));
    // `ninguem` entrou na #4012: o banco passou a dizer que a conversa sem dono
    // não tem robô por trás, e ela espera gente em qualquer organização.
    expect(comando(unicaLista().url)).toBe("aguardando,ninguem,automatico");

    // E nenhuma segunda chave depois: nada de GET em série.
    await assentar();
    expect(listas(), "segundo GET em série depois da resposta do automático").toHaveLength(1);
  });

  it("aba que NÃO depende do fato (Todas) segue consultando na hora — o gate é da Fila", async () => {
    window.history.replaceState(null, "", "/app/inbox?filter=all");
    montar();

    await waitFor(() => expect(listas()).toHaveLength(1));
    expect(comando(unicaLista().url)).toBeNull();

    // O fato org-wide foi pedido — o cabeçalho e a lista o leem para o rótulo —
    // mas não segura a lista de uma aba que não o usa.
    await assentar();
    expect(listas()).toHaveLength(1);
  });

  it("org COM automático: a Fila pede `aguardando` e `ninguem` — uma busca, filtro igual", async () => {
    montar();
    await waitFor(() => expect(chamadas.some((c) => c.url === AUTOMATICO)).toBe(true));

    await entregar(AUTOMATICO, { data: { ativo: true } });

    await waitFor(() => expect(listas()).toHaveLength(1));
    expect(comando(unicaLista().url)).toBe("aguardando,ninguem");

    await assentar();
    expect(listas()).toHaveLength(1);
  });
});
