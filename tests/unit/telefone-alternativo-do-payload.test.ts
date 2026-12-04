import { describe, expect, it } from "vitest";

import { resolveWahaChatId } from "@/lib/waha/send";
import { telefoneAlternativoDe, type WahaPayload } from "@/lib/waha/ingest";

const REAL_INBOUND: WahaPayload = {
  id: "false_100000000000001@lid_3A60443E83484256AF03",
  from: "100000000000001@lid",
  fromMe: false,
  body: "oi, tudo bem?",
  timestamp: 1_760_000_000,
  _data: {
    pushName: "Cliente Real",
    key: {
      id: "3A60443E83484256AF03",
      fromMe: false,
      remoteJid: "100000000000001@lid",
      participant: "",
      remoteJidAlt: "5511900000001@s.whatsapp.net",
      addressingMode: "lid",
    },
  },
};


const REAL_ACK: WahaPayload = {
  id: "true_95163607199919@lid_3BDA5A2ABBE52C8B0D27",
  from: "95163607199919@lid",
  fromMe: true,
  ack: 2,
  ackName: "DEVICE",
};

describe("telefoneAlternativoDe", () => {
  it("take the phone out of a chat @lid — the find that unlocked step 2", () => {
    expect(telefoneAlternativoDe(REAL_INBOUND)).toBe("+5511900000001");
  });

  it("payload without `_data` returns null instead of overflowing", () => {


    expect(telefoneAlternativoDe(REAL_ACK)).toBeNull();
  });

  it("in GROUP uses participantAlt — the sender is not the chat", () => {
    expect(
      telefoneAlternativoDe({
        from: "1203630@g.us",
        _data: { key: { remoteJid: "1203630@g.us", participantAlt: "5511999998888@s.whatsapp.net" } },
      }),
    ).toBe("+5511999998888");
  });

  it("REFUSE a `@lid` in the alternate field — would be the repeated opaque identity, not a phone", () => {
    expect(
      telefoneAlternativoDe({ _data: { key: { remoteJidAlt: "100000000000001@lid" } } }),
    ).toBeNull();
  });

  it("REFUSE group and values outside the E.164 range", () => {
    expect(telefoneAlternativoDe({ _data: { key: { remoteJidAlt: "1203630@g.us" } } })).toBeNull();
    expect(telefoneAlternativoDe({ _data: { key: { remoteJidAlt: "12@s.whatsapp.net" } } })).toBeNull();
    expect(
      telefoneAlternativoDe({ _data: { key: { remoteJidAlt: "1234567890123456789@s.whatsapp.net" } } }),
      "acima de 15 dígitos não é E.164",
    ).toBeNull();
  });

  it("HOSTIL input does not crash the process — ReDoS pointed out by CodeQL", () => {
    const hostil = "@".repeat(50_000) + "x";
    const start = Date.now();
    expect(telefoneAlternativoDe({ _data: { key: { remoteJidAlt: hostil } } })).toBeNull();


    expect(Date.now() - start, "a checagem tem de ser linear").toBeLessThan(1000);
  });

  it("accepts the @c.us variant, which WEBJS uses instead of @s.whatsapp.net", () => {
    expect(telefoneAlternativoDe({ _data: { key: { remoteJidAlt: "5531988887777@c.us" } } })).toBe(
      "+5531988887777",
    );
  });
});

describe("resolveWahaChatId — the channel of a live conversation does not change", () => {
  it("contact @lid WHO WON THE PHONE continues to receive it via @lid", () => {
    expect(
      resolveWahaChatId({
        isGroup: false,
        groupChatId: null,
        phoneNumber: "+5511900000001",
        waIdentity: "phone:+5511900000001",
        waLid: "100000000000001",
      }),
    ).toBe("100000000000001@lid");
  });

  it("contact WITHOUT lid continues to go to @c.us", () => {
    expect(
      resolveWahaChatId({
        isGroup: false,
        groupChatId: null,
        phoneNumber: "+5531988887777",
        waIdentity: "phone:+5531988887777",
        waLid: null,
      }),
    ).toBe("5531988887777@c.us");
  });

  it("without waLid, it still falls into the `wa_identity` lid — backup for those who don't read the new column", () => {
    expect(
      resolveWahaChatId({
        isGroup: false,
        groupChatId: null,
        phoneNumber: null,
        waIdentity: "lid:100000000000001",
      }),
    ).toBe("100000000000001@lid");
  });

  it("group wins everything", () => {
    expect(
      resolveWahaChatId({
        isGroup: true,
        groupChatId: "1203630@g.us",
        phoneNumber: "+5531988887777",
        waIdentity: "phone:+5531988887777",
        waLid: "100000000000001",
      }),
    ).toBe("1203630@g.us");
  });
});

describe("resolveWahaChatId — token with extra telephone number (Spec 31 B1)", () => {
  const RECORD_WITH_LID = {
    isGroup: false,
    groupChatId: null,
    phoneNumber: "+5515999998888",
    waIdentity: null,
    waLid: "100000000000001",
  };

  it("the last message received beats the main's wa_lid", () => {


    expect(
      resolveWahaChatId({ ...RECORD_WITH_LID, ultimoRecebidoChatId: "5515999998888@c.us" }),
    ).toBe("5515999998888@c.us");


  });

  it("group continues to beat the last message received", () => {
    expect(
      resolveWahaChatId({
        ...RECORD_WITH_LID,
        isGroup: true,
        groupChatId: "1203630@g.us",
        ultimoRecebidoChatId: "5515999998888@c.us",
      }),
    ).toBe("1203630@g.us");

  });

  it("without lastReceivedChatId (or null), the response follows exactly as today", () => {
    expect(resolveWahaChatId(RECORD_WITH_LID)).toBe("100000000000001@lid");
    expect(resolveWahaChatId({ ...RECORD_WITH_LID, ultimoRecebidoChatId: null })).toBe("100000000000001@lid");
    expect(
      resolveWahaChatId({ ...RECORD_WITH_LID, waLid: null, ultimoRecebidoChatId: null }),
    ).toBe("5515999998888@c.us");

  });
});
