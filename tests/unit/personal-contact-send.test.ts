import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";
import type { SendMessageInput } from "@/lib/schemas";
import { createHandlerDouble } from "@/tests/helpers/duble-do-handler";

const ROOT = process.cwd();
const source = (...parts: string[]) => fs.readFileSync(path.join(ROOT, ...parts), "utf8");
const withoutComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const ORG = "11111111-1111-4111-8111-111111111111";
const CONV = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const SESSION = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

function conversation(personal: boolean) {
  return {
    id: CONV,
    organization_id: ORG,
    contact_id: CONTACT,
    channel_session_id: SESSION,
    is_group: false,
    group_chat_id: null,
    bot_silenced_until: null,
    provider_conversation_id: null,
    last_inbound_at: new Date().toISOString(),
    contacts: {
      phone_number: "+5511999999999",
      wa_identity: null,
      wa_lid: null,
      is_blocked: false,
      is_personal: personal,
    },
    channel_sessions: { provider: "zernio", status: "WORKING", archived_at: null },
  };
}

const text = (): SendMessageInput =>
  ({ conversation_id: CONV, type: "text", body: "oi" }) as SendMessageInput;

async function errorSend(actor: HandlerCtx["actor"], personal: boolean) {
  const { supabase } = createHandlerDouble({ conversation: conversation(personal) });
  const ctx: HandlerCtx = { organization_id: ORG, actor, requestId: "req-1" };
  return sendMessageHandler(supabase, ctx, text()).catch((e: unknown) => e);
}

describe("sending to personnel is refused on all paper (criterion 7)", () => {
  it("attendant gets 403", async () => {
    const err = await errorSend({ type: "user", id: USER }, true);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
  });

  it("token integration takes 403 (without going through the 24h window)", async () => {
    const err = await errorSend({ type: "api_token", id: "tok-1" }, true);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
  });

  it("AI agent gets 403", async () => {
    const err = await errorSend({ type: "ai_agent", id: "ag-1", role: "agent" }, true);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(403);
  });

  it("the message says personal, without leaking contact details", async () => {
    const err = (await errorSend({ type: "user", id: USER }, true)) as ApiError;
    expect(err.message).toMatch(/Personal/i);
    expect(err.message).not.toMatch(/5511999999999/);
  });

  it("normal contact is not affected by the veto (goes to the channel)", async () => {


    const err = await errorSend({ type: "user", id: USER }, false).catch((e: unknown) => e);
    if (err instanceof ApiError) expect(err.status).not.toBe(403);
  });
});

describe("card and meeting also veto", () => {
  it("the card branch rereads the contact with is_personal and refuses", () => {
    const src = withoutComments(source("app", "api", "v1", "messages", "_handler.ts"));
    expect(src).toMatch(/is_anonymized,\s*is_blocked,\s*is_personal/);
    expect(src).toMatch(/row\.is_personal === true/);
  });

  it("readStopFlags vetoes people in both branches (including meetings)", () => {
    const src = withoutComments(
      source("lib", "agent-engine", "guardrails", "before-send.ts"),
    );
    expect(src).toMatch(/is_blocked or is_personal/);
    expect(src).toMatch(/is_blocked or force_human or is_personal/);
  });
});
