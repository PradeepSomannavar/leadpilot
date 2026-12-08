import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { extractMetaAttribution } from "@/lib/channels/atribuicao-de-anuncio-oficial";
import {
  parseZernioInbound,
  resolveZernioIdentity,
  verifyZernioSignature,
  zernioMediaFetchInit,
} from "@/lib/channels/zernio/webhook";

const SECRET = "s3cr3t";
const firmar = (body: string) => createHmac("sha256", SECRET).update(body, "utf8").digest("hex");

const payload = (over: Record<string, unknown> = {}, msg: Record<string, unknown> = {}) => ({
  id: "evt_1",
  event: "message.received",
  account: { id: "6a3572a15f7d1751ab117832" },
  message: {
    id: "m_1",
    conversationId: "6a76a2dc4b8fe115e5f6c300",
    platform: "whatsapp",
    platformMessageId: "wamid.ABC",
    direction: "incoming",
    text: "hola",
    attachments: [],
    sender: { phoneNumber: "+595991733685", name: "Marcelo" },
    sentAt: "2026-08-08T01:00:00.000Z",
    isRead: false,
    ...msg,
  },
  ...over,
});

describe("assinatura", () => {
  const body = JSON.stringify(payload());

  it("accepts the correct signature", () => {
    expect(verifyZernioSignature(body, firmar(body), SECRET)).toBe(true);
  });

  it("accepts the prefix sha256=", () => {
    expect(verifyZernioSignature(body, `sha256=${firmar(body)}`, SECRET)).toBe(true);
  });

  it("refuses adulterated body — that's the whole point of the signature", () => {
    expect(verifyZernioSignature(body + " ", firmar(body), SECRET)).toBe(false);
  });

  it("refuses to sign another secret", () => {
    const other = createHmac("sha256", "outro").update(body).digest("hex");
    expect(verifyZernioSignature(body, other, SECRET)).toBe(false);
  });

  it("NO secret configured refuses — it's not 'pass', it's 'can't verify'", () => {


    expect(verifyZernioSignature(body, firmar(body), "")).toBe(false);
  });

  it("no header refuse", () => {
    expect(verifyZernioSignature(body, null, SECRET)).toBe(false);
  });

  it("wrong size signature returns false instead of casting", () => {


    expect(() => verifyZernioSignature(body, "abcd", SECRET)).not.toThrow();
    expect(verifyZernioSignature(body, "abcd", SECRET)).toBe(false);
    expect(verifyZernioSignature(body, "", SECRET)).toBe(false);
  });
});

describe("parse — what you ACCEPT", () => {
  it("reads the provider thread, which is what unlocks free sending", () => {
    expect(parseZernioInbound(payload())?.conversationId).toBe("6a76a2dc4b8fe115e5f6c300");
  });

  it("uses platformMessageId (wamid) as idempotence key", () => {
    expect(parseZernioInbound(payload())?.externalId).toBe("wamid.ABC");
  });

  it("falls on the provider id when there is no wamid", () => {
    expect(parseZernioInbound(payload({}, { platformMessageId: null }))?.externalId).toBe("m_1");
  });

  it("read the bill you received — match the session", () => {
    expect(parseZernioInbound(payload())?.accountId).toBe("6a3572a15f7d1751ab117832");
  });

  it("discard attachment without url instead of saving broken input", () => {
    const r = parseZernioInbound(
      payload({}, { attachments: [{ type: "image", url: "https://x/1" }, { type: "image" }, null] }),
    );
    expect(r?.attachments).toEqual([{ type: "image", url: "https://x/1" }]);
  });
});

