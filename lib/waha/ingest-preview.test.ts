import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { previewFromMessage, type WahaPayload } from "@/lib/waha/ingest";

const VCARD = [
  "BEGIN:VCARD",
  "VERSION:3.0",
  "FN:Maria Silva",
  "TEL;type=CELL;type=VOICE;waid=5511968914004:+55 11 96891-4004",
  "END:VCARD",
].join("\n");

function payload(p: Partial<WahaPayload>): WahaPayload {
  return { ...p } as WahaPayload;
}

describe("previewFromMessage — vCard preview in Inbox list (#2742)", () => {
  it("NOWEB without body reads contactMessage vCard and shows name instead of contact marker", () => {
    const p = payload({
      id: "false_5511968914004_3EB0CCC",
      _data: { message: { contactMessage: { vcard: VCARD, displayName: "Maria Silva" } } },
    });
    const preview = previewFromMessage(p);
    expect(preview).toBe("Contato: Maria Silva");
    expect(preview).not.toContain("[contact]");
    expect(preview).not.toContain("BEGIN:VCARD");
  });

  it("Legacy raw-card body never becomes preview text", () => {
    const p = payload({ id: "false_5511968914004_3EB0DDD", type: "vcard", body: VCARD });
    expect(previewFromMessage(p)).toBe("Contato: Maria Silva");
  });

  it("Unreadable FN falls back to type label and never leaks BEGIN:VCARD", () => {
    const unreadable = "BEGIN:VCARD\nVERSION:3.0\nEND:VCARD";
    const p = payload({
      id: "false_5511968914004_3EB0EEE",
      _data: { message: { contactMessage: { vcard: unreadable } } },
    });
    expect(previewFromMessage(p)).toBe("Contact");
  });

  it("Contact without card uses displayName with the same label", () => {
    const p = payload({
      id: "false_5511968914004_3EB0FFF",
      _data: { message: { contactMessage: { displayName: "João da Silva" } } },
    });
    expect(previewFromMessage(p)).toBe("Contato: João da Silva");
  });

  it("Text remains text, truncated at 280", () => {
    const p = payload({ id: "m1", body: "x".repeat(400) });
    expect(previewFromMessage(p)).toBe("x".repeat(280));
  });

  it("Media caption remains body, not image marker", () => {
    const p = payload({
      id: "m2",
      body: "olha essa foto",
      _data: { message: { imageMessage: {} } },
    });
    expect(previewFromMessage(p)).toBe("olha essa foto");
  });

  it("Bodyless media uses Portuguese type labels, not English literals (#2742)", () => {
    const p = payload({ id: "m3", _data: { message: { imageMessage: {} } } });
    expect(previewFromMessage(p)).toBe("Image");
  });

  it("Each bodyless type gets the bubble's existing Portuguese label (#2742)", () => {
    const cases: [Partial<WahaPayload>, string][] = [
      [{ type: "audio" }, "Audio"],
      [{ type: "ptt" }, "Audio"],
      [{ _data: { message: { videoMessage: {} } } }, "Video"],
      [{ type: "document" }, "Document"],
      [{ _data: { message: { stickerMessage: {} } } }, "Sticker"],
      [{ type: "location" }, "Shared location"],
      [{ type: "reaction" }, "Reaction"],
    ];
    for (const [partial, expected] of cases) {
      const p = payload({ id: `t-${expected}`, ...partial });
      expect(previewFromMessage(p), `prévia de ${JSON.stringify(partial)}`).toBe(expected);
    }
  });

  it("Unknown raw types degrade to text and show the empty-message label without crashing (#2742)", () => {
    const p = payload({ id: "m4", type: "zapzap_misterioso" });
    expect(previewFromMessage(p)).toBe("");
  });
});
