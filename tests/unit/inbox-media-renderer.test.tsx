import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { MediaRenderer } from "@/components/inbox/media/MediaRenderer";
import { MessageBubble } from "@/components/inbox/MessageBubble";
import { MARCADOR_NAO_LIDA } from "@/lib/messaging/media/derivable";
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
    media_storage_path: null,
    sent_via: "external_device",
    sent_at: "2026-07-21T20:00:00.000Z",
    delivered_at: null,
    read_at: null,
    error_code: null,
    error_message: null,
    metadata: {},
    created_at: "2026-07-21T20:00:00.000Z",
    ...over,
  } as Message;
}



const ONE_DAY_AFTER = Date.parse("2026-07-21T20:00:00.000Z") + 24 * 60 * 60_000;

describe("MediaRenderer", () => {
  it("image → ImageMedia", () => {
    render(<MediaRenderer agora={ONE_DAY_AFTER} message={msg({ type: "image" })} />);
    expect(screen.getByAltText("Image received")).toBeInTheDocument();
  });
  it("sticker → StickerMedia", () => {
    render(<MediaRenderer agora={ONE_DAY_AFTER} message={msg({ type: "sticker" })} />);
    expect(screen.getByAltText("Sticker")).toBeInTheDocument();
  });
  it("audio → AudioPlayer", () => {
    render(<MediaRenderer agora={ONE_DAY_AFTER} message={msg({ type: "audio" })} />);
    expect(screen.getByRole("button", { name: /Play audio/i })).toBeInTheDocument();
  });
  it("video → VideoMedia", () => {
    const { container } = render(<MediaRenderer agora={ONE_DAY_AFTER} message={msg({ type: "video" })} />);
    expect(container.querySelector("video")).not.toBeNull();
  });
  it("document (and unknown types) → DocumentCard", () => {
    render(<MediaRenderer agora={ONE_DAY_AFTER} message={msg({ type: "document", media_mime: "application/pdf" })} />);
    expect(screen.getByRole("link", { name: /Download Document PDF/i })).toBeInTheDocument();
  });
});

describe("MediaRenderer — transcription of the audio in the balloon (#2057)", () => {
  const audio = (over: Partial<Message>) =>
    render(<MediaRenderer agora={ONE_DAY_AFTER} message={msg({ type: "audio", ...over })} />);

  it("'ready' with text shows the transcript below the player", () => {
    audio({ media_derived_status: "ready", media_derived_text: "  oi, quero agendar  " });
    expect(screen.getByTestId("transcricao-de-audio")).toHaveTextContent("oi, quero agendar");
  });
  it.each([
    ["sem derivação", { media_derived_status: null, media_derived_text: null }],
    ["'ready' sem texto", { media_derived_status: "ready", media_derived_text: "   " }],
    ["'failed'", { media_derived_status: "failed", media_derived_text: "texto qualquer" }],
    ["'skipped'", { media_derived_status: "skipped", media_derived_text: "texto qualquer" }],
  ] as const)("%s hides the block", (_, over) => {
    audio(over);
    expect(screen.queryByTestId("transcricao-de-audio")).not.toBeInTheDocument();
  });
  it("the unread media warning, even with 'ready', does not appear as a transcript", () => {
    audio({ media_derived_status: "ready", media_derived_text: MARCADOR_NAO_LIDA });
    expect(screen.queryByTestId("transcricao-de-audio")).not.toBeInTheDocument();
  });
  it("in the balloon sent, the text inherits the color of the balloon (without text-muted-foreground)", () => {
    audio({ direction: "outbound", media_derived_status: "ready", media_derived_text: "enviado" });
    expect(screen.getByTestId("transcricao-de-audio").className).not.toMatch(/text-muted-foreground/);
  });
});

describe("MessageBubble with media", () => {
  it("renders media and caption together", () => {
    render(<MessageBubble message={msg({ type: "image", body: "olha isso" })} />);
    expect(screen.getByAltText("Image received")).toBeInTheDocument();
    expect(screen.getByText("olha isso")).toBeInTheDocument();
  });
  it("text-only message does not render media", () => {
    render(<MessageBubble message={msg({ type: "text", body: "oi", media_url: null })} />);
    expect(screen.queryByAltText("Image received")).not.toBeInTheDocument();
  });
});
