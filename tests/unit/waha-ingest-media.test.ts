import { describe, expect, it, vi } from "vitest";



vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import {
  mediaMimeOf,
  mediaUrlOf,
  resolveMessageType,
  type WahaPayload,
} from "@/lib/waha/ingest";



function nowebPayload(messageKey: string, mimetype: string): WahaPayload {
  return {
    id: "false_x@lid_ABC",
    from: "59782320914646@lid",
    fromMe: false,
    hasMedia: true,
    media: {
      url: "http://localhost:3000/api/files/sessao/ABC.bin",
      mimetype,
      filename: null,
    },
    _data: { message: { [messageKey]: {}, messageContextInfo: {} } },
  };
}

describe("mediaUrlOf / mediaMimeOf", () => {
  it("reads the new format (payload.media.*)", () => {
    const p = nowebPayload("imageMessage", "image/jpeg");
    expect(mediaUrlOf(p)).toBe("http://localhost:3000/api/files/sessao/ABC.bin");
    expect(mediaMimeOf(p)).toBe("image/jpeg");
  });

  it("keeps the legacy format (payload.mediaUrl) in precedence", () => {
    const p: WahaPayload = { mediaUrl: "http://w/legacy.jpg", mimetype: "image/png" };
    expect(mediaUrlOf(p)).toBe("http://w/legacy.jpg");
    expect(mediaMimeOf(p)).toBe("image/png");
  });

  it("returns null without media", () => {
    expect(mediaUrlOf({ body: "oi" })).toBeNull();
    expect(mediaMimeOf({ body: "oi" })).toBeNull();
  });
});

describe("resolveMessageType", () => {
  it("uses explicit `type` when present (legacy)", () => {
    expect(resolveMessageType({ type: "ptt" })).toBe("audio");
    expect(resolveMessageType({ type: "chat" })).toBe("text");
  });

  it("infers by key from _data.message (NOWEB without type)", () => {
    expect(resolveMessageType(nowebPayload("stickerMessage", "image/webp"))).toBe("sticker");
    expect(resolveMessageType(nowebPayload("imageMessage", "image/jpeg"))).toBe("image");
    expect(resolveMessageType(nowebPayload("audioMessage", "audio/ogg; codecs=opus"))).toBe("audio");
    expect(resolveMessageType(nowebPayload("videoMessage", "video/mp4"))).toBe("video");
    expect(resolveMessageType(nowebPayload("documentMessage", "application/pdf"))).toBe("document");
    expect(resolveMessageType(nowebPayload("documentWithCaptionMessage", "application/pdf"))).toBe(
      "document",
    );
  });

  it("drops MIME prefix when key is unknown", () => {
    const p = nowebPayload("futureMessageKind", "video/mp4");
    expect(resolveMessageType(p)).toBe("video");
  });

  it("webp without known key becomes sticker", () => {
    const p = nowebPayload("futureMessageKind", "image/webp");
    expect(resolveMessageType(p)).toBe("sticker");
  });

  it("without type, without message and without media → text", () => {
    expect(resolveMessageType({ body: "oi" })).toBe("text");
  });
});
