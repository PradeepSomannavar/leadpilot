import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/channels/graph-parceiro/session", () => ({
  sessionGraphPartnerRefs: vi.fn(async () => ({ phoneNumberId: "PN", wabaId: "WABA" })),
}));
vi.mock("@/lib/channels/meta/ingest", () => ({
  ingestMetaInbound: vi.fn(async () => ({ status: "ingested" })),
}));

import { CHANNEL_PROVIDER_DATAFY } from "@/lib/channels/capabilities";
import { graphPartnerChannelEnabled } from "@/lib/channels/graph-parceiro/credentials";
import {
  acceptsInboundWebhook,
  handleInboundWebhook,
  verifyInboundWebhookSignature,
} from "@/lib/channels/inbound";
import { ingestMetaInbound } from "@/lib/channels/meta/ingest";

const ORIGINAL = process.env.DATAFY_ENABLED;
afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.DATAFY_ENABLED;
  else process.env.DATAFY_ENABLED = ORIGINAL;
  vi.clearAllMocks();
});

const SECRET = "whsec_segredo_do_painel_123";
const TS = "1700000000";

function envelope(phoneNumberId: string, wabaId = "WABA"): string {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: wabaId,
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "5531900000000", phone_number_id: phoneNumberId },
              contacts: [{ profile: { name: "Client" }, wa_id: "5531999998888" }],
              messages: [
                { from: "5531999998888", id: `wamid.${phoneNumberId}`, timestamp: TS, type: "text", text: { body: "oi" } },
              ],
            },
          },
        ],
      },
    ],
  });
}

function assinado(body: string, secret = SECRET): Headers {
  const sig = createHmac("sha256", secret).update(`${TS}.${body}`).digest("hex");
  return new Headers({ "x-datafy-signature-256": `sha256=${sig}`, "x-datafy-timestamp": TS });
}

const session = { id: "sess-1", organization_id: "org-1", provider: CHANNEL_PROVIDER_DATAFY };

describe("the installation switch", () => {
  it("empty, missing or anything other than `true` leaves it OFF", () => {
    for (const v of [undefined, "", " ", "false", "1", "sim", "yes", "TRUE_"]) {
      expect(graphPartnerChannelEnabled(v), String(v)).toBe(false);
    }
    expect(graphPartnerChannelEnabled("true")).toBe(true);
    expect(graphPartnerChannelEnabled(" TRUE ")).toBe(true);
  });

  it("the `.env.example` delivers the channel off", () => {
    const exemplo = readFileSync(".env.example", "utf8");
    expect(exemplo).toMatch(/^DATAFY_ENABLED=$/m);
  });
});

describe("the channel input", () => {
  it("off: does not accept webhook even with a valid signature", async () => {
    process.env.DATAFY_ENABLED = "";
    const body = envelope("PN");
    expect(acceptsInboundWebhook(CHANNEL_PROVIDER_DATAFY)).toBe(false);
    expect(verifyInboundWebhookSignature(CHANNEL_PROVIDER_DATAFY, body, assinado(body), SECRET)).toBe(false);
    const r = await handleInboundWebhook({} as never, { session: session, rawBody: body, headers: assinado(body), secret: SECRET });
    expect(r.ok).toBe(false);
    expect(ingestMetaInbound).not.toHaveBeenCalled();
  });

  it("connected but WITHOUT the panel secret: refuses everything (fail-closed)", async () => {
    process.env.DATAFY_ENABLED = "true";
    const body = envelope("PN");
    const provisional = "b".repeat(64);
    const r = await handleInboundWebhook({} as never, {
      session: session,
      rawBody: body,
      headers: assinado(body, provisional),
      secret: provisional,
    });
    expect(r).toMatchObject({ ok: false, code: "unauthorized" });
    expect(ingestMetaInbound).not.toHaveBeenCalled();
  });

  it("connected and signed: join the TOKEN session, with its organization", async () => {
    process.env.DATAFY_ENABLED = "true";
    const body = envelope("PN");
    expect(verifyInboundWebhookSignature(CHANNEL_PROVIDER_DATAFY, body, assinado(body), SECRET)).toBe(true);
    const r = await handleInboundWebhook({} as never, { session: session, rawBody: body, headers: assinado(body), secret: SECRET });
    expect(r).toMatchObject({ ok: true, body: { outcomes: ["ingested"] } });
    expect(ingestMetaInbound).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ phoneNumberId: "PN" }),
      { organizationId: "org-1", channelSessionId: "sess-1" },
    );
  });

  it("event from ANOTHER number or another account does not enter the session, even if it is well signed", async () => {
    process.env.DATAFY_ENABLED = "true";
    for (const body of [envelope("OUTRO"), envelope("PN", "OUTRA_WABA")]) {
      const r = await handleInboundWebhook({} as never, { session: session, rawBody: body, headers: assinado(body), secret: SECRET });
      expect(r.ok).toBe(true);
    }
    expect(ingestMetaInbound).not.toHaveBeenCalled();
  });
});

describe("model review returns via webhook", () => {
  it("updates the mirror of THIS connection AND opens the notice in Central (#3635, slice 3)", async () => {
    process.env.DATAFY_ENABLED = "true";
    const filters: [string, unknown][] = [];
    const patches: Record<string, unknown>[] = [];
    const notices: Record<string, unknown>[] = [];
    const admin = {
      from: (table: string) => {
        const q: Record<string, unknown> = {};
        Object.assign(q, {
          update: (p: Record<string, unknown>) => {
            if (table === "meta_templates") patches.push(p);
            return q;
          },
          select: () => q,
          insert: (p: Record<string, unknown>) => {
            if (table === "agent_inbox_items") notices.push(p);
            return q;
          },
          eq: (column: string, value: unknown) => {
            if (table === "meta_templates") filters.push([column, value]);
            return q;
          },
          limit: () => q,

          maybeSingle: async () => ({ data: null, error: null }),


          then: (ok: (r: unknown) => unknown) =>
            ok({ data: table === "meta_templates" ? [{ id: "modelo-1" }] : null, error: null }),
        });
        return q;
      },
    };
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "WABA",
          changes: [
            {
              field: "message_template_status_update",
              value: { event: "APPROVED", message_template_name: "boas_vindas", message_template_language: "pt_BR" },
            },
          ],
        },
      ],
    });
    const r = await handleInboundWebhook(admin as never, { session: session, rawBody: body, headers: assinado(body), secret: SECRET });


    expect(r).toMatchObject({ ok: true, body: { outcomes: ["modelo:aviso"] } });
    expect(patches[0]).toMatchObject({ status: "APPROVED" });
    expect(filters).toEqual(
      expect.arrayContaining([
        ["organization_id", "org-1"],
        ["channel_session_id", "sess-1"],
        ["name", "boas_vindas"],
        ["language", "pt_BR"],
      ]),
    );
    expect(notices[0]).toMatchObject({
      organization_id: "org-1",
      kind: "channel_template_review_direct",
      ref_kind: "channel_session",
      ref_id: "sess-1",
    });
  });
});
