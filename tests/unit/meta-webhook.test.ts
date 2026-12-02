import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  parseMetaWebhook,
  verificationChallenge,
  verifyMetaSignature,
} from "@/lib/channels/meta/webhook";

const SECRET = "app-secret-de-teste";
const sign = (body: string) =>
  `sha256=${createHmac("sha256", SECRET).update(body, "utf8").digest("hex")}`;

describe("verifyMetaSignature", () => {
  const body = JSON.stringify({ object: "whatsapp_business_account" });

  it("accepts the correct signature", () => {
    expect(verifyMetaSignature(body, sign(body), SECRET)).toBe(true);
  });

  it("refuses adulterated body — it's the reason HMAC exists", () => {
    expect(verifyMetaSignature(body + " ", sign(body), SECRET)).toBe(false);
  });

  it("refuses when prefix is NOT sha256 (WAHA uses sha512 — don't reuse)", () => {
    const hex = createHmac("sha256", SECRET).update(body).digest("hex");
    expect(verifyMetaSignature(body, `sha512=${hex}`, SECRET)).toBe(false);
  });

  it("refuses hex without prefix — Meta ALWAYS sends `sha256=`", () => {
    const hex = createHmac("sha256", SECRET).update(body).digest("hex");
    expect(verifyMetaSignature(body, hex, SECRET)).toBe(false);
  });

  it("wrong size signature returns false, does not overflow", () => {


    expect(() => verifyMetaSignature(body, "sha256=abcd", SECRET)).not.toThrow();
    expect(verifyMetaSignature(body, "sha256=abcd", SECRET)).toBe(false);
  });

  it("no header and no secret = false (fail-closed)", () => {
    expect(verifyMetaSignature(body, null, SECRET)).toBe(false);
    expect(verifyMetaSignature(body, sign(body), "")).toBe(false);
  });
});

describe("verificationChallenge", () => {
  const q = (o: Record<string, string>) => new URLSearchParams(o);

  it("returns the challenge when mode and token match", () => {
    const c = verificationChallenge(
      q({ "hub.mode": "subscribe", "hub.verify_token": "tok", "hub.challenge": "1234" }),
      "tok",
    );
    expect(c).toBe("1234");
  });

  it("wrong token returns null (handler responds 403)", () => {
    expect(
      verificationChallenge(
        q({ "hub.mode": "subscribe", "hub.verify_token": "errado", "hub.challenge": "1234" }),
        "tok",
      ),
    ).toBeNull();
  });

  it("mode other than subscribe returns null", () => {
    expect(
      verificationChallenge(
        q({ "hub.mode": "unsubscribe", "hub.verify_token": "tok", "hub.challenge": "1234" }),
        "tok",
      ),
    ).toBeNull();
  });

  it("verify empty token on the server NEVER accepts — otherwise anyone verifies", () => {
    expect(
      verificationChallenge(
        q({ "hub.mode": "subscribe", "hub.verify_token": "", "hub.challenge": "1234" }),
        "",
      ),
    ).toBeNull();
  });
});

describe("parseMetaWebhook", () => {
  it("extracts template status change — the event that Phase 3a chases", () => {
    const events = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "2434045433735175",
          changes: [
            {
              field: "message_template_status_update",
              value: {
                event: "APPROVED",
                message_template_id: "1",
                message_template_name: "pedido_confirmado",
                message_template_language: "pt_BR",
              },
            },
          ],
        },
      ],
    });
    expect(events).toEqual([
      {
        kind: "template_status",
        wabaId: "2434045433735175",
        templateName: "pedido_confirmado",
        templateLanguage: "pt_BR",
        event: "APPROVED",
        reason: null,
      },
    ]);
  });

  it("inbound contact card becomes type contact + sharedContact", () => {
    const [e] = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "waba1",
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "1103328999528818" },
                contacts: [{ wa_id: "5531998966398", profile: { name: "Client" } }],
                messages: [
                  {
                    id: "wamid.C",
                    from: "5531998966398",
                    timestamp: "1700000000",
                    type: "contacts",
                    contacts: [
                      {
                        name: { formatted_name: "Maria Silva", first_name: "Maria", last_name: "Silva" },
                        phones: [{ phone: "+5511999887766", wa_id: "5511999887766", type: "CELL" }],
                      },
                    ],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(e).toMatchObject({
      kind: "inbound_message",
      type: "contact",
      text: "Maria Silva",
      sharedContact: { name: "Maria Silva", phone_number: "+5511999887766" },
    });
  });

  it("extract delivery status, including error when failed", () => {
    const events = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "waba1",
          changes: [
            {
              field: "messages",
              value: {
                statuses: [
                  { id: "wamid.A", status: "delivered", recipient_id: "5531999" },
                  {
                    id: "wamid.B",
                    status: "failed",
                    recipient_id: "5531888",
                    errors: [{ code: 131047, title: "Re-engagement message" }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({
      kind: "message_status",
      externalId: "wamid.B",
      status: "failed",
      errorCode: 131047,
    });
  });

  it("unknown field is IGNORED, not error — otherwise Meta re-delivers in loop", () => {
    const events = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [{ id: "w", changes: [{ field: "account_alerts", value: { qualquer: "coisa" } }] }],
    });
    expect(events).toEqual([]);
  });

  it("object that is not whatsapp_business_account does not produce event", () => {
    expect(parseMetaWebhook({ object: "page", entry: [{ id: "x" }] })).toEqual([]);
  });

  it("template without name/language is discarded — it does not become a half-assed line", () => {
    const events = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "w",
          changes: [{ field: "message_template_status_update", value: { event: "APPROVED" } }],
        },
      ],
    });
    expect(events).toEqual([]);
  });

  it('rejected_reason "NONE" becomes null — found in the LIVE test with Meta', () => {
    const [e] = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "w",
          changes: [
            {
              field: "message_template_status_update",
              value: {
                event: "APPROVED",
                reason: "NONE",
                message_template_name: "t",
                message_template_language: "pt_BR",
              },
            },
          ],
        },
      ],
    });
    expect(e).toMatchObject({ event: "APPROVED", reason: null });
  });

  it("TRUE reason for refusal is preserved", () => {
    const [e] = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "w",
          changes: [
            {
              field: "message_template_status_update",
              value: {
                event: "REJECTED",
                reason: "INVALID_FORMAT",
                message_template_name: "t",
                message_template_language: "pt_BR",
              },
            },
          ],
        },
      ],
    });
    expect(e).toMatchObject({ event: "REJECTED", reason: "INVALID_FORMAT" });
  });

  it("empty envelope or without entry does not burst", () => {
    expect(parseMetaWebhook({})).toEqual([]);
    expect(parseMetaWebhook({ object: "whatsapp_business_account" })).toEqual([]);
  });
});
