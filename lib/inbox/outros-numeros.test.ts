import { describe, expect, it } from "vitest";

import {
  CHANNEL_PROVIDER_SOCIAL,
  DEFAULT_CHANNEL_PROVIDER,
  NON_MESSAGING_PROVIDERS,
} from "@/lib/channels/capabilities";

import { offlineNumberWithAlternative, contactOtherNumbers, type NumberSession } from "./outros-numeros";

const session = (id: string, over: Partial<NumberSession> = {}): NumberSession => ({
  id,
  provider: DEFAULT_CHANNEL_PROVIDER,
  status: "WORKING",
  phone_number: `55719999${id}`,
  display_name: null,
  ...over,
});

describe("outrosNumerosDoContato", () => {
  it("lists other phone numbers and marks connected ones", () => {
    const r = contactOtherNumbers(
      [session("a"), session("b"), session("c", { status: "FAILED" })],
      "a",
    );
    expect(r.map((n) => [n.id, n.conectado])).toEqual([
      ["b", true],
      ["c", false],
    ]);
  });

  it("excludes social networks without phones and voice lines without messaging", () => {
    const r = contactOtherNumbers(
      [
        session("a"),
        session("social", { phone_number: null, provider: CHANNEL_PROVIDER_SOCIAL }),
        session("voz", { provider: NON_MESSAGING_PROVIDERS[0] }),
      ],
      "a",
    );
    expect(r).toEqual([]);
  });
});

describe("numeroForaDoArComSaida", () => {
  it("warns when the conversation number goes offline and another is connected", () => {
    expect(offlineNumberWithAlternative([session("a", { status: "FAILED" }), session("b")], "a")).toBe(true);
  });

  it("stays silent when the conversation number is connected", () => {
    expect(offlineNumberWithAlternative([session("a"), session("b")], "a")).toBe(false);
  });

  it("stays silent without another connected number to switch to", () => {
    expect(
      offlineNumberWithAlternative([session("a", { status: "FAILED" }), session("b", { status: "STOPPED" })], "a"),
    ).toBe(false);
  });

  it("does not claim an outage without reading status (missing list or session)", () => {
    expect(offlineNumberWithAlternative(undefined, "a")).toBe(false);
    expect(offlineNumberWithAlternative([session("b")], "a")).toBe(false);
  });
});
