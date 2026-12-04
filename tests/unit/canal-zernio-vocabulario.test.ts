import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import {
  CHANNEL_CAPABILITIES,
  CHANNEL_PROVIDER_ZERNIO,
  capabilitiesOf,
} from "@/lib/channels/capabilities";
import { getAdapter } from "@/lib/channels";
import type { OutboundEnvelope } from "@/lib/channels";
import { CHANNEL_SESSION_REF_COLUMNS, resolveSessionRef } from "@/lib/channels/session-ref";

const ZERNIO = CHANNEL_PROVIDER_ZERNIO;

describe("capabilities of the intermediated channel", () => {
  it("describes PERMITIDO, which is the official channel — whoever mediates changes the transport", () => {
    expect(capabilitiesOf(ZERNIO)).toEqual({
      freeformOutsideWindow: false,
      requiresTemplates: true,
      canManageTemplates: true,
      banRisk: false,
      minIntervalMs: 6000,
      voiceNote: "opus-only",
      groups: "limited",
      costPerMessage: true,
      alteraMensagemEnviada: false,
      podeReagir: false,
      transmissao: true,


      phonebook: false,


      statusUpdates: false,

      reportaConversao: true,
    });
  });

  it("does not inherit the channel profile via QR — what changes is the risk, and making mistakes here disables the anti-ban", () => {
    const byQr = CHANNEL_CAPABILITIES.waha;
    expect(capabilitiesOf(ZERNIO).banRisk).toBe(false);
    expect(byQr.banRisk).toBe(true);
    expect(capabilitiesOf(ZERNIO).requiresTemplates).not.toBe(byQr.requiresTemplates);
  });

  it("freeformOutsideWindow=false is MEASURED: API accepts and Meta refuses delivery", () => {
    expect(capabilitiesOf(ZERNIO).freeformOutsideWindow).toBe(false);
    expect(capabilitiesOf(ZERNIO).requiresTemplates).toBe(true);
  });

  it("voiceNote is opus-only: the provider has the flag but does NOT convert", () => {


    expect(capabilitiesOf(ZERNIO).voiceNote).toBe("opus-only");
  });
});

describe("session identifier", () => {
  it("resolves by the id of the INTERMEDIATE, not that of the Meta", () => {
    expect(resolveSessionRef({ provider: ZERNIO as "zernio", zernio_account_id: "acc_123" })).toBe(
      "acc_123",
    );
  });

  it("the column is included in the select — without it, the ref returns undefined at runtime", () => {
    expect(CHANNEL_SESSION_REF_COLUMNS).toContain("zernio_account_id");
  });

  it("each channel resolves through ITS column — none falls into the other's", () => {
    expect(resolveSessionRef({ provider: "waha", waha_session_name: "s1" })).toBe("s1");
    expect(resolveSessionRef({ provider: "meta_cloud", meta_phone_number_id: "pn1" })).toBe("pn1");
  });
});

describe("the channel has transport", () => {
  it("getAdapter returns the channel's adapter, not another's", () => {


    expect(getAdapter(ZERNIO).provider).toBe(ZERNIO);
  });

  it("error codes name the channel — the operator needs to know which one failed", () => {
    expect(getAdapter(ZERNIO).codes.sendFailed).toContain("zernio");
  });
});

describe("the envelope loads the provider thread", () => {
  it("OutboundEnvelope accepts providerConversationId and is OPTIONAL", () => {


    const withoutThread: OutboundEnvelope = {
      organizationId: "00000000-0000-4000-8000-000000000236",
      sessionRef: "s",
      to: "t",
      kind: "text",
      body: "x",
    };
    const withThread: OutboundEnvelope = { ...withoutThread, providerConversationId: "6a35" };
    expect(withoutThread.providerConversationId).toBeUndefined();
    expect(withThread.providerConversationId).toBe("6a35");
  });

  it("the handler READS the column and PASSES it to the adapter — the link that disappears without noise", () => {
    const source = readFileSync("app/api/v1/messages/_handler.ts", "utf8");
    const convSelect = /const convSelect =[\s\S]*?`([^`]+)`/.exec(source)?.[1];
    expect(convSelect, "não achei o convSelect do handler — o teste ficou cego").toBeTruthy();
    expect(convSelect, "falta a coluna no select da conversa").toContain(
      "provider_conversation_id",
    );
    const passages = [...source.matchAll(/providerConversationId:\s*c\.provider_conversation_id/g)];
    expect(
      passages.length,
      "todos os call sites (texto, mídia, modelo, contato e media_url) precisam passar",
    ).toBe(5);
  });
});

describe("bank and TypeScript speak the same vocabulary", () => {


  const baseline = readFileSync("supabase/baseline.sql", "utf8");

  it("baseline provider CHECK knows the new channel", () => {
    expect(baseline).toMatch(/channel_sessions_provider_check[\s\S]{0,300}'zernio'/);
  });

  it("ref CHECK requires new channel column", () => {
    expect(baseline).toMatch(
      /provider (?:= 'zernio'|in \('zernio', 'zernio_social'\))\s+and zernio_account_id\s+is not null/,
    );
  });

  it("CHECKs are RECREATED, not protected by duplicate_object", () => {
    expect(baseline).toContain("drop constraint if exists channel_sessions_provider_check");
    expect(baseline).toContain("drop constraint if exists channel_sessions_provider_ref_check");
  });

  it("the column is born before the CHECK that references it", () => {
    const col = baseline.indexOf("add column if not exists zernio_account_id");
    const check = baseline.search(/provider (?:= 'zernio'|in \('zernio', 'zernio_social'\))/);
    expect(col).toBeGreaterThan(-1);
    expect(col).toBeLessThan(check);
  });

  it("the versioned migration exists in the appendix — clone updates both ways", () => {
    const mig = readFileSync(
      "supabase/migrations/20260808020000_0131_canal_zernio_vocabulario.sql",
      "utf8",
    );
    expect(mig).toContain("zernio_account_id");
    expect(readFileSync("supabase/migrations/MANIFEST.md", "utf8")).toContain(
      "0131_canal_zernio_vocabulario",
    );
  });
});
