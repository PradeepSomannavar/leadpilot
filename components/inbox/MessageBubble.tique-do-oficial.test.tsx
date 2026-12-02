import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";

import { MessageBubble } from "./MessageBubble";
import type { Message } from "@/lib/types/messaging";

const DELIVERED = "2026-09-21T12:00:05.000Z";
const READ = "2026-09-21T12:01:00.000Z";

function msg(over: Partial<Message> = {}): Message {
  return {
    id: "m1",
    organization_id: "org1",
    conversation_id: "c1",
    channel_session_id: "s1",
    contact_id: "ct1",
    external_id: "wamid.HBg",
    type: "text",
    direction: "outbound",
    status: "sent",
    ack: null,
    error_code: null,
    error_message: null,
    body: "corpo da mensagem",
    media_url: null,
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: null,
    sent_via: "user",
    sent_by_user_id: null,
    sent_at: "2026-09-21T11:59:00.000Z",
    delivered_at: null,
    read_at: null,
    metadata: {},
    edited_at: null,
    revoked_at: null,
    reply_to_message_id: null,
    created_at: "2026-09-21T11:59:00.000Z",
    ...over,
  };
}

describe("MessageBubble — official-channel read receipt (#4316)", () => {
  it("(d) Reads the read timestamp: shows read with status collapsed to sent", () => {
    render(<MessageBubble message={msg({ delivered_at: DELIVERED, read_at: READ })} />);
    expect(screen.queryByLabelText("Read")).toBeTruthy();
  });

  it("(d) With only delivery time, shows delivered", () => {
    render(<MessageBubble message={msg({ delivered_at: DELIVERED, read_at: null })} />);
    expect(screen.getByLabelText("Delivered")).toBeInTheDocument();
  });

  it("(d) Without timestamps, shows sent", () => {
    render(<MessageBubble message={msg({ delivered_at: null, read_at: null })} />);
    expect(screen.getByLabelText("Sent")).toBeInTheDocument();
  });

  it("(e) failed stays failed with or without stored dates", () => {
    render(
      <MessageBubble
        message={msg({ status: "failed", delivered_at: DELIVERED, read_at: READ })}
      />,
    );
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByLabelText("Read")).not.toBeInTheDocument();
  });

  it("(f) Stopped without connection is not overridden by timestamps", () => {
    render(
      <MessageBubble
        message={msg({
          status: "queued",
          delivered_at: DELIVERED,
          read_at: READ,
          metadata: { queued_reason: "canal_pausado" },
        })}
      />,
    );
    expect(screen.getByText("Not sent — no connection")).toBeInTheDocument();
    expect(screen.queryByLabelText("Read")).not.toBeInTheDocument();
  });
});