describe("OUT message — sent from outside the CRM", () => {
  const output = (extra: Record<string, unknown> = {}) =>
    payload(
      {
        event: "message.sent",
        conversation: { id: "conv", participantId: "595985321822", participantName: "Client" },
        ...extra,
      },
      {
        direction: "outgoing",

        sender: { id: "1228579850334037", name: "MP wp", phoneNumber: "+1 939-230-1037" },
      },
    );

  it("is accepted, with outbound direction", () => {
    expect(parseZernioInbound(output())?.direction).toBe("outbound");
  });

  it("the contact is the PARTICIPANT, not the sender — which at the exit is us", () => {


    const r = parseZernioInbound(output());
    expect(r?.identity.anchor).toEqual({ kind: "phone", value: "+595985321822" });
    expect(r?.identity.phone).not.toBe("+1 939-230-1037");
  });

  it("normalizes the participant's telephone number — otherwise the SAME customer becomes two contacts", () => {


    const entry = parseZernioInbound(
      payload({}, { sender: { phoneNumber: "+595985321822", name: "Client" } }),
    );
    const outputR = parseZernioInbound(output());
    expect(outputR?.identity.anchor?.value).toBe(entry?.identity.anchor?.value);
    expect(outputR?.identity.anchor?.value).toBe("+595985321822");
  });
});

describe("FINISHING events", () => {
  const status = (event: string, over: Record<string, unknown> = {}) =>
    parseZernioInbound(payload({ event, ...over }, { direction: "outgoing" }));

  it("delivered and read saw an update, not a new message", () => {
    expect(status("message.delivered")).toMatchObject({ kind: "status", status: "delivered" });
    expect(status("message.read")).toMatchObject({ kind: "status", status: "read" });
  });

  it("failed loads the platform explanation — it tells you what to do", () => {
    const r = status("message.failed", {
      error: { code: 131047, title: "Re-engagement message", explanation: "A janela fechou." },
    });
    expect(r?.status).toBe("failed");
    expect(r?.errorReason).toContain("131047");
    expect(r?.errorReason).toContain("A janela fechou.");
  });

  it("message.sent is NEW message, not just outcome — it's what makes the external send appear", () => {
    expect(status("message.sent")?.kind).toBe("message");
  });

  it("loads the TIME of the outcome (statusAt), not the TIME of arrival of the webhook", () => {
    expect(
      status("message.read", { statusAt: "2026-09-24T14:24:23.000Z", timestamp: "2026-09-24T14:24:30.706Z" })
        ?.statusAt,
    ).toBe("2026-09-24T14:24:23.000Z");

    expect(status("message.delivered", { timestamp: "2026-09-24T16:10:38.088Z" })?.statusAt).toBe(
      "2026-09-24T16:10:38.088Z",
    );
    expect(parseZernioInbound(payload())?.statusAt).toBeUndefined();
  });
});

describe("click ad (Click for WhatsApp)", () => {


  const referral = {
    body: "Frete grátis para todo o país",
    headline: "FRETE GRÁTIS",
    ctwa_clid: "ARAkZ_sintetico",
    source_id: "120200000000000001",
    source_type: "ad",
    source_url: "https://fb.me/sintetico",
    media_type: "video",
    video_url: "https://video.example/v.mp4",
    thumbnail_url: "https://video.example/t.jpg",
    welcome_message: { text: "Olá" },
  };

  it("reads the metadata referral — this is where Zernio delivers it", () => {
    const r = parseZernioInbound(payload({ metadata: { referral } }));
    expect(r?.referral).toEqual(referral);
    expect(extractMetaAttribution(r?.referral)).toMatchObject({
      sourceId: "ARAkZ_sintetico",
      adId: "120200000000000001",
      titulo: "FRETE GRÁTIS",
    });
  });

  it("continues reading the Cloud API positions (message and root) when metadata does not show", () => {
    expect(parseZernioInbound(payload({}, { referral }))?.referral).toEqual(referral);
    expect(parseZernioInbound(payload({ referral }))?.referral).toEqual(referral);
  });

  it("message that did not come from an advertisement remains without referral", () => {
    expect(parseZernioInbound(payload({ metadata: {} }))?.referral).toBeNull();
  });
});

