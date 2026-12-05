import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const enabled = vi.fn<(db: unknown, module: string) => Promise<boolean>>();
const start = vi.fn();
const process = vi.fn();

vi.mock("@/lib/instalacao/modulos", () => ({ isModuleEnabled: (db: unknown, m: string) => enabled(db, m) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/mcp/servidor-externo/do-agente/retorno", () => ({
  iniciarAutorizacao: (...a: unknown[]) => start(...a),
  processarRetorno: (...a: unknown[]) => process(...a),
  paginaDoDesfecho: () => "<html></html>",
}));

import { GET as callback } from "@/app/api/v1/mcp-oauth/callback/[servidor]/route";
import { GET as inicio } from "@/app/api/v1/mcp-oauth/iniciar/[state]/route";

const STATE = "a".repeat(43);
const SERVER = "5e5e5e5e-0000-4000-8000-000000000001";

function callStart() {
  return inicio(new NextRequest(`http://localhost/api/v1/mcp-oauth/iniciar/${STATE}`), {
    params: Promise.resolve({ state: STATE }),
  });
}
function callCallback() {
  return callback(new NextRequest(`http://localhost/api/v1/mcp-oauth/callback/${SERVER}?state=${STATE}&code=c&iss=https%3A%2F%2Fas.example`), {
    params: Promise.resolve({ servidor: SERVER }),
  });
}

beforeEach(() => {
  enabled.mockReset();
  start.mockReset();
  process.mockReset();
});

describe("mcp_por_agente module turned off", () => {
  it("both routes respond 404 and do not read the state", async () => {
    enabled.mockResolvedValue(false);
    expect((await callStart()).status).toBe(404);
    expect((await callCallback()).status).toBe(404);
    expect(start).not.toHaveBeenCalled();
    expect(process).not.toHaveBeenCalled();
    expect(enabled.mock.calls.map((c) => c[1])).toEqual(["mcp_por_agente", "mcp_por_agente"]);
  });
});

describe("control: module on", () => {
  it("the routes reach the flow", async () => {
    enabled.mockResolvedValue(true);
    start.mockResolvedValue({ ok: true, destino: "https://as.example/authorize" });
    process.mockResolvedValue("autorizado");
    const r = await callStart();
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("https://as.example/authorize");
    expect((await callCallback()).status).toBe(200);
    expect(start).toHaveBeenCalledTimes(1);
    expect(process).toHaveBeenCalledTimes(1);

    expect(process.mock.calls[0]![1]).toMatchObject({ servidor: SERVER, iss: "https://as.example", state: STATE });
  });
});
