import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { readFileSync } from "node:fs";

import { ConversationHeader } from "@/components/inbox/ConversationHeader";
import { conversationChannelLabel } from "@/lib/channels/estado";
import { channelLabel } from "@/hooks/channels/useChannelSessions";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useReopenConversation: () => ({ mutate: vi.fn(), isPending: false }),
  useArchiveConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useReleaseConversation", () => ({
  useReleaseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useResumeAiAttendance", () => ({
  useResumeAiAttendance: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/voice/DialButton", () => ({ DialButton: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  usePermission: () => true,
  useAuth: () => ({ user: { id: "u-1" }, activeOrg: { orgId: "org-1", role: "manager" } }),
}));

type Channel = { display_name: string | null; phone_number: string | null } | null;

const conversation = (channel: Channel) =>
  ({
    id: "cv-1",
    organization_id: "org-1",
    contact_id: "ct-1",
    status: "open",
    assigned_to_user_id: null,
    assignee_kind: "ai",
    snooze_until: null,
    tags: [],
    contacts: { id: "ct-1", display_name: "João da Silva", name: null, phone_number: "5517999" },
    channel_sessions: channel ? { ...channel, provider: "waha" } : null,
  }) as unknown as ConversationWithContact;

function pintar(channel: Channel) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ConversationHeader conversation={conversation(channel)} />
    </QueryClientProvider>,
  );
}

describe("in the HEADER of the open conversation", () => {
  it("the badge says the SAME label as the channel screen — name on the front, raw number on the outside", () => {
    pintar({ display_name: "Peças", phone_number: "+19392301037" });

    const badge = screen.getByTestId("canal-da-conversa");
    expect(badge).toHaveTextContent("Peças");


    expect(screen.getByTitle("Came in through Peças")).toBeInTheDocument();

    expect(badge.textContent).not.toContain("+193****1037");
    expect(badge).not.toHaveTextContent("5517999");

    expect(badge.className).toContain("max-w-");
    expect(badge.className).toContain("truncate");
    expect(screen.getByRole("img", { name: "WhatsApp" })).toBeInTheDocument();
  });

  it("without a channel, the header stays EXACTLY as it was", () => {


    pintar(null);

    expect(screen.queryByTestId("canal-da-conversa")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "João da Silva" })).toBeInTheDocument();

    expect(document.querySelector('[title^="Came in through"]')).toBeNull();
  });

  it("BOTH screens calculate the label using the SAME function — a single chain of rules", () => {
    for (const file of [
      "components/inbox/ConversationListItem.tsx",
      "components/inbox/ConversationHeader.tsx",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} não chama conversationChannelLabel`).toMatch(
        /conversationChannelLabel\(/,
      );
    }
  });
});

describe("the label is that of the /channels page", () => {
  it.each([
    ["nome e número", { display_name: "Peças", phone_number: "+19392301037", waha_session_name: null }],
    ["só o nome", { display_name: "Centro Automotivo", phone_number: null, waha_session_name: null }],
    ["só o número", { display_name: null, phone_number: "+19392301037", waha_session_name: null }],
  ])("%s → same as the channel card", (caseValue, channel) => {
    expect(conversationChannelLabel(channel)).toBe(channelLabel(channel));
  });

  it("two numbers from the SAME provider are still distinguishable by name/number", () => {
    const pieces = { display_name: "Peças", phone_number: "+55179991111" };
    const sales = { display_name: "Sales", phone_number: "+55179992222" };
    const withoutApelido = { display_name: null, phone_number: "+55179993333" };

    expect(conversationChannelLabel(pieces)).toBe("Peças");
    expect(conversationChannelLabel(pieces)).not.toBe(conversationChannelLabel(sales));
    expect(conversationChannelLabel(withoutApelido)).toBe("+55179993333");
    expect(conversationChannelLabel(withoutApelido)).not.toBe(
      conversationChannelLabel({ display_name: null, phone_number: "+55179992222" }),
    );
  });

  it("channel without a name And without a number it doesn't become a badge — nor does the phrase repeated throughout the line", () => {
    expect(conversationChannelLabel({ display_name: null, phone_number: null })).toBeNull();
    expect(conversationChannelLabel(null)).toBeNull();
  });

  it("NEVER delivers the transport id (org_…) which /channels only shows on the last step", () => {
    const channel = { display_name: null, phone_number: null, waha_session_name: "org_2dd5e6ea" };
    expect(channelLabel(channel)).toBe("org_2dd5e6ea");
    expect(conversationChannelLabel(channel)).toBeNull();
  });
});
