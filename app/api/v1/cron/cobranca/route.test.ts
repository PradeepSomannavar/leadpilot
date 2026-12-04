import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ autorizado: true, ligada: true, rodada: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/auth/cron-auth", () => ({ authorizeCron: () => h.autorizado }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => h.ligada }));
vi.mock("@/lib/cobranca/rodada", () => ({ rodadaDaCobranca: h.rodada }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));

import { GET } from "./route";

const EMPTY_SUMMARY = { relidas: 0, falhas: 0, avisos: 0, suspensas: 0, reativadas: 0, canceladas: 0, avisosDeIa: 0 };
const callCron = () => GET(new NextRequest("http://localhost/api/v1/cron/cobranca"));

beforeEach(() => {
  vi.clearAllMocks();
  h.autorizado = true;
  h.ligada = true;
  h.rodada.mockResolvedValue(EMPTY_SUMMARY);
});

describe("billing cron", () => {
  it("without the cron secret: 403 (the shape of cron routes) and nothing runs", async () => {
    h.autorizado = false;
    expect((await callCron()).status).toBe(403);
    expect(h.rodada).not.toHaveBeenCalled();
  });

  it("switch off: leaves without running and without auditing", async () => {
    h.ligada = false;
    const res = await callCron();
    expect((await res.json()).data).toEqual({ pulado: "modulo_desligado" });
    expect(h.rodada).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("⭐ a run with an effect: one cobranca.rodada row with the counts", async () => {
    h.rodada.mockResolvedValue({ ...EMPTY_SUMMARY, relidas: 3, suspensas: 1 });
    await callCron();
    expect(h.audit).toHaveBeenCalledOnce();
    expect(h.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "cobranca.rodada", metadata: { ...EMPTY_SUMMARY, relidas: 3, suspensas: 1 } }));
  });

  it("an empty run (or one with only failed reads) does not audit", async () => {
    await callCron();
    h.rodada.mockResolvedValue({ ...EMPTY_SUMMARY, falhas: 2 });
    await callCron();
    expect(h.audit).not.toHaveBeenCalled();
  });
});
