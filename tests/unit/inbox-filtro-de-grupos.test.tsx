import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "00000000-0000-4000-8000-0000000000aa";

const get = vi.fn(async (url?: string) => {
  const u = url ?? "";
  if (u === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
  if (u.startsWith("/api/v1/conversations/counts")) return { data: {} };
  if (u.startsWith("/api/v1/conversations?")) return { data: [], meta: { has_more: false, cursor: null } };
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

import { InboxLayout } from "@/components/inbox/InboxLayout";

function build() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout />
    </QueryClientProvider>,
  );
}

async function clickInGroups() {
  const button = await screen.findByRole("button", { name: "Groups" });
  fireEvent.click(button);
}

function urlsRequests(): string[] {
  return get.mock.calls.map((c) => String(c[0]));
}

describe("inbox: the Groups filter (#2103)", () => {
  beforeEach(() => {
    get.mockClear();
    window.history.replaceState(null, "", "/app/inbox");
  });

  it("clicking on Groups sends is_group=true to the list", async () => {
    build();
    await clickInGroups();
    await waitFor(() => expect(urlsRequests().some((u) => u.includes("is_group=true"))).toBe(true));
  });

  it("empty list with the Groups filter points to Connections › Groups", async () => {
    build();
    await clickInGroups();


    await screen.findByText(/No conversations with these filters/);
    await screen.findByText(/Connections › Groups/);
  });
});
