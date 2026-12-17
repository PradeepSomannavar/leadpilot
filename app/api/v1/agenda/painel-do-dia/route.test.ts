// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/calendar/daily-dashboard", () => ({ readDailyDashboard: vi.fn() }));

import { readDailyDashboard } from "@/lib/calendar/daily-dashboard";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";

import { GET } from "./route";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER = "11111111-1111-4111-8111-111111111111";

function request(url = "http://localhost/api/v1/agenda/painel-do-dia?dia=2026-11-08") {
  return new NextRequest(url);
}

describe("GET /api/v1/agenda/painel-do-dia", () => {
  beforeEach(() => {
    vi.mocked(requireRole).mockReset();
    vi.mocked(createClient).mockReset();
    vi.mocked(readDailyDashboard).mockReset();

    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Clínica", role: "viewer", timezone: "America/Sao_Paulo" },
    } as never);
    vi.mocked(createClient).mockResolvedValue({} as never);
    vi.mocked(readDailyDashboard).mockResolvedValue({
      dia: "2026-11-08",
      fuso: "America/Sao_Paulo",
      linhas: [],
      totais: { turmas: 0, reservas: 0, pessoasEsperadas: 0, confirmadas: 0, capacidade: 0, percentual: null },
      vazio: true,
      truncado: false,
    });
  });

  it("(e) returns 200 with the request ID and calls the reader with the day and ORGANIZATION timezone", async () => {
    const response = await GET(request());

    expect(response.status).toBe(200);
    expect(response.headers.get("X-Request-Id")).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );

    const responseBody = (await response.json()) as { data: { dia: string; vazio: boolean; totais: { percentual: null } } };
    expect(responseBody.data).toMatchObject({ dia: "2026-11-08", vazio: true });
    expect(responseBody.data.totais.percentual).toBeNull();

    expect(vi.mocked(readDailyDashboard)).toHaveBeenCalledWith(
      expect.anything(),
      ORG,
      "2026-11-08",
      "America/Sao_Paulo",
    );
  });

  it("without `dia`, defaults to today in the organization's timezone", async () => {
    const response = await GET(request("http://localhost/api/v1/agenda/painel-do-dia"));
    expect(response.status).toBe(200);
    const day = vi.mocked(readDailyDashboard).mock.calls[0]?.[2] ?? "";
    expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(vi.mocked(readDailyDashboard).mock.calls[0]?.[3]).toBe("America/Sao_Paulo");
  });

  it("a malformed day returns 422 and performs no query", async () => {
    const response = await GET(request("http://localhost/api/v1/agenda/painel-do-dia?dia=08/11/2026"));
    expect(response.status).toBe(422);
    const responseBody = (await response.json()) as { error: { code: string } };
    expect(responseBody.error.code).toBe("validation_failed");
    expect(vi.mocked(readDailyDashboard)).not.toHaveBeenCalled();
  });

  it("when requireRole rejects, returns its response — no second authorization check", async () => {
    const denied = new Response(JSON.stringify({ error: { code: "forbidden", message: "sem acesso" } }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
    vi.mocked(requireRole).mockResolvedValue({ ok: false, response: denied } as never);

    const response = await GET(request());
    expect(response.status).toBe(403);
    expect(vi.mocked(createClient)).not.toHaveBeenCalled();
    expect(vi.mocked(readDailyDashboard)).not.toHaveBeenCalled();
  });
});
