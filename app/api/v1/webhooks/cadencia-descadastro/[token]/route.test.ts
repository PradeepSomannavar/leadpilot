import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { signCadenciaLink } from "@/lib/cadencias/token";
import { GET, HEAD, POST } from "./route";

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), falha: vi.fn(), limitado: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/auth/rate-limit", () => ({ tokenFailureLimited: mocks.limitado, registrarFalhaDeToken: mocks.falha }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn() } }));

const recipient = { destinatario_id: "00000000-0000-4000-8000-000000000001" };
const ORG = "00000000-0000-4000-8000-000000000002";
const open = {
  enrollment_id: "00000000-0000-4000-8000-000000000005",
  organization_id: ORG,
  cadence_id: "00000000-0000-4000-8000-000000000003",
  lead_id: "00000000-0000-4000-8000-000000000004",
  passo_id: "email-1",
};
const recorded = (suppressedNow: boolean, enrollmentsStopped: number) => ({ data: { organization_id: ORG, suprimido_agora: suppressedNow, inscricoes_paradas: enrollmentsStopped }, error: null });
const req = {} as NextRequest;
const ctx = (token: string) => ({ params: Promise.resolve({ token }) });

beforeEach(() => {
  vi.stubEnv("INTERNAL_SECRET", "segredo-sintetico-da-prova-cadencias");
  mocks.rpc.mockReset().mockResolvedValue(recorded(true, 1));
  mocks.falha.mockReset();
  mocks.audit.mockReset().mockResolvedValue(undefined);
  mocks.limitado.mockReset().mockResolvedValue(false);
});
afterEach(() => vi.unstubAllEnvs());

describe("unsubscribe: only the POST changes state", () => {
  it("GET shows the confirm button, without calling the RPC and without enrollment data", async () => {
    const token = signCadenciaLink(recipient, "descadastro");
    const r = await GET(req, ctx(token));
    const html = await r.text();
    expect(r.status).toBe(200);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(html).toMatch(/<form method="post">/);
    expect(html).toContain("Confirmar descadastro");
    expect(html).not.toContain(token);
    expect(html).not.toContain(recipient.destinatario_id);
  });
  it("HEAD is explicit, empty and does not call the RPC", async () => {
    const r = await HEAD();
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("");
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("POST without a cookie unsubscribes through the token's recipient, and only through it", async () => {
    const r = await POST(req, ctx(signCadenciaLink(recipient, "descadastro")));
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("<p>You'll no longer receive these emails.");
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("fn_cadencia_descadastrar", { p_destinatario_id: recipient.destinatario_id });
  });
  it("POST with the pixel's token, or with the body swapped under the signature, is refused and counts a failure", async () => {
    const signature = signCadenciaLink(recipient, "descadastro").split(".")[1];
    const other = Buffer.from(JSON.stringify({ destinatario_id: "00000000-0000-4000-8000-000000000009", finalidade: "descadastro" })).toString("base64url");
    for (const token of [signCadenciaLink(open, "abertura"), `${other}.${signature}`]) {
      expect((await POST(req, ctx(token))).status).toBe(400);
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.falha).toHaveBeenCalledTimes(2);
  });
  it("GET with an invalid token does not offer the button", async () => {
    const r = await GET(req, ctx("nao.vale"));
    expect(await r.text()).not.toContain("<form");
    expect(mocks.falha).toHaveBeenCalledTimes(1);
  });
  it("a write failure does not claim it left: 503 so the provider tries again", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "sintetico" } });
    const r = await POST(req, ctx(signCadenciaLink(recipient, "descadastro")));
    expect(r.status).toBe(503);
    expect(await r.text()).not.toContain("não vai mais receber");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("a recipient that no longer exists (the RPC returns null) does not claim it left", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: null });
    const r = await POST(req, ctx(signCadenciaLink(recipient, "descadastro")));
    expect(r.status).toBe(404);
    expect(await r.text()).not.toContain("não vai mais receber");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe("unsubscribe: audit", () => {
  it("the POST that stops enrollments records an lgpd.consent_changed row, in the recipient's company, without personal data", async () => {
    mocks.rpc.mockResolvedValue(recorded(true, 2));
    await POST(req, ctx(signCadenciaLink(recipient, "descadastro")));
    expect(mocks.audit).toHaveBeenCalledTimes(1);
    const row = mocks.audit.mock.calls[0]?.[0];
    expect(row).toEqual({
      action: "lgpd.consent_changed",
      organizationId: ORG,
      resourceType: "email_cadence_recipient",
      resourceId: recipient.destinatario_id,
      bypassedRls: true,
      metadata: { canal: "email_cadencia", consentimento: "revogado", origem: "link_descadastro", inscricoes_paradas: 2 },
    });
    expect(row).not.toHaveProperty("ip");
    expect(row).not.toHaveProperty("userAgent");
  });
  it("a new suppression with no enrollment to stop (deal already deleted) also audits", async () => {
    mocks.rpc.mockResolvedValue(recorded(true, 0));
    const r = await POST(req, ctx(signCadenciaLink(recipient, "descadastro")));
    expect(r.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });
  it("the repeated POST (nothing changed) answers the same and does not record a second row", async () => {
    mocks.rpc.mockResolvedValue(recorded(false, 0));
    const r = await POST(req, ctx(signCadenciaLink(recipient, "descadastro")));
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("<p>You'll no longer receive these emails.");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});