describe("location pin — coordinates come in the webhook", () => {
  const pin = (location: unknown, text = "📍 Location") =>
    payload({ metadata: { location } }, { text: text });

  it("⭐ reads latitude and longitude from metadata.location", () => {
    const r = parseZernioInbound(pin({ latitude: -23.5855, longitude: -46.6094 }));
    expect(r?.location).toEqual({ latitude: -23.5855, longitude: -46.6094 });
  });

  it("place with name: name and address become `nome` and `endereco`", () => {
    const r = parseZernioInbound(
      pin({ latitude: -23.5855, longitude: -46.6094, name: "Museu do Ipiranga", address: "Ipiranga, São Paulo, SP" }, "📍 Museu do Ipiranga"),
    );
    expect(r?.location).toEqual({
      latitude: -23.5855,
      longitude: -46.6094,
      nome: "Museu do Ipiranga",
      endereco: "Ipiranga, São Paulo, SP",
    });
  });

  it("the output echo with the pin in message.metadata is also read", () => {
    const r = parseZernioInbound(
      payload({ event: "message.sent" }, { direction: "outgoing", metadata: { location: { latitude: 1.5, longitude: 2.5 } } }),
    );
    expect(r?.location).toEqual({ latitude: 1.5, longitude: 2.5 });
  });

  it("no pin, no invalid coordinates and no outcome event: the key does not even appear", () => {
    expect(parseZernioInbound(payload())).not.toHaveProperty("location");
    expect(parseZernioInbound(pin({ latitude: 0, longitude: 0 }))).not.toHaveProperty("location");
    expect(parseZernioInbound(pin({ latitude: "x", longitude: null }))).not.toHaveProperty("location");
    expect(
      parseZernioInbound(payload({ event: "message.delivered", metadata: { location: { latitude: 1, longitude: 2 } } })),
    ).not.toHaveProperty("location");
  });
});

describe("parsis — what REFUSES", () => {
  const refusal = (p: unknown) => expect(parseZernioInbound(p)).toBeNull();

  it("event that is neither a message nor an outcome", () => refusal(payload({ event: "post.published" })));
  it("another platform — DM from another network is not a WhatsApp conversation", () =>
    refusal(payload({}, { platform: "instagram" })));
  it("without conversationId — without thread there is nothing to address later", () =>
    refusal(payload({}, { conversationId: null })));
  it("without any message id — there is no idempotence key", () =>
    refusal(payload({}, { platformMessageId: null, id: null })));
  it("payload that is not object", () => {
    refusal(null);
    refusal("texto");
    refusal([1, 2]);
  });
});

describe("identity — the rollout that breaks those who only read telephones", () => {
  it("prefers BSUID: it is the anchor that survives changing numbers", () => {
    const i = resolveZernioIdentity({ phoneNumber: "+595991733685", businessScopedUserId: "BS_1" });
    expect(i.anchor).toEqual({ kind: "bsuid", value: "BS_1" });
  });

  it("crashes on phone when there is no BSUID — the common case today", () => {
    const i = resolveZernioIdentity({ phoneNumber: "+595991733685" });
    expect(i.anchor).toEqual({ kind: "phone", value: "+595991733685" });
  });

  it("whoever uses a username WITHOUT a phone number remains identifiable by BSUID", () => {


    const i = resolveZernioIdentity({ whatsappUsername: "@jane", businessScopedUserId: "BS_2" });
    expect(i.phone).toBeNull();
    expect(i.anchor).toEqual({ kind: "bsuid", value: "BS_2" });
  });

  it("username NEVER becomes an anchor — the doc itself warns that it is not stable", () => {
    const i = resolveZernioIdentity({ whatsappUsername: "@jane" });
    expect(i.username).toBe("@jane");
    expect(i.anchor).toBeNull();
  });

  it("no usable identity returns anchor null, not an anonymous contact", () => {
    expect(resolveZernioIdentity({}).anchor).toBeNull();
    expect(resolveZernioIdentity(null).anchor).toBeNull();
  });
});

describe("media", () => {
  it("attachment url is AUTHENTICATED endpoint — no Bearer returns 401", () => {
    const init = zernioMediaFetchInit("sk_x") as { headers: Record<string, string> };
    expect(init.headers.Authorization).toBe("Bearer sk_x");
  });
});
