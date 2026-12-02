import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

const SESSION = { id: "sess-1", organizationId: "org-1", wabaId: "2434045433735175" };
const APP_SECRET = "app-secret-de-teste";

const sends = vi.hoisted(() => ({
  reacoes: [] as unknown[],
  recebidas: [] as unknown[],
}));

vi.mock("@/lib/channels/meta/session", () => ({
  metaSessionByWebhookToken: async () => SESSION,
}));

vi.mock("@/lib/channels/meta/ingest", async (importOriginal) => {
  const original = (await importOriginal()) as Record<string, unknown>;
  return {
    ...original,
    ingestMetaInbound: async (admin: unknown, e: unknown) => {
      sends.recebidas.push(e);
      return { status: "ingested" };
    },
    ingestMetaReaction: async (admin: unknown, e: unknown) => {
      sends.reacoes.push(e);
      return { status: "ingested", messageId: "reacao-1", conversationId: "conversa-1" };
    },
  };
});

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      update: () => ({
        eq: () => ({ eq: () => ({ eq: () => ({ eq: async () => ({}) }) }) }),
      }),
    }),
  }),
}));

import { parseMetaWebhook } from "@/lib/channels/meta/webhook";
import { POST } from "@/app/api/v1/webhooks/meta/[token]/route";

const CHAT = "5511999999999";
const TARGET = "wamid.HBgLMTQxMjU1NTA4MjkVAgASGBQzQUNCNjk5RDUwNUZGMUZEM0VBRAA=";

/** Payload in the format documented in webhooks/reference/messages/reaction. */
function envelopeOfReaction(reaction: Record<string, unknown> | undefined) {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: SESSION.wabaId,
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "phone-1" },
              contacts: [{ wa_id: CHAT, profile: { name: "Client" } }],
              messages: [
                {
                  id: "wamid.REACAO",
                  from: CHAT,
                  timestamp: "1760000000",
                  type: "reaction",
                  ...(reaction === undefined ? {} : { reaction }),
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function order(body: unknown) {
  const raw = JSON.stringify(body);
  return {
    text: async () => raw,
    headers: new Headers({
      "x-hub-signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(raw, "utf8").digest("hex")}`,
    }),
  } as never;
}

const ctx = { params: Promise.resolve({ token: "token-de-teste" }) } as never;

describe("normalizer reads reaction.emoji and reaction.message_id (#2797)", () => {
  it("becomes an OWN reaction event, with the target and the emoji", () => {
    const events = parseMetaWebhook(envelopeOfReaction({ message_id: TARGET, emoji: "👍" }));

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      kind: "reaction",
      wabaId: SESSION.wabaId,
      phoneNumberId: "phone-1",
      externalId: "wamid.REACAO",
      from: CHAT,
      emoji: "👍",
      targetExternalId: TARGET,
    });
    expect(events[0]).not.toHaveProperty("text");
  });

  it("REMOVED reaction comes without `emoji`: the event continues to be born, with null emoji", () => {


    const events = parseMetaWebhook(envelopeOfReaction({ message_id: TARGET }));

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "reaction", emoji: null, targetExternalId: TARGET });
  });

  it("reaction without `message_id` does not become an event — never a blind line", () => {
    expect(parseMetaWebhook(envelopeOfReaction({ emoji: "👍" }))).toEqual([]);
    expect(parseMetaWebhook(envelopeOfReaction(undefined))).toEqual([]);
  });

  it("normal message continues to become inbound_message — nothing on the previous side has changed", () => {
    const events = parseMetaWebhook({
      object: "whatsapp_business_account",
      entry: [
        {
          id: SESSION.wabaId,
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "phone-1" },
                contacts: [{ wa_id: CHAT, profile: { name: "Client" } }],
                messages: [
                  {
                    id: "wamid.NORMAL",
                    from: CHAT,
                    timestamp: "1760000000",
                    type: "text",
                    text: { body: "quanto custa?" },
                  },
                ],
              },
            },
          ],
        },
      ],
    } as never);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "inbound_message", type: "text", text: "quanto custa?" });
  });
});

describe("route delivers reaction to RIGHT intake (#2797)", () => {
  it("payload signed with reaction: goes through ingestMetaReaction and NEVER through ingestMetaInbound", async () => {
    vi.stubEnv("META_APP_SECRET", APP_SECRET);
    sends.reacoes.length = 0;
    sends.recebidas.length = 0;

    const response = await POST(order(envelopeOfReaction({ message_id: TARGET, emoji: "👍" })), ctx);

    expect(response.status).toBe(200);
    expect(sends.recebidas, "a reação entrou pelo caminho que carimba a conversa").toEqual([]);
    expect(sends.reacoes).toHaveLength(1);
    expect(sends.reacoes[0]).toMatchObject({ kind: "reaction", emoji: "👍", targetExternalId: TARGET });
    vi.unstubAllEnvs();
  });
});
