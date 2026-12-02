import { render, screen } from "@testing-library/react";
import { format, subDays } from "date-fns";
import { describe, expect, it } from "vitest";

import { ConversationListItem } from "@/components/inbox/ConversationListItem";
import type { ConversationWithContact } from "@/hooks/inbox/useConversationsRealtime";

const now = new Date();

const wait = subDays(now, 9).toISOString();

const lastCustomer = subDays(now, 1).toISOString();

const activity = subDays(now, 12).toISOString();

const creation = subDays(now, 300).toISOString();

const hourOfWait = format(new Date(wait), "dd/MM");
const hourOfLastCustomer = format(new Date(lastCustomer), "dd/MM");
const hourOfActivity = format(new Date(activity), "dd/MM");
const hourOfCreation = format(new Date(creation), "dd/MM");

const base = {
  id: "c1",
  organization_id: "org",
  contact_id: "ct1",
  channel_session_id: "s1",
  channel: "whatsapp",
  status: "open",
  last_message_at: activity,
  last_inbound_at: lastCustomer,
  awaiting_since: wait,
  last_message_preview: "olá",
  unread_count_for_assignee: 0,
  created_at: creation,
  contacts: { id: "ct1", display_name: "Client", name: null, phone_number: "+595999", tags: [], is_blocked: false, is_anonymized: false },
} as unknown as ConversationWithContact;


const pintar = (conv: ConversationWithContact, queuePosition?: number) =>
  render(
    <ConversationListItem
      conversation={conv}
      isSelected={false}
      onSelect={() => {}}
      queuePosition={queuePosition}
      mostrarCanal={false}
    />,
  );

const cantoOfQueue = () => screen.getByTitle("How long the client has been waiting for a reply");

describe("in Queue, the line clock is the order clock", () => {
  it("⭐ the time to sing is to WAIT — the oldest unanswered message", () => {
    pintar(base, 3);
    expect(cantoOfQueue()).toHaveTextContent(hourOfWait);
  });

  it("⭐ is not the LAST message from the client, nor the activity, nor the creation", () => {


    pintar(base, 3);
    expect(screen.queryByText(hourOfLastCustomer)).not.toBeInTheDocument();
    expect(screen.queryByText(hourOfActivity)).not.toBeInTheDocument();
    expect(screen.queryByText(hourOfCreation)).not.toBeInTheDocument();
  });

  it("⭐ no message from the client, falls into the SAME fallback as the waiting pill", () => {
    pintar(
      { ...base, awaiting_since: null, last_inbound_at: null } as unknown as ConversationWithContact,
      1,
    );
    expect(cantoOfQueue()).toHaveTextContent(hourOfCreation);
  });

  it("the label tells you what the number is — the same corner means something else in the Queue", () => {
    pintar(base, 3);
    expect(cantoOfQueue()).toBeInTheDocument();
  });
});

describe("Outside the Queue, nothing changes", () => {
  it("CONTROL: without position in the queue, the time remains that of the recent activity", () => {
    pintar(base);
    expect(screen.getByText(hourOfActivity)).toBeInTheDocument();
    expect(screen.queryByText(hourOfWait)).not.toBeInTheDocument();
  });

  it("the label only appears where the reading changes", () => {
    pintar(base);
    expect(screen.queryByTitle("Client's last message")).not.toBeInTheDocument();
  });
});
