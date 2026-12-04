import { describe, expect, it } from "vitest";

import { acceptsInboundWebhook, verifyInboundWebhookSignature } from "@/lib/channels/inbound";
import {
  capabilitiesOf,
  PROVIDERS_DE_MENSAGEM,
  PROVIDERS_DE_TELEFONE,
  transportaMensagem,
} from "@/lib/channels/capabilities";
import { CANAIS_DE_CONVERSA } from "@/lib/channels/canais-de-conversa";
import { origemDoNegocioPeloCanal } from "@/lib/channels/origem-do-negocio";
import { getAdapter } from "@/lib/channels";
import { TELEGRAM_SECRET_HEADER } from "@/lib/channels/bot/webhook";

const SECRET = "b".repeat(64);
const RAW = JSON.stringify({ update_id: 1 });

function headers(over: Record<string, string> = {}): Headers {
  return new Headers(over);
}

describe("capability do Telegram", () => {
  it("the matrix knows the provider — without this the channel does not appear anywhere", () => {
    expect(() => capabilitiesOf("telegram")).not.toThrow();
    const cap = capabilitiesOf("telegram");
    expect(cap.groups).toBe("none");


    expect(cap.freeformOutsideWindow).toBe(true);

    expect(cap.costPerMessage).toBe(false);

    expect(cap.minIntervalMs).toBe(1000);

    expect(cap.phonebook).toBe(false);
  });

  it("is in MESSAGE_PROVIDERS and OUT of PHONE_PROVIDERS", () => {
    expect(PROVIDERS_DE_MENSAGEM).toContain("telegram");
    expect(PROVIDERS_DE_TELEFONE).not.toContain("telegram");
    expect(transportaMensagem("telegram")).toBe(true);
  });

  it("the adapter is registered — provider in the matrix and without an adapter it is a dead channel", () => {
    const adapter = getAdapter("telegram");
    expect(adapter.provider).toBe("telegram");
  });

  it("the conversation channel exists in the list derived from the catalog", () => {
    expect(CANAIS_DE_CONVERSA).toContain("telegram");
  });

  it("the origin of the business is its own — otherwise every bot lead counts as WhatsApp", () => {
    const origin = origemDoNegocioPeloCanal("telegram");
    expect(origin.source).toBe("telegram");
    expect(origin.rotulo).toBe("Telegram");
  });
});

describe("webhook gateway", () => {
  it("accept the provider", () => {
    expect(acceptsInboundWebhook("telegram")).toBe(true);
  });

  it("authenticates by `secret_token` in the header, not by HMAC in the body", () => {
    expect(
      verifyInboundWebhookSignature(
        "telegram",
        RAW,
        headers({ [TELEGRAM_SECRET_HEADER]: SECRET }),
        SECRET,
      ),
    ).toBe(true);
  });

  it("identical body with the wrong secret DOES NOT pass", () => {
    expect(
      verifyInboundWebhookSignature(
        "telegram",
        RAW,
        headers({ [TELEGRAM_SECRET_HEADER]: "c".repeat(64) }),
        SECRET,
      ),
    ).toBe(false);
  });

  it("without the header, it doesn't pass — the URL alone is not a credential", () => {
    expect(verifyInboundWebhookSignature("telegram", RAW, headers(), SECRET)).toBe(false);
  });

  it("session without recorded secret (decryption returned null): fail-closed", () => {
    expect(
      verifyInboundWebhookSignature("telegram", RAW, headers({ [TELEGRAM_SECRET_HEADER]: SECRET }), null),
    ).toBe(false);
  });

  it("subscribing to ANOTHER channel does not authorize Telegram", () => {


    expect(
      verifyInboundWebhookSignature("telegram", RAW, headers({ "x-zernio-signature": "deadbeef" }), SECRET),
    ).toBe(false);
  });

  it("provider outside the list continues to be refused (fail-closed)", () => {
    expect(acceptsInboundWebhook("canal_inexistente")).toBe(false);
  });
});
