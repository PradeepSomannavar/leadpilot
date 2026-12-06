import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { sessao: session, canais: channels, entregar: deliver } = vi.hoisted(() => ({
  sessao: { orgId: "org-a" as string | null, userId: "pessoa-a" },
  canais: {} as Record<string, (payload: unknown) => void>,
  entregar: vi.fn(),
}));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useActiveOrg: () => (session.orgId ? { orgId: session.orgId } : null),
  useUser: () => ({ id: session.userId, email: "sintetico@example.test", full_name: "Pessoa sintética" }),
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: { name: string; onChange: (p: unknown) => void }) => {
    channels[opts.name] = opts.onChange;
    return { status: "subscribed" };
  },
}));
vi.mock("./eventos-do-negocio", () => ({ buscaEventosDoNegocio: vi.fn() }));
vi.mock("@/lib/notifications/deliver", () => ({ deliverNotice: deliver }));

import {
  conversationsWithMentions,
  clearMentionsFromList,
} from "@/lib/notifications/mencao-na-lista";

import { useCrmAlerts } from "./useCrmAlerts";

function note(input: { body: string; de?: string; conversa?: string }) {
  return {
    new: {
      id: "nota-1",
      organization_id: session.orgId,
      conversation_id: input.conversa ?? "conv-1",
      body: input.body,
      created_by_user_id: input.de ?? "pessoa-b",
      created_at: "2026-11-07T12:00:00.000Z",
    },
  };
}

function emitNote(input: Parameters<typeof note>[0]) {
  act(() => {
    channels[`alerts-notes-${session.orgId}`]!(note(input));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  clearMentionsFromList();
  session.orgId = "org-a";
  session.userId = "pessoa-a";
  for (const name of Object.keys(channels)) delete channels[name];
});

describe("useCrmAlerts — a mentioning note marks the conversation", () => {
  it("a structural mention (autocomplete ID) marks the note's conversation", () => {
    renderHook(() => useCrmAlerts());
    emitNote({ body: "Fala com @[Pessoa sintética](mencao:pessoa-a) sobre o orçamento" });
    expect(conversationsWithMentions().has("conv-1")).toBe(true);
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({ category: "mention" }));
  });

  it("a note mentioning someone else does not mark my list", () => {
    renderHook(() => useCrmAlerts());
    emitNote({ body: "Fala com @[Outra pessoa](mencao:pessoa-b) sobre o orçamento" });
    expect(conversationsWithMentions().has("conv-1")).toBe(false);
  });

  it("my own note does not mark me", () => {
    renderHook(() => useCrmAlerts());
    emitNote({
      body: "Fala com @[Pessoa sintética](mencao:pessoa-a)",
      de: "pessoa-a",
    });
    expect(conversationsWithMentions().has("conv-1")).toBe(false);
  });

  it("the mark does not survive an organization change", () => {
    const hook = renderHook(() => useCrmAlerts());
    emitNote({ body: "@[Pessoa sintética](mencao:pessoa-a)" });
    expect(conversationsWithMentions().has("conv-1")).toBe(true);
    act(() => {
      session.orgId = "org-b";
      hook.rerender();
    });
    expect(conversationsWithMentions().has("conv-1")).toBe(false);
  });
});
