import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";


const getSpy = vi.fn(async (urlLocal: string) => ({ data: [], meta: { has_more: false, cursor: null } }));
vi.mock("@/lib/api/client", () => ({ apiClient: { get: (url: string) => getSpy(url) } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({
  prepareRealtimeAuthentication: vi.fn().mockResolvedValue(undefined),
  createClient: () => ({
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  }),
}));

import { useConversationsRealtime } from "@/hooks/inbox/useConversationsRealtime";

function wrapper({ children }: { children: React.ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}


async function urlRequested(filters: Parameters<typeof useConversationsRealtime>[0]) {
  renderHook(() => useConversationsRealtime(filters, "org-1"), { wrapper });
  await waitFor(() => expect(getSpy).toHaveBeenCalled());
  return getSpy.mock.calls.at(-1)?.[0] ?? "";
}

describe("middle link 1 — hook serializes", () => {
  beforeEach(() => getSpy.mockClear());

  it("sends exclude_finished=true when the tab asks", async () => {
    expect(await urlRequested({ assigned_to: "me", exclude_finished: true })).toContain(
      "exclude_finished=true",
    );
  });

  it("DON'T send anything when the tab doesn't ask for it", async () => {
    expect(await urlRequested({ assigned_to: "me" })).not.toContain("exclude_finished");
  });
});



const handlerSpy = vi.fn(
  async (sbLocal: unknown, ctxLocal: unknown, qLocal: Record<string, unknown>) => ({
    conversations: [],
    cursor: null,
    has_more: false,
  }),
);
vi.mock("@/app/api/v1/conversations/_handler", () => ({
  listConversationsHandler: (sb: unknown, ctx: unknown, q: Record<string, unknown>) =>
    handlerSpy(sb, ctx, q),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "user-1" } }, error: null }) },
  }),
}));
vi.mock("@/lib/auth/server", () => ({
  isMfaOutstanding: vi.fn(async () => false),
  loadAuthUser: async () => ({ id: "user-1" }),
  activeOrganizationWithoutGate: async () => ({ orgId: "org-1", org_status: "active" }),
}));

const { GET } = await import("@/app/api/v1/conversations/route");


async function queryReceived(qs: string) {
  handlerSpy.mockClear();
  await GET(new Request(`http://localhost/api/v1/conversations?${qs}`) as never);
  return handlerSpy.mock.calls.at(-1)?.[2] ?? {};
}

describe("middle link 2 — route reads from URL", () => {
  it("exclude_finished=true reaches the handler", async () => {
    expect((await queryReceived("assigned_to=me&exclude_finished=true")).exclude_finished).toBe(true);
  });

  it("without the parameter, the handler does not receive the filter", async () => {
    expect((await queryReceived("assigned_to=me")).exclude_finished).toBeUndefined();
  });

  it("only the string 'true' turns on — 'false' cannot turn on because it is non-empty", async () => {
    expect((await queryReceived("exclude_finished=false")).exclude_finished).toBeUndefined();
    expect((await queryReceived("exclude_finished=0")).exclude_finished).toBeUndefined();
  });
});
