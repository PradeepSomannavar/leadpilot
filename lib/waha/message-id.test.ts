import { describe, expect, it } from "vitest";

import { canonicalWahaExternalId, wahaEchoExternalIds, parseWahaMessageId } from "./message-id";

describe("parseWahaMessageId (4A-3)", () => {
  it("Plain string ID", () => {
    expect(parseWahaMessageId({ id: "3EB0ABC123" })).toBe("3EB0ABC123");
  });

  it("WEBJS ID as WAMessageKey with _serialized", () => {
    expect(
      parseWahaMessageId({ id: { fromMe: true, remote: "x@c.us", _serialized: "true_x@c.us_ABC" } }),
    ).toBe("true_x@c.us_ABC");
  });

  it("NOWEB nested ID object", () => {
    expect(parseWahaMessageId({ id: { id: "3EB0C759991E0DF28C5543" } })).toBe(
      "3EB0C759991E0DF28C5543",
    );
  });

  it("NOWEB key object", () => {
    expect(parseWahaMessageId({ key: { remoteJid: "x@lid", id: "3EB0KEY" } })).toBe("3EB0KEY");
  });

  it("Invalid shapes return null, never JSON-stringified external_id garbage", () => {
    expect(parseWahaMessageId(null)).toBeNull();
    expect(parseWahaMessageId("solto")).toBeNull();
    expect(parseWahaMessageId({})).toBeNull();
    expect(parseWahaMessageId({ id: { fromMe: true } })).toBeNull();
  });

  it("Extracted ID is the SAME plain string used by ack webhook to match the row", () => {
    const ackWebhookId = "3EB0C759991E0DF28C5543";
    const sendTextResponse = { id: { id: ackWebhookId } }; // NOWEB
    expect(parseWahaMessageId(sendTextResponse)).toBe(ackWebhookId);
  });
});

describe("wahaEchoExternalIds", () => {
  it("NOWEB send returns raw ID and echo uses compound ID; accepts both forms", () => {
    expect(wahaEchoExternalIds("3EB0ABC123", "5511900000002@c.us")).toEqual([
      "3EB0ABC123",
      "true_5511900000002@c.us_3EB0ABC123",
    ]);
  });

  it("@lid contacts build compound IDs with @lid chat as stored by the engine", () => {
    const echoOfWebhook = "true_250302204792918@lid_2A1B890FB8AA87730CBC";
    expect(wahaEchoExternalIds("2A1B890FB8AA87730CBC", "250302204792918@lid")).toContain(
      echoOfWebhook,
    );
  });

  it("WEBJS uses serialized ID on both sides, includes it and the tail without duplicates", () => {
    expect(
      wahaEchoExternalIds("true_5511900000002@c.us_3EB0ABC123", "5511900000002@c.us"),
    ).toEqual(["true_5511900000002@c.us_3EB0ABC123", "3EB0ABC123"]);
  });
});

describe("canonicalWahaExternalId", () => {
  it("Individual conversations reduce IDs to the tail as echo storage does", () => {
    expect(canonicalWahaExternalId("true_5531999998888@c.us_3EB0AB")).toBe("3EB0AB");
    expect(canonicalWahaExternalId("3EB0AB")).toBe("3EB0AB");
  });

  it("Group IDs remain intact including fourth-segment participant", () => {
    expect(canonicalWahaExternalId("true_120363@g.us_3EB0AB")).toBe("true_120363@g.us_3EB0AB");
    expect(canonicalWahaExternalId("true_120363@g.us_3EB0AB_9999@lid")).toBe("true_120363@g.us_3EB0AB_9999@lid");
  });
});
