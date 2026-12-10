import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { CONVERSATION_CHANNELS, isConversationChannel } from "@/lib/channels/conversation-channels";
import { SOCIAL_NETWORKS } from "@/lib/channels/social/catalog";

const ROOT = path.resolve(__dirname, "../..");

function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((row) => !row.trim().startsWith("//"))
    .join("\n");
}

describe("channel vocabulary is derived, not copied", () => {
  it("every network with `inbox: true` is in CHAT_CHANNELS", () => {
    for (const network of SOCIAL_NETWORKS.filter((r) => r.inbox)) {
      expect(
        (CONVERSATION_CHANNELS as readonly string[]).includes(network.id),
        `${network.id} tem inbox no catálogo e não é canal de conversa`,
      ).toBe(true);
    }
  });

  const HOMONYM_BOT_NATIVE = new Set(["telegram"]);

  it("no SEM inbox network made the list", () => {
    for (const network of SOCIAL_NETWORKS.filter((r) => !r.inbox && !HOMONYM_BOT_NATIVE.has(r.id))) {
      expect(
        (CONVERSATION_CHANNELS as readonly string[]).includes(network.id),
        `${network.id} não tem inbox e mesmo assim é canal de conversa`,
      ).toBe(false);
    }
  });

  it("`whatsapp` is there — it's the member that doesn't come from the social catalog", () => {
    expect(CONVERSATION_CHANNELS).toContain("whatsapp");
  });

  it("the list is DERIVED from the catalogue, not handwritten", () => {


    const source = fs.readFileSync(path.join(ROOT, "lib/channels/conversation-channels.ts"), "utf8");
    expect(withoutComments(source)).toMatch(/SOCIAL_NETWORKS\.filter\(/);
    expect(
      /"instagram"|"facebook"/.test(withoutComments(source)),
      "a lista voltou a transcrever os nomes das redes em vez de derivá-los",
    ).toBe(false);
  });
});

describe("ingestion refuses network that the bank does not know", () => {
  const ingest = fs.readFileSync(path.join(ROOT, "lib/channels/zernio/ingest.ts"), "utf8");

  it("the TWO points that record the channel pass through the guard", () => {
    const recordings = ingest.match(/\.update\(\{ channel: input\.socialMessage\.platform \}\)/g) ?? [];
    const guards = ingest.match(/!isConversationChannel\(input\.socialMessage\.platform\)/g) ?? [];
    expect(recordings.length).toBeGreaterThan(0);
    expect(guards.length).toBe(recordings.length);
  });

  it("the refusal LEAVES A TRACE, with the name of the network and what is missing", () => {


    expect(ingest).toMatch(/logger\.error\("zernio: rede sem canal correspondente no banco/);
    expect(ingest).toMatch(/platform: input\.socialMessage\.platform/);
    expect(ingest).toMatch(/falta o valor no CHECK de conversations\.channel/);
  });
});

describe("the guard function", () => {
  it("accept what the bank accepts and refuse the rest", () => {
    expect(isConversationChannel("whatsapp")).toBe(true);
    expect(isConversationChannel("instagram")).toBe(true);

    expect(isConversationChannel("linkedin")).toBe(false);
    expect(isConversationChannel("rede-que-nao-existe")).toBe(false);
    expect(isConversationChannel(null)).toBe(false);
    expect(isConversationChannel(undefined)).toBe(false);
  });
});
