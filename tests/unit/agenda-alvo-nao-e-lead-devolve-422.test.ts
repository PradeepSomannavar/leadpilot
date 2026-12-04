import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import type { ActiveOrg, AuthUser } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";

const CONTACT = "33333333-3333-4333-8333-333333333333";

const user: AuthUser = {
  id: ANA,
  email: "ana@clinica.com.br",
  full_name: "Ana",
  avatar_url: null,
  is_platform_admin: false,
  idioma: "en" as const,
  organizations: [{ organization_id: ORG, organization_name: "Clínica", role: "agent" }],
};
const orgActive: ActiveOrg = { orgId: ORG, name: "Clínica", role: "agent" };

function db(opts: { ehLead: boolean; vinculos?: string[]; falhaAoConsultarVinculo?: string }) {
  const q = (table: string) => {
    const enc: Record<string, unknown> = {};
    const passes = () => enc;
    for (const m of ["select", "eq", "in", "order", "limit", "gte", "lt", "lte", "is", "not", "neq"]) {
      enc[m] = passes;
    }
    enc.maybeSingle = async () => ({
      data: table === "crm_leads" && opts.ehLead ? { id: CONTACT } : null,
      error: null,
    });
    enc.then = (ok: (v: unknown) => unknown) => {
      if (table === "crm_lead_links") {
        return Promise.resolve(
          ok({
            data: (opts.vinculos ?? []).map((t) => ({ target_id: t })),
            error: opts.falhaAoConsultarVinculo ? { message: opts.falhaAoConsultarVinculo } : null,
          }),
        );
      }
      if (table === "crm_leads") {
        return Promise.resolve(ok({ data: opts.ehLead ? [{ id: CONTACT }] : [], error: null }));
      }
      return Promise.resolve(ok({ data: [], error: null }));
    };
    return enc;
  };
  return { from: (t: string) => q(t) } as never;
}

function order(query = ""): NextRequest {
  return new NextRequest(`https://crm.exemplo/api/v1/agenda/agendamentos${query}`, {
    headers: { "x-request-id": "req-540" },
  });
}


async function route() {
  return (await import("@/app/api/v1/agenda/agendamentos/route")).GET;
}

function withDatabase(opts: Parameters<typeof db>[0]) {
  vi.mocked(createClient).mockResolvedValue(db(opts) as never);
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: user, org: orgActive });
});

describe("GET /api/v1/agenda/agendamentos — caller error does not turn into 500", () => {
  it("⭐ lead_id that is not a lead responds 422 (not 500) with its own code", async () => {
    withDatabase({ ehLead: false });
    const GET = await route();

    const res = await GET(order(`?lead_id=${CONTACT}`));
    const body = (await res.json()) as { error?: { code?: string; message?: string } };

    expect(res.status, "o id que não é lead é erro de QUEM CHAMA: 500 manda o cliente server-to-server abrir chamado de indisponibilidade").toBe(422);
    expect(body.error?.code).toBe("agenda_listagem_alvo_nao_e_lead");

    expect(body.error?.message ?? "").toContain("contact_id");
  });

  it("⭐ sabotage of the route cannot be avoided: a `else` that returned 500 here would make this case red", async () => {
    withDatabase({ ehLead: false });
    const GET = await route();

    const res = await GET(order(`?lead_id=${CONTACT}`));

    expect(res.status).not.toBe(500);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it("continues 422 when there is no clipping — the outcome that was already certain has not regressed", async () => {
    withDatabase({ ehLead: true });
    const GET = await route();

    const res = await GET(order());
    const body = (await res.json()) as { error?: { code?: string } };

    expect(res.status).toBe(422);
    expect(body.error?.code).toBe("agenda_listagem_sem_recorte");
  });

  it("REAL lead without link follows 200 with empty list — rejection is not rushed", async () => {
    withDatabase({ ehLead: true });
    const GET = await route();

    const res = await GET(order(`?lead_id=${CONTACT}`));
    const body = (await res.json()) as { data?: unknown; error?: unknown };

    expect(res.status).toBe(200);
    expect(body.error).toBeUndefined();
    expect(body.data).toEqual([]);
  });

  it("then yes it's ours: real query failure continues 500 internal_error", async () => {
    withDatabase({ ehLead: true, falhaAoConsultarVinculo: "connection reset" });
    const GET = await route();

    const res = await GET(order(`?lead_id=${CONTACT}`));
    const body = (await res.json()) as { error?: { code?: string } };

    expect(res.status).toBe(500);
    expect(body.error?.code).toBe("internal_error");
  });
});
