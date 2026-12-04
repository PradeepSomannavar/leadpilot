import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  role: vi.fn(),
  support: vi.fn(),
  audit: vi.fn(),
  find: vi.fn(),
  save: vi.fn(),
  saveSecret: vi.fn(),
  validate: vi.fn(),
  encrypt: vi.fn(),
  decrypt: vi.fn(),
  ligado: vi.fn(),
}));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.role }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: h.support }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/webhooks/secrets", () => ({ encryptWebhookSecret: h.encrypt, decryptWebhookSecret: h.decrypt }));
vi.mock("@/lib/channels/graph-parceiro/session", () => ({
  findGraphPartnerSession: h.find,
  saveGraphPartnerSession: h.save,
  saveGraphPartnerSigningSecret: h.saveSecret,
}));
vi.mock("@/lib/channels/graph-parceiro/credentials", () => ({
  graphPartnerChannelEnabled: h.ligado,
  GRAPH_PARTNER_LABEL: "Parceiro",
}));
vi.mock("@/lib/channels/graph-parceiro/validate-credentials", () => ({
  validateGraphPartnerCredentials: h.validate,
}));

import { GET, PATCH, POST } from "./route";

const URL_ = "https://crm.test/api/v1/channels/graph-partner";
const req = (method: string, body?: unknown) =>
  new NextRequest(URL_, { method, body: body === undefined ? undefined : JSON.stringify(body) });

const SESSION = {
  id: "sess-1",
  phoneNumberId: "PN",
  wabaId: "WABA",
  displayName: "Store",
  phoneNumber: "+5531",
  status: "WORKING",
  webhookPathToken: "tok123456789",
  hasToken: true,
  webhookSecretEncrypted: "cifrado",
  archivedAt: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  h.role.mockResolvedValue({ ok: true, org: { orgId: "org-confiavel" }, user: { id: "admin", idioma: "pt-BR" } });
  h.support.mockResolvedValue(null);
  h.encrypt.mockImplementation(async (_: unknown, v: string) => `enc(${v})`);
  h.decrypt.mockResolvedValue("whsec_do_painel_123456");
  h.find.mockResolvedValue(SESSION);
  h.save.mockResolvedValue({ error: null, channelSessionId: "sess-1" });
  h.saveSecret.mockResolvedValue({ error: null });
});

describe("disabled by default", () => {
  it("all three return 404 without even checking the role", async () => {
    // The switch itself (only `true` enables it) is proven in
    // the test for the channel being "disabled by default" in `tests/unit/`; here, the route respects it.
    h.ligado.mockReturnValue(false);
    for (const r of [await GET(req("GET")), await POST(req("POST", { token: "x".repeat(30) })), await PATCH(req("PATCH", { signing_secret: "whsec_1234567890abcdef" }))]) {
      expect(r.status).toBe(404);
    }
    expect(h.role).not.toHaveBeenCalled();
    expect(h.find).not.toHaveBeenCalled();
    expect(h.save).not.toHaveBeenCalled();
  });
});

describe("enabled", () => {
  beforeEach(() => {
    h.ligado.mockReturnValue(true);
  });

  it("GET requires admin and says credentials exist, never what they are", async () => {
    const r = await GET(req("GET"));
    expect(r.status).toBe(200);
    expect(h.role).toHaveBeenCalledWith("admin", expect.anything());
    const text = JSON.stringify(await r.json());
    expect(text).not.toContain("whsec_do_painel");
    expect(text).not.toContain("cifrado");
    const { data } = JSON.parse(text);
    expect(data).toMatchObject({ connected: true, has_token: true, has_signing_secret: true });
    expect(data.webhook_url).toMatch(/\/api\/v1\/webhooks\/channel\/tok123456789$/);
    expect(h.find).toHaveBeenCalledWith({}, "org-confiavel");
  });

  it("GET with the connection's temporary secret says it still does NOT receive", async () => {
    h.decrypt.mockResolvedValue("a".repeat(64));
    const { data } = await (await GET(req("GET"))).json();
    expect(data.has_signing_secret).toBe(false);
  });

  it("POST validates BEFORE saving: a rejected token saves nothing", async () => {
    h.validate.mockResolvedValue({ ok: false, motivo: "Token recusado." });
    const r = await POST(req("POST", { token: "x".repeat(30) }));
    expect(r.status).toBe(422);
    expect(h.save).not.toHaveBeenCalled();
  });

  it("POST saves to the SESSION organization and the temporary secret is never the dashboard one", async () => {
    h.find.mockResolvedValue(null);
    h.validate.mockResolvedValue({ ok: true, phoneNumberId: "PN", wabaId: "WABA", displayPhoneNumber: "5531", verifiedName: "Store" });
    const r = await POST(req("POST", { token: "sk_live_" + "x".repeat(30), organization_id: "org-do-corpo" }));
    expect(r.status).toBe(200);
    const saved = h.save.mock.calls[0]![1];
    expect(saved.organizationId).toBe("org-confiavel");
    expect(saved.segredoProvisorioCifrado).not.toContain("whsec_");
    expect(JSON.stringify(await r.json())).not.toContain("sk_live_");
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "channel.connected" }));
  });

  it("PATCH only accepts the dashboard secret and only with the number already connected", async () => {
    expect((await PATCH(req("PATCH", { signing_secret: "a".repeat(40) }))).status).toBe(422);
    h.find.mockResolvedValue(null);
    expect((await PATCH(req("PATCH", { signing_secret: "whsec_1234567890abcdef" }))).status).toBe(409);
    h.find.mockResolvedValue(SESSION);
    expect((await PATCH(req("PATCH", { signing_secret: "whsec_1234567890abcdef" }))).status).toBe(200);
    expect(h.saveSecret).toHaveBeenCalledWith({}, {
      organizationId: "org-confiavel",
      channelSessionId: "sess-1",
      secretEncrypted: "enc(whsec_1234567890abcdef)",
    });
  });
});

describe("plan number limit", () => {
  it("⭐ channel trigger refused: 409 plan_limit_reached with the number, and nothing is audited", async () => {
    h.ligado.mockReturnValue(true);
    h.find.mockResolvedValue(null);
    h.validate.mockResolvedValue({ ok: true, phoneNumberId: "PN", wabaId: "WABA", displayPhoneNumber: "5531", verifiedName: "Store" });
    // `saveGraphPartnerSession` returns only `error.message` — the translation reads the message.
    h.save.mockResolvedValue({ error: "limite_do_plano:canais:2", channelSessionId: null });
    const r = await POST(req("POST", { token: "x".repeat(30) }));
    const body = await r.json();
    expect(r.status).toBe(409);
    expect(body.error.code).toBe("plan_limit_reached");
    expect(body.error.message).toContain("Your plan allows 2 connected numbers.");
    expect(h.audit).not.toHaveBeenCalled();
  });
});
