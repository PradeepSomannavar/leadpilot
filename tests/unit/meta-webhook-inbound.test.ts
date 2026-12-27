import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { parseMetaWebhook, type InboundMessageEvent } from "@/lib/channels/meta/webhook";

const REAIS = JSON.parse(
  readFileSync("tests/fixtures/meta/inbound-webhooks.json", "utf8"),
) as Parameters<typeof parseMetaWebhook>[0][];

const inbound = (i: number) =>
  parseMetaWebhook(REAIS[i]!).filter(
    (e): e is InboundMessageEvent => e.kind === "inbound_message",
  );

describe("real inbound — text", () => {
  it("extracts the message, the sender and the OUR number you received", () => {
    const [e] = inbound(0);
    expect(e).toMatchObject({
      kind: "inbound_message",
      from: "553198966398",
      phoneNumberId: "1103328999528818",
      type: "text",
      text: "oi",
      profileName: "Contato Teste",
    });
  });

  it("`wamid` becomes the idempotence key", () => {
    const [e] = inbound(0);
    expect(e!.externalId).toMatch(/^wamid\./);
  });

  it("the timestamp comes in SECONDS — treating it as ms would give it 1970", () => {
    const [e] = inbound(0);
    expect(e!.sentAt.getUTCFullYear()).toBe(2026);
  });

  it("text has no media", () => {
    expect(inbound(0)[0]!.media).toBeNull();
  });
});

describe("real inbound — voice note", () => {
  it("recognizes audio and marks `voice`", () => {
    const [e] = inbound(1);
    expect(e!.type).toBe("audio");
    expect(e!.media).toMatchObject({ voice: true, mime: "audio/ogg; codecs=opus" });
  });

  it("Meta sends READY URL, not just the media_id", () => {


    const [e] = inbound(1);
    expect(e!.media!.id).toBeTruthy();
    expect(e!.media!.url).toContain("lookaside.fbsbx.com");
  });

  it("voice note does not have `text`", () => {
    expect(inbound(1)[0]!.text).toBeNull();
  });
});

describe("what separates inbound from delivery status", () => {
  it("`messages[]` is from CONTACT; `statuses[]` is OUR", () => {


    const mixed = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "waba1",
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "pn1" },
                contacts: [{ wa_id: "5531", profile: { name: "Ana" } }],
                messages: [{ id: "wamid.IN", from: "5531", timestamp: "1785342028", type: "text", text: { body: "oi" } }],
              },
            },
            {
              field: "messages",
              value: { statuses: [{ id: "wamid.OUT", status: "delivered", recipient_id: "5531" }] },
            },
          ],
        },
      ],
    });
    expect(mixed.map((e) => e.kind)).toEqual(["inbound_message", "message_status"]);
  });
});

describe("lame payload does not become a half-assed line", () => {
  it("message without id is discarded", () => {
    const r = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "w",
          changes: [{ field: "messages", value: { messages: [{ from: "5531", type: "text" }] } }],
        },
      ],
    });
    expect(r).toEqual([]);
  });

  it("message without sender is discarded", () => {
    const r = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "w",
          changes: [{ field: "messages", value: { messages: [{ id: "wamid.X", type: "text" }] } }],
        },
      ],
    });
    expect(r).toEqual([]);
  });

  it("type we don't know still crosses, without invented media", () => {


    const [e] = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "w",
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "pn1" },
                messages: [{ id: "wamid.S", from: "5531", timestamp: "1785342028", type: "location" }],
              },
            },
          ],
        },
      ],
    }) as InboundMessageEvent[];
    expect(e).toMatchObject({ type: "location", text: null, media: null });
  });
});

describe("inbound — click button", () => {
  const envelope = (message: Record<string, unknown>) =>
    ({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA1",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: { phone_number_id: "PNID1" },
                contacts: [{ wa_id: "5531900000001", profile: { name: "Ana" } }],
                messages: [{ from: "5531900000001", id: "wamid.BTN1", timestamp: "1785342028", ...message }],
              },
            },
          ],
        },
      ],
    }) as unknown as Parameters<typeof parseMetaWebhook>[0];

  const unique = (message: Record<string, unknown>) => {
    const events = parseMetaWebhook(envelope(message)).filter(
      (e): e is InboundMessageEvent => e.kind === "inbound_message",
    );
    expect(events).toHaveLength(1);
    return events[0]!;
  };

  it("template button enters as text, with the label tapped", () => {
    const e = unique({ type: "button", button: { payload: "Algumas", text: "Algumas" } });
    expect(e.type).toBe("text");
    expect(e.text).toBe("Algumas");
    expect(e.media).toBeNull();
  });

  it("without `text`, the button's `payload` is the label", () => {
    expect(unique({ type: "button", button: { payload: "NAO_SEI" } }).text).toBe("NAO_SEI");
  });

  it("interactive response (button and list) enters as text with the title", () => {
    const button = unique({ type: "interactive", interactive: { type: "button_reply", button_reply: { id: "b1", title: "Quero ver" } } });
    expect([button.type, button.text]).toEqual(["text", "Quero ver"]);
    const list = unique({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "l1", title: "Calendar" } } });
    expect([list.type, list.text]).toEqual(["text", "Calendar"]);
  });
});
