import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { InboxFilters, type InboxFiltersValue } from "@/components/inbox/InboxFilters";
import { useConversationCounts } from "@/hooks/inbox/useConversationCounts";
import { useMarkAsRead } from "@/hooks/inbox/useMarkAsRead";
import { useResumeAiAttendance } from "@/hooks/inbox/useResumeAiAttendance";
import type { ActiveOrg } from "@/lib/auth/types";
import type * as CanaisModule from "@/hooks/channels/useChannelSessions";

const orgRef: { current: ActiveOrg | null } = { current: null };

const server = {
  naoLidas: 3,
  naVisao: 8,
  consultas: [] as string[],
};

const URL_OF_COUNT = "/api/v1/conversations/counts";

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ user: { id: "u-1", support: null }, activeOrg: orgRef.current }),
}));


vi.mock("@/hooks/channels/useChannelSessions", async (original) => {
  const real = await original<typeof CanaisModule>();
  return { ...real, useChannelSessions: () => ({ data: [] }) };
});
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (url: string) => {
      if (url.startsWith("/api/v1/contact-tags")) return Promise.resolve({ data: [] });
      server.consultas.push(url);
      const n = url.includes("unread=true") ? server.naoLidas : server.naVisao;
      return Promise.resolve({
        data: { fila: n, automatico: 0, unassigned: n, mine: n, all: n, closed: 0 },
      });
    },
    post: (url: string) => {
      server.consultas.push(url);
      if (url.endsWith("/mark-read")) server.naoLidas -= 1;
      return Promise.resolve({ data: {} });
    },
  },
}));


function Screen({
  conversa: conversation,
  naoLidas: notRead,
  barra: bar,
}: {
  conversa: string | null;
  naoLidas: number;
  barra: InboxFiltersValue;
}) {
  useMarkAsRead(conversation, notRead);
  return <InboxFilters value={bar} onChange={() => {}} />;
}

const BAR_ONLY_NOT_READ: InboxFiltersValue = { tab: "all", search: "", onlyUnread: true };
const BAR_WITHOUT_FILTER: InboxFiltersValue = { tab: "all", search: "", onlyUnread: false };

function build(bar: InboxFiltersValue) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <Screen conversa="conversa-1" naoLidas={1} barra={bar} />
    </QueryClientProvider>,
  );
}


function counterOfTabAll(): string | null {
  const tab = screen.getByRole("tab", { name: /All/ });
  return tab.querySelector("span")?.textContent ?? null;
}

function questionsOf(url: string): string[] {
  return server.consultas.filter((u) => u === url);
}

beforeEach(() => {
  orgRef.current = { orgId: "org-1", name: "Org", role: "manager", visibility_mode: "all" };
  server.naoLidas = 3;
  server.naVisao = 8;
  server.consultas = [];
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("#998 — unread counter tracks read", () => {
  it("drops the top number when reading the conversation exits", { timeout: 20_000 }, async () => {
    build(BAR_ONLY_NOT_READ);


    await waitFor(() => expect(counterOfTabAll()).toBe("3"));

    await waitFor(() => expect(counterOfTabAll()).toBe("2"), { timeout: 8_000 });
  });

  it("Don't change the number as the reading doesn't actually change", { timeout: 20_000 }, async () => {
    build(BAR_WITHOUT_FILTER);

    await waitFor(() => expect(counterOfTabAll()).toBe("8"));


    await waitFor(() => expect(questionsOf(URL_OF_COUNT).length).toBeGreaterThan(0));
    await waitFor(
      () => expect(server.consultas.some((u) => u.endsWith("/mark-read"))).toBe(true),
      { timeout: 8_000 },
    );
    expect(counterOfTabAll()).toBe("8");
  });

  it("asks ALL family counts, not just the suffix that was on the screen", { timeout: 20_000 }, async () => {
    build(BAR_WITHOUT_FILTER);

    await waitFor(() => expect(counterOfTabAll()).toBe("8"));
    expect(questionsOf(URL_OF_COUNT)).toHaveLength(1);

    await waitFor(() => expect(questionsOf(URL_OF_COUNT)).toHaveLength(2), { timeout: 8_000 });
    expect(counterOfTabAll()).toBe("8");
  });
});

describe("#998 (sibling of pair) — resume AI also moves bucket number", () => {
  it(
    "asks the family count when the conversation returns to automatic",
    { timeout: 20_000 },
    async () => {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const wrapper = ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={qc}>{children}</QueryClientProvider>
      );

      const count = renderHook(() => useConversationCounts("org-1", { unread: true }), {
        wrapper,
      });
      await waitFor(() => expect(count.result.current.data).toBeTruthy());

      const question = `${URL_OF_COUNT}?unread=true`;
      expect(questionsOf(question)).toHaveLength(1);

      const resume = renderHook(() => useResumeAiAttendance(), { wrapper });
      await resume.result.current.mutateAsync({ conversation_id: "conversa-1" });

      await waitFor(() => expect(questionsOf(question).length).toBeGreaterThan(1), {
        timeout: 8_000,
      });
    },
  );
});
