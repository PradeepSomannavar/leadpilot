// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "11111111-1111-4111-8111-111111111111";
const SETOR = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";

const h = vi.hoisted(() => {
  const state = {

    linha: {} as Record<string, unknown>,

    updates: [] as Record<string, unknown>[],

    selects: [] as string[],
    audit: vi.fn(),
    requireRole: vi.fn(),
  };


  function from(table: string) {
    const b: Record<string, unknown> = {
      select: (cols: string) => {
        state.selects.push(cols);
        return b;
      },
      eq: () => b,
      is: () => b,
      update: (p: Record<string, unknown>) => {
        state.updates.push(p);
        Object.assign(state.linha, p);
        return b;
      },
      insert: () => b,
      delete: () => b,
      maybeSingle: async () => {
        const cols = (state.selects[state.selects.length - 1] ?? "")
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        const project: Record<string, unknown> = {};
        for (const column of cols) project[column] = state.linha[column];
        return { data: cols.length ? project : state.linha, error: null };
      },
      single: async () => ({ data: state.linha, error: null }),
      then: (ok: (r: unknown) => unknown, failure?: (e: unknown) => unknown) =>
        Promise.resolve({ data: [], error: null }).then(ok, failure),
    };
    return b;
  }

  return { estado: state, from };
});

vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: vi.fn(async () => null),
}));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: vi.fn(async () => true) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn(() => ({ from: h.from })) }));
vi.mock("@/lib/audit", () => ({ audit: h.estado.audit }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: h.estado.requireRole }));

import { requireSupportWrite } from "@/lib/impersonate/support";
import { fail } from "@/lib/api/wrappers";
import { PATCH } from "@/app/api/v1/attendants/sectors/[id]/route";

const COLOR_BEFORE = "#00655a";
const COLOR_AFTER = "#3e63dd";

function request(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/attendants/sectors/${SETOR}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}
const ctx = { params: Promise.resolve({ id: SETOR }) };

beforeEach(() => {
  vi.clearAllMocks();
  h.estado.linha = {
    id: SETOR,
    organization_id: ORG,
    name: "Comercial",
    description: null,
    color: COLOR_BEFORE,
    schedule: {},
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
  h.estado.updates = [];
  h.estado.selects = [];
  h.estado.requireRole.mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  });
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
});

describe("#3876 F3 — Queue color PATCH", () => {
  it("(a) writes `color` and the RESPONSE returns the recorded value (proof of SELECT_COLS)", async () => {
    const response = await PATCH(request({ color: COLOR_AFTER }), ctx);

    expect(response.status).toBe(200);
    const bodyLocal = (await response.json()) as { data: Record<string, unknown> };


    expect(bodyLocal.data.color).toBe(COLOR_AFTER);
    expect(h.estado.updates.at(-1)).toMatchObject({ color: COLOR_AFTER });
  });

  it("(b) color outside of #rrggbb is rejected by Zod and NOTHING is recorded", async () => {


    const valido = await PATCH(request({ color: "#00655a" }), ctx);
    expect(valido.status).toBe(200);
    h.estado.updates = [];

    for (const invalido of ["azul", "#abc", "#00655g", "00655a", "#00655aa", 123]) {
      const response = await PATCH(request({ color: invalido }), ctx);
      expect(response.status, `cor ${String(invalido)}`).toBe(422);
    }
    expect(h.estado.updates).toHaveLength(0);
  });

  it("`null` erases the color and returns to the answer (it's a choice, not silence)", async () => {
    const response = await PATCH(request({ color: null }), ctx);
    expect(response.status).toBe(200);
    const bodyLocal = (await response.json()) as { data: Record<string, unknown> };
    expect(bodyLocal.data.color).toBeNull();
    expect(h.estado.updates.at(-1)).toMatchObject({ color: null });
  });

  it("the audit stores the FROM/TO of the color, and the from only exists because the route read it before", async () => {
    await PATCH(request({ color: COLOR_AFTER }), ctx);

    expect(h.estado.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "attendant.sector_updated",
        resourceId: SETOR,
        metadata: expect.objectContaining({
          fields_changed: ["color"],
          color_from: COLOR_BEFORE,
          color_to: COLOR_AFTER,
        }),
      }),
    );
  });

  it("(f) read mode refuses BEFORE RBAC — no paper is consulted", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(
      fail("forbidden", "Somente leitura.", 403) as never,
    );

    const response = await PATCH(request({ color: COLOR_AFTER }), ctx);

    expect(response.status).toBe(403);
    expect(h.estado.requireRole).not.toHaveBeenCalled();
    expect(h.estado.updates).toHaveLength(0);
  });
});
