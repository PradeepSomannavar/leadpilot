import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { socialMessageId } from "@/lib/channels/social/catalog";
import { parseSocialMessage } from "@/lib/channels/social/parser";

const ROOT = path.resolve(__dirname, "../..");
const ACCOUNT = "652f1a2b3c4d5e6f70819293";


function idDoSend(messageIdDoProvider: string): string {
  return socialMessageId(ACCOUNT, messageIdDoProvider);
}


function idEcho(payload: unknown): string | null {


  const parsed = parseSocialMessage(payload, ACCOUNT, "instagram");
  return parsed?.externalId ?? null;
}

function echoOf(fields: { id?: string; platformMessageId?: string | null }) {
  return {
    event: "message.sent",
    account: { id: ACCOUNT, platform: "instagram" },
    message: {
      id: fields.id ?? "MSG-123",
      platformMessageId: fields.platformMessageId ?? null,
      conversationId: "conversa-1",
      platform: "instagram",
      direction: "outgoing",
      text: "oi",
      attachments: [],
    },
    conversation: { participantId: "pessoa-1" },
  };
}

describe("round trip: what the send writes is what the echo looks for", () => {
  it("CONTROL: the parser accepts the payload — without this, everything below measures `null`", () => {


    expect(idEcho(echoOf({ id: "MSG-123" }))).not.toBeNull();
  });

  it("the provider returning the same id on both sides: CASAM", () => {

    const sent = idDoSend("MSG-123");
    const ecoado = idEcho(echoOf({ id: "MSG-123" }));
    expect(ecoado).toBe(sent);
  });

  it("the webhook PREFERS `platformMessageId` — and that's where the divergence comes in", () => {


    const sent = idDoSend("MSG-123");
    const ecoado = idEcho(echoOf({ id: "MSG-123", platformMessageId: "PLAT-999" }));
    expect(ecoado).not.toBe(sent);
    expect(ecoado).toBe(socialMessageId(ACCOUNT, "PLAT-999"));
  });

  it("both sides use the SAME format function", () => {


    const adapter = fs.readFileSync(path.join(ROOT, "lib/channels/social/adapter.ts"), "utf8");
    const parser = fs.readFileSync(path.join(ROOT, "lib/channels/social/parser.ts"), "utf8");
    expect(adapter).toMatch(/socialMessageId\(/);
    expect(parser).toMatch(/socialMessageId\(/);

    expect(adapter).not.toMatch(/`social:\$\{/);
    expect(parser).not.toMatch(/`social:\$\{/);
  });
});

describe("AI pause is the consequence, and it's nested in protection", () => {
  const ingest = fs.readFileSync(path.join(ROOT, "lib/channels/zernio/ingest.ts"), "utf8");

  it("pausing only happens INSIDE the non-duplicate branch", () => {
    const call = ingest.indexOf("await pauseAiForManualCustomerService(");
    expect(call).toBeGreaterThan(-1);
    const stores = ingest.lastIndexOf('if (inseridaNaExistente !== "duplicate") {', call);
    expect(
      stores,
      "a pausa da IA saiu de dentro do ramo que exclui mensagem duplicada",
    ).toBeGreaterThan(-1);
  });

  it("and only for social channel EXIT message", () => {
    const excerpt = ingest.slice(
      ingest.lastIndexOf("if (input.socialMessage", ingest.indexOf("await pauseAiForManualCustomerService(")),
      ingest.indexOf("await pauseAiForManualCustomerService("),
    );
    expect(excerpt).toMatch(/msg\.direction === "outbound"/);
  });
});
