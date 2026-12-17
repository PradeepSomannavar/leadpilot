import { readFileSync } from "node:fs";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ConversationListItem } from "@/components/inbox/ConversationListItem";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const base = {
  id: "c1",
  organization_id: "org",
  contact_id: "ct1",
  channel_session_id: "s1",
  channel: "whatsapp",
  status: "open",
  last_message_at: new Date().toISOString(),
  last_message_preview: "olá",
  unread_count_for_assignee: 0,
  created_at: new Date().toISOString(),
  contacts: { id: "ct1", display_name: "Client", name: null, phone_number: "+595999", tags: [], is_blocked: false, is_anonymized: false },
} as unknown as ConversationWithContact;

const withChannel = (channel: { phone_number: string | null; display_name: string | null } | null) =>
  ({ ...base, channel_sessions: channel }) as ConversationWithContact;

const pintar = (conv: ConversationWithContact, showChannel: boolean) =>
  render(
    <ConversationListItem
      conversation={conv}
      isSelected={false}
      onSelect={() => {}}
      mostrarCanal={showChannel}
    />,
  );

describe("shows WHERE the conversation came in — the company channel, never the customer", () => {
  it("paints the channel NAME — the raw number only comes in when there is no name", () => {
    pintar(withChannel({ phone_number: "+19392301037", display_name: "MP wp" }), true);
    expect(screen.getByText("MP wp")).toBeInTheDocument();
    expect(screen.queryByText("+19392301037")).not.toBeInTheDocument();
  });

  it("without a friendly name, the number is what remains — and it appears", () => {
    pintar(withChannel({ phone_number: "+19392301037", display_name: null }), true);
    expect(screen.getByText("+19392301037")).toBeInTheDocument();
  });

  it("falls on the channel NAME when there is no number yet", () => {


    pintar(withChannel({ phone_number: null, display_name: "Canal novo" }), true);
    expect(screen.getByText("Canal novo")).toBeInTheDocument();
  });

  it("two numbers from the SAME provider are still distinguishable — name/number", () => {
    const sameProvider = (channel: { phone_number: string | null; display_name: string | null }) =>
      ({ ...withChannel(channel), channel: "whatsapp", provider: "waha" }) as ConversationWithContact;

    pintar(sameProvider({ phone_number: "+55179991111", display_name: "Peças" }), true);
    pintar(sameProvider({ phone_number: "+55179992222", display_name: null }), true);

    expect(screen.getByText("Peças")).toBeInTheDocument();
    expect(screen.getByText("+55179992222")).toBeInTheDocument();
    expect(screen.queryByText("+55179991111")).not.toBeInTheDocument();
  });

  it("long channel name shrinks — `min-w-0` + `max-w` + `truncate` in range", () => {


    pintar(withChannel({ phone_number: null, display_name: "Centro Automotivo Norte" }), true);
    const badge = screen.getByTitle("Came in through Centro Automotivo Norte");
    expect(badge.className).toContain("max-w-");
    expect(badge.className).toContain("truncate");
    expect(badge.querySelector("span.truncate")).not.toBeNull();
  });

  it("explains the label in the title — the loose number doesn't say what it is", () => {
    pintar(withChannel({ phone_number: "+19392301037", display_name: null }), true);
    expect(screen.getByTitle("Came in through +19392301037")).toBeInTheDocument();
  });

  it("Do not confuse with the CUSTOMER number", () => {


    pintar(withChannel({ phone_number: "+19392301037", display_name: null }), true);
    expect(screen.getByTitle("Came in through +19392301037")).toBeInTheDocument();
    expect(screen.queryByTitle("Came in through +595999")).not.toBeInTheDocument();
  });
});

describe("DOESN'T show it when it doesn't help", () => {
  it("with just one channel — it would be the same word on every line", () => {
    pintar(withChannel({ phone_number: "+19392301037", display_name: "MP wp" }), false);
    expect(screen.queryByText("+19392301037")).not.toBeInTheDocument();
  });

  it("without channel in the payload does not break the line", () => {

    expect(() => pintar(withChannel(null), true)).not.toThrow();
    expect(screen.getByText("Client")).toBeInTheDocument();
  });

  it("channel without number And without name does not become empty badge", () => {
    pintar(withChannel({ phone_number: null, display_name: null }), true);
    expect(screen.getByText("Client")).toBeInTheDocument();
    expect(screen.queryByTitle(/Came in through/)).not.toBeInTheDocument();
  });
});

describe("the link that disappears without noise", () => {
  it.each([
    ["waha", null, "WhatsApp"],
    ["meta_cloud", null, "WhatsApp"],
    ["zernio", null, "WhatsApp"],
    ["zernio_social", "instagram", "Instagram"],
    ["zernio_social", "facebook", "Messenger"],
    ["zernio_social", null, "Channel"],
  ])("identifies %s/%s even with a connection", (provider, social_platform, label) => {
    pintar({ ...base, channel_sessions: { provider, social_platform, phone_number: null, display_name: "Comercial" } }, false);
    expect(screen.getByRole("img", { name: label })).toBeInTheDocument();
    expect(screen.getByText("Client")).toBeInTheDocument();
  });

  it("SELECT from the list brings up the session — without this the badge never has anything to show", () => {
    const source = readFileSync("app/api/v1/conversations/_handler.ts", "utf8");
    expect(source, "falta o embed da sessão no SELECT_COLS").toMatch(
      /channel_sessions:channel_session_id\s*\([^)]*phone_number/,
    );
  });

  it("the list decides by the NUMBER of channels, not a literal", () => {
    const source = readFileSync("components/inbox/ConversationList.tsx", "utf8");
    expect(source).toContain("useChannelSessions");
    expect(source).toMatch(/length > 1/);
  });
});
