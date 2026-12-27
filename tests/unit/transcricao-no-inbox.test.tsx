import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MediaRenderer } from "@/components/inbox/media/MediaRenderer";
import { MessageBubble } from "@/components/inbox/MessageBubble";
import type { Message } from "@/lib/types/messaging";

function msg(over: Partial<Message>): Message {
  return {
    id: "m1",
    conversation_id: "c1",
    contact_id: "ct1",
    channel_session_id: "s1",
    external_id: "x1",
    type: "text",
    direction: "inbound",
    status: "delivered",
    ack: null,
    body: null,
    media_url: "http://waha/file",
    media_mime: null,
    media_size_bytes: null,
    media_storage_path: "p1",
    sent_via: "external_device",
    sent_at: "2026-10-02T20:00:00.000Z",
    delivered_at: null,
    read_at: null,
    error_code: null,
    error_message: null,
    metadata: {},
    created_at: "2026-10-02T20:00:00.000Z",
    ...over,
  } as Message;
}



const ARRIVAL = Date.parse("2026-10-02T20:00:00.000Z");
const audio = (over: Partial<Message>, now = ARRIVAL + 30_000) =>
  render(<MediaRenderer message={msg({ type: "audio", ...over })} agora={now} />);

describe("Audio transcription in the Inbox bubble (#2133)", () => {
  it("derived ready shows the transcription, identified, below the player", () => {
    audio({ media_derived_status: "ready", media_derived_text: "  quero agendar amanhã  " });
    expect(screen.getByTestId("transcricao-de-audio")).toHaveTextContent("quero agendar amanhã");
    expect(screen.getByTestId("rotulo-transcricao")).toHaveTextContent("Transcript");
    const player = screen.getByRole("button", { name: /Play audio/i });
    const text = screen.getByTestId("transcricao-de-audio");

    expect(player.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("while processing, shows discrete loading and NOT transcript text", () => {
    audio({ media_derived_status: null, media_derived_text: null });
    expect(screen.getByTestId("transcricao-de-audio-pendente")).toHaveTextContent("Transcribing…");
    expect(screen.queryByTestId("transcricao-de-audio")).not.toBeInTheDocument();
  });

  it("composer audio (outbound, sent_via crm) does not promise transcription: ingestion never asks for it", () => {
    audio({ direction: "outbound", sent_via: "crm", media_derived_status: null, media_derived_text: null });
    expect(screen.queryByTestId("transcricao-de-audio-pendente")).not.toBeInTheDocument();
  });

  it("audio received 10 minutes ago still without status does not sustain the warning forever", () => {
    audio({ media_derived_status: null, media_derived_text: null }, ARRIVAL + 10 * 60_000);
    expect(screen.queryByTestId("transcricao-de-audio-pendente")).not.toBeInTheDocument();
  });

  it("control — final status failed shows neither transcription nor upload", () => {
    audio({ media_derived_status: "failed", media_derived_text: "[the customer sent media I couldn't interpret]" });
    expect(screen.queryByTestId("transcricao-de-audio")).not.toBeInTheDocument();
    expect(screen.queryByTestId("transcricao-de-audio-pendente")).not.toBeInTheDocument();
  });

  it("control — message without audio does not receive any transcription block", () => {
    render(<MessageBubble message={msg({ type: "text", body: "oi, tudo bem", media_url: null })} />);
    expect(screen.getByText("oi, tudo bem")).toBeInTheDocument();
    expect(document.querySelector('[data-testid^="transcricao"]')).toBeNull();
    expect(document.querySelector('[data-testid="rotulo-transcricao"]')).toBeNull();
  });
});
