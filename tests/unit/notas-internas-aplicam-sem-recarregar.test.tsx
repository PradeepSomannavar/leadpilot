import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Note } from "@/lib/types/messaging";

const get = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api/client", () => ({ apiClient: { get } }));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ usePermission: () => true }));


const channels = vi.hoisted(
  () =>
    [] as {
      name: string;
      enabled?: boolean;
      postgresChanges?: { event: string; schema?: string; table: string; filter?: string };
      onChange: (payload: unknown) => void;
    }[],
);
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: (typeof channels)[number]) => {
    channels.push(opts);
    return { status: "subscribed", ultimaEntrega: { current: null } };
  },
}));

const { useConversationNotes } = await import("@/hooks/inbox/useConversationNotes");

const CONVERSATION = "33333333-3333-4333-8333-333333333333";

function note(id: string, body: string): Note {
  return {
    id,
    conversation_id: CONVERSATION,
    body,
    created_by_user_id: "44444444-4444-4444-8444-444444444444",
    created_by_name: "Ana",
    created_at: "2026-11-07T12:00:00.000Z",
    media_storage_path: null,
    media_mime: null,
    media_size_bytes: null,
    media_expired_at: null,
    media_retention_days: null,
  } as Note;
}

let qc: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  channels.length = 0;
  get.mockReset();
  qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("useConversationNotes — channel event applies the note", () => {
  it("subscribe to conversation_notes filtering by open conversation", async () => {
    get.mockResolvedValue({ data: [note("n1", "primeira")] });
    const { result } = renderHook(() => useConversationNotes(CONVERSATION), { wrapper });
    await waitFor(() => expect(result.current).toHaveLength(1));

    expect(channels.at(-1)?.postgresChanges).toEqual({
      event: "*",
      schema: "public",
      table: "conversation_notes",
      filter: `conversation_id=eq.${CONVERSATION}`,
    });
    expect(channels.at(-1)?.enabled).toBe(true);
  });

  it("the note that arrives through the channel appears without reloading the page", async () => {
    get.mockResolvedValue({ data: [note("n1", "primeira")] });
    const { result } = renderHook(() => useConversationNotes(CONVERSATION), { wrapper });
    await waitFor(() => expect(result.current).toHaveLength(1));


    get.mockResolvedValue({ data: [note("n1", "primeira"), note("n2", "anotação do colega")] });

    const channel = channels.at(-1)!;
    await act(async () => {
      channel.onChange({
        eventType: "INSERT",
        schema: "public",
        table: "conversation_notes",
        new: note("n2", "anotação do colega"),
        old: {},
      });
    });

    await waitFor(() => expect(result.current.map((n) => n.id)).toEqual(["n1", "n2"]));

    expect(result.current[1]!.body).toBe("anotação do colega");
  });

  it("the note deleted by someone else disappears from the screen", async () => {
    get.mockResolvedValue({ data: [note("n1", "primeira"), note("n2", "vai sumir")] });
    const { result } = renderHook(() => useConversationNotes(CONVERSATION), { wrapper });
    await waitFor(() => expect(result.current).toHaveLength(2));

    get.mockResolvedValue({ data: [note("n1", "primeira")] });

    const channel = channels.at(-1)!;
    await act(async () => {


      channel.onChange({
        eventType: "DELETE",
        schema: "public",
        table: "conversation_notes",
        new: {},
        old: { id: "n2", conversation_id: CONVERSATION },
      });
    });

    await waitFor(() => expect(result.current.map((n) => n.id)).toEqual(["n1"]));
  });

  it("without an open conversation, you don't sign anything (the off channel doesn't lie)", async () => {
    const { result } = renderHook(() => useConversationNotes(null), { wrapper });
    expect(result.current).toEqual([]);
    expect(channels.at(-1)?.enabled).toBeFalsy();
    expect(channels.at(-1)?.postgresChanges).toBeUndefined();
  });
});
