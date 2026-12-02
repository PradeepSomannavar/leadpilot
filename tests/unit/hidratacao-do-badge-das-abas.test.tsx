import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";


let counts: { fila: number } | null = null;

vi.mock("@/hooks/inbox/useConversationCounts", () => ({
  useConversationCounts: () => ({ data: counts }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (key: string) => key }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    activeOrg: { orgId: "org-1", role: "manager", visibility_mode: "all" },
  }),
}));
vi.mock("@/hooks/channels/useChannelSessions", () => ({
  useChannelSessions: () => ({ data: [] }),
  channelLabel: () => "WhatsApp",
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/components/inbox/SeletorDeAtendente", () => ({
  SeletorDeAtendente: () => null,
}));

import { InboxFilters } from "@/components/inbox/InboxFilters";

type PropsDoInbox = Parameters<typeof InboxFilters>[0];
const FILTER = {
  tab: "unassigned",
  search: "",
  assigned_to: null,
  onlyUnread: false,
  tags: [],
  tagMode: "any",
  channel_session_id: null,
} as unknown as PropsDoInbox["value"];

beforeEach(() => {
  counts = null;
});
afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("Inbox › the badge on the tabs hydrates without differing from the count (#3736)", () => {
  it("control: the server HTML comes out WITHOUT the badge (there is no count on the server)", () => {
    counts = { fila: 41 };
    const html = renderToString(<InboxFilters value={FILTER} onChange={() => {}} />);
    expect(html).toContain("Queue");
    expect(html, "o servidor passou a imprimir a contagem: a divergência volta").not.toContain(
      "tabular-nums",
    );
  });

  it("the count arrives DURING hydration: no recoverable error, and the badge appears afterwards", async () => {
    const html = renderToString(<InboxFilters value={FILTER} onChange={() => {}} />);

    counts = { fila: 41 };

    const errors: unknown[] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);

    await act(async () => {
      hydrateRoot(container, <InboxFilters value={FILTER} onChange={() => {}} />, {
        onRecoverableError: (error) => errors.push(error),
      });
    });

    expect(errors, "o React teve de recuperar a árvore: o badge divergiu do HTML").toEqual([]);
    expect(
      consoleError.mock.calls.filter((c) => /hydrat/i.test(String(c[0]))),
    ).toEqual([]);


    expect(container.querySelectorAll(".tabular-nums").length).toBe(1);
    expect(container.textContent).toContain("41");
  });
});
