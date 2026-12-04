import { describe, expect, it } from "vitest";

import { bareWaMessageId, chatIdFromWaMessageId, parseWahaMessageId } from "@/lib/waha/message-id";

describe("parseWahaMessageId", () => {
  it("flat string is not a recognized shape (guard requires object) → null", () => {
    expect(parseWahaMessageId("3EB0ABC")).toBeNull();
  });
  it("WEBJS { id: { _serialized } }", () => {
    expect(parseWahaMessageId({ id: { _serialized: "true_x@c.us_3EB0" } })).toBe("true_x@c.us_3EB0");
  });
  it("NOWEB { id: { id } }", () => {
    expect(parseWahaMessageId({ id: { id: "3EB0DEF" } })).toBe("3EB0DEF");
  });
  it("NOWEB { key: { id } }", () => {
    expect(parseWahaMessageId({ key: { id: "3EB0GHI" } })).toBe("3EB0GHI");
  });
  it("unknown shape → null", () => {
    expect(parseWahaMessageId(42)).toBeNull();
    expect(parseWahaMessageId(null)).toBeNull();
  });
});

describe("bareWaMessageId", () => {
  it("reduces the full ack id (fromMe_chat@lid_bare) to the tail", () => {
    expect(bareWaMessageId("true_59782320914646@lid_3EB01851263993A0465D2D")).toBe(
      "3EB01851263993A0465D2D",
    );
  });
  it("works with chat @c.us", () => {
    expect(bareWaMessageId("true_5511999999999@c.us_3EB0ABC")).toBe("3EB0ABC");
  });
  it("already-bare id (without _) passes intact — sending writes like this", () => {
    expect(bareWaMessageId("3EB02714A82A56A80702CE")).toBe("3EB02714A82A56A80702CE");
  });
  it("ack tail matches the external_id NOWEB (fix invariant)", () => {
    // NOWEB stores parseWahaMessageId({ id: { id } }) = bare; handleAck matches the tail.
    const stored = parseWahaMessageId({ id: { id: "3EB01851263993A0465D2D" } });
    const fromAck = bareWaMessageId("true_59782320914646@lid_3EB01851263993A0465D2D");
    expect(fromAck).toBe(stored);
  });

  it("ack full is among the candidates covering WEBJS (_serialized)", () => {


    const ackFull = "true_5511999999999@c.us_3EB0ABC";
    const webjsStored = parseWahaMessageId({ id: { _serialized: ackFull } });
    const candidates = [ackFull, bareWaMessageId(ackFull)];
    expect(candidates).toContain(webjsStored);
    expect(candidates).toContain("3EB0ABC");
  });
});

describe("chatIdFromWaMessageId", () => {
  it("retrieves the chat from a NOWEB fromMe message (real payload)", () => {
    expect(chatIdFromWaMessageId("true_250302204792918@lid_2A1B890FB8AA87730CBC")).toBe(
      "250302204792918@lid",
    );
  });

  it("works with @c.us (classic number) and with inbound (false_)", () => {
    expect(chatIdFromWaMessageId("true_5511999999999@c.us_3EB0ABC")).toBe("5511999999999@c.us");
    expect(chatIdFromWaMessageId("false_5511999999999@c.us_3EB0ABC")).toBe("5511999999999@c.us");
  });

  it("id already-bare (from submission) does not have built-in chat → null, not trash", () => {
    expect(chatIdFromWaMessageId("3EB02714A82A56A80702CE")).toBeNull();
  });

  it("brain without @ is not chatId → null (does not create contact)", () => {
    expect(chatIdFromWaMessageId("true_naoehchat_3EB0ABC")).toBeNull();
  });

  it("coexists with bareWaMessageId: one gets the chat, the other the id", () => {
    const id = "true_250302204792918@lid_2A1B890FB8AA87730CBC";
    expect(chatIdFromWaMessageId(id)).toBe("250302204792918@lid");
    expect(bareWaMessageId(id)).toBe("2A1B890FB8AA87730CBC");
  });
});
