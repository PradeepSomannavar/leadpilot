import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/v1/webhooks/cadencia-pixel/[token]/route";
const m = vi.hoisted(() => ({ ligado: vi.fn(), verificar: vi.fn(), rpc: vi.fn(), eq: vi.fn(), consentimento: false, limite: vi.fn(), falha: vi.fn() }));
vi.mock("@/lib/cadencias/modulo", () => ({ cadenciasLigadas: m.ligado }));
vi.mock("@/lib/cadencias/token", () => ({ verifyCadenciaLink: m.verificar }));
vi.mock("@/lib/auth/rate-limit", () => ({ tokenFailureLimited: m.limite, registrarFalhaDeToken: m.falha }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => {
  const q = { select: () => q, eq: (field: string, value: string) => { m.eq(field, value); return q; }, maybeSingle: async () => ({ data: { id: "inscricao", rastreio_consentido: m.consentimento }, error: null }) };
  return { from: () => q, rpc: m.rpc };
} }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn() } }));
const payload = { enrollment_id: "inscricao", organization_id: "empresa", cadence_id: "cadencia", lead_id: "negocio", passo_id: "email-1" };
const open = () => GET({} as NextRequest, { params: Promise.resolve({ token: "token-sintetico" }) });
beforeEach(() => { vi.clearAllMocks(); m.ligado.mockResolvedValue(true); m.verificar.mockReturnValue(payload); m.rpc.mockResolvedValue({ error: null }); m.limite.mockResolvedValue(false); m.consentimento = false; });
describe("pixel effects require current consent and module state", () => {
  it("without authorization, returns an image without recording an opening", async () => {
    const res = await open(); expect(res.headers.get("content-type")).toBe("image/gif"); expect(m.rpc).not.toHaveBeenCalled();
    expect(m.eq).toHaveBeenCalledWith("organization_id", "empresa");
  });
  it("disabled module queries no enrollment and calls no RPC", async () => {
    m.ligado.mockResolvedValue(false); await open(); expect(m.eq).not.toHaveBeenCalled(); expect(m.rpc).not.toHaveBeenCalled();
  });
  it("authorized requests pass signed organization and step to the atomic RPC", async () => {
    m.consentimento = true; await open(); expect(m.verificar).toHaveBeenCalledWith("token-sintetico", "abertura");
    expect(m.rpc).toHaveBeenCalledWith("fn_cadencia_registrar_abertura", { p_enrollment_id: "inscricao", p_organization_id: "empresa", p_passo_id: "email-1" });
  });
  it("invalid tokens debit the canonical rate limit without business effects", async () => {
    m.verificar.mockReturnValue(null); await open(); expect(m.falha).toHaveBeenCalledWith("token-sintetico"); expect(m.rpc).not.toHaveBeenCalled();
  });
});
