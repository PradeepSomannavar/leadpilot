import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { MessageBubble } from "@/components/inbox/MessageBubble";
import { mergeThreadItems } from "@/components/inbox/ChatThread";
import { splitReactions } from "@/lib/inbox/reactions-in-thread";
import type { Message } from "@/lib/types/messaging";

function msg(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "org1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: null,
    type: "text",
    direction: "outbound",
    status: "sent",
    ack: null,
    error_code: null,
    error_message: null,
    body: "Segue a proposta",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "user",
    sent_by_user_id: null,
    sent_at: "2026-10-17T12:00:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: {},
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-10-17T12:00:00.000Z",
    ...over,
  };
}

function reaction(over: Partial<Message> & { emoji: string; author?: string }): Message {
  const { emoji, author = "5511999999999@c.us", ...rest } = over;
  return msg({
    id: "r1",
    type: "reaction",
    direction: "inbound",
    status: "delivered",
    body: null,
    sent_via: "external_device",
    reply_to_message_id: "m1",
    sent_at: "2026-10-17T12:01:00.000Z",
    metadata: { reaction: { emoji, target_external_id: "wamid.alvo", author } },
    ...rest,
  });
}

describe("separarReacoes", () => {
  it("the reaction leaves the thread and becomes a mark on the target", () => {
    const { falas: speeches, reacoesPorAlvo: reactionsByTarget } = splitReactions([msg(), reaction({ emoji: "👍" })]);
    expect(speeches.map((m) => m.id)).toEqual(["m1"]);
    expect(reactionsByTarget.get("m1")).toEqual([{ emoji: "👍", direction: "inbound" }]);

    expect(mergeThreadItems(speeches, []).map((i) => i.data.id)).toEqual(["m1"]);
  });

  it("one per author per target: changing 👍 to ❤️ shows only the ❤️, in any order of arrival", () => {
    const old = reaction({ id: "r1", emoji: "👍", sent_at: "2026-10-17T12:01:00.000Z" });
    const newValue = reaction({ id: "r2", emoji: "❤️", sent_at: "2026-10-17T12:02:00.000Z" });
    for (const list of [[msg(), old, newValue], [newValue, old, msg()]]) {
      expect(splitReactions(list).reacoesPorAlvo.get("m1")).toEqual([{ emoji: "❤️", direction: "inbound" }]);
    }
  });

  it("different authors add to the same target", () => {
    const { reacoesPorAlvo: reactionsByTarget } = splitReactions([
      msg(),
      reaction({ id: "r1", emoji: "👍", author: "a@c.us" }),
      reaction({ id: "r2", emoji: "😂", author: "b@c.us", direction: "outbound" }),
    ]);
    expect(reactionsByTarget.get("m1")).toEqual([
      { emoji: "👍", direction: "inbound" },
      { emoji: "😂", direction: "outbound" },
    ]);
  });

  it("removed (the line left the bank) = no mark", () => {
    expect(splitReactions([msg()]).reacoesPorAlvo.size).toBe(0);
  });

  it("no emoji or no target: don't draw anything, and never become a balloon", () => {
    const { falas: speeches, reacoesPorAlvo: reactionsByTarget } = splitReactions([
      msg(),
      reaction({ id: "r1", emoji: "" }),
      reaction({ id: "r2", emoji: "👍", reply_to_message_id: null }),
    ]);
    expect(speeches.map((m) => m.id)).toEqual(["m1"]);
    expect(reactionsByTarget.size).toBe(0);
  });
});

describe("MessageBubble with reaction", () => {
  it("shows the emoji next to the target bubble, with an accessible label", () => {
    render(<MessageBubble message={msg()} reacoes={[{ emoji: "👍", direction: "inbound" }]} />);
    const brand = screen.getByRole("img", { name: "Client reacted with 👍" });
    expect(brand.textContent).toBe("👍");

    expect(screen.getAllByTestId("message-bubble")).toHaveLength(1);
    expect(screen.getByTestId("message-bubble").contains(brand)).toBe(true);
  });

  it("no reaction, no mark", () => {
    render(<MessageBubble message={msg()} />);
    expect(screen.queryByTestId("message-reactions")).toBeNull();
  });
});
