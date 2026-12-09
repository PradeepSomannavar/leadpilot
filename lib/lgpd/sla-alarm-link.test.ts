import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => ({ html: "", text: "" }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/email/roteador", () => ({
  sendEmail: vi.fn(async (e: { html: string; text: string }) => {
    sent.html = e.html;
    sent.text = e.text;
    return { ok: true };
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.test" } }));
vi.mock("@/lib/installation/config", () => ({ installationValue: async () => ({ valor: "" }) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ error: null }) }),
}));

import { triggerSlaAlarm } from "./sla-alarm";
import type { LgpdRequest } from "./types";

const ID = "22222222-2222-4222-8222-222222222222";
const request = {
  id: ID,
  organization_id: "00000000-0000-4000-8000-00000000000b",
  request_type: "data_request",
  status: "pending",
  attempts: 0,
  received_at: "2026-09-20T12:00:00.000Z",
  due_at: "2026-09-27T12:00:00.000Z",
  request_payload: {},
} as unknown as LgpdRequest;

async function raiseAlarm() {
  await triggerSlaAlarm({
    request: request,
    threshold: "data_request_d5",
    organizationDpoEmail: "dpo@empresa.test",
    organizationName: "Empresa B",
    marca: { nome: "CRM", accent: "#000000", accentFg: "#ffffff" } as never,
    country: null,
  });
}

beforeEach(() => {
  sent.html = "";
  sent.text = "";
});

describe("sla-alarm: email link opens request", () => {
  it("link is neutral entry, neither /app nor hub: click decides", async () => {
    await raiseAlarm();
    expect(sent.html).toContain(`href="https://crm.test/lgpd/pedido/${ID}"`);
    expect(sent.text).toContain(`https://crm.test/lgpd/pedido/${ID}`);
    expect(sent.text).not.toContain("/app/lgpd/requests/");
    expect(sent.text).not.toContain("/account-suspended");
  });
});
