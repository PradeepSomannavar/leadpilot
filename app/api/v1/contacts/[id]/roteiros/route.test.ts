import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({ role: vi.fn(), client: vi.fn(), modulo: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.role }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: deps.modulo }));

import { GET } from "./route";

const ID = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id: ID }) };
const req = () => new NextRequest(`http://localhost/api/v1/contacts/${ID}/roteiros`);

beforeEach(() => {
  vi.clearAllMocks();
  deps.role.mockResolvedValue({ ok: true, user: { id: "eu", idioma: "pt-BR" }, org: { orgId: "org", role: "viewer" } });
});

function queryChain(result: unknown, filters?: Array<[string, unknown]>) {
  const c = {
    select: () => c,
    eq: (col: string, v: unknown) => (filters?.push([col, v]), c),
    in: () => c,
    order: () => c,
    limit: async () => result,
    maybeSingle: async () => result,
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(result).then(res, rej),
  };
  return c;
}

function fakeClient(
  rows: {
    contato?: unknown;
    roteiros?: unknown[];
    eventos?: unknown[];
    leads?: unknown[];
  },
  filters?: Array<[string, unknown]>,
) {
  return {
    from: (table: string) => {
      if (table === "contacts") return queryChain({ data: rows.contato, error: null }, filters);
      if (table === "followup_enrollments")
        return queryChain({ data: rows.roteiros ?? [], error: null }, filters);
      if (table === "followup_enrollment_events")
        return queryChain({ data: rows.eventos ?? [], error: null }, filters);
      if (table === "crm_leads") return queryChain({ data: rows.leads ?? [], error: null }, filters);
      return queryChain({ data: [], error: null }, filters);
    },
  };
}

describe("GET /api/v1/contacts/:id/roteiros", () => {
  it("returns 404 without querying when the module is disabled", async () => {
    deps.modulo.mockResolvedValue(false);
    const res = await GET(req(), ctx);
    expect(res.status).toBe(404);
    expect(deps.client).not.toHaveBeenCalled();
  });

  it("returns field labels and values only from scripts when enabled", async () => {
    deps.modulo.mockResolvedValue(true);
    const graph = {
      nodes: [
        { id: "t", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
        {
          id: "c1",
          type: "collect",
          label: "Name",
          position: { x: 0, y: 0 },
          config: { key: "nome_completo", label: "Full name", type: "text", required: true, permite_correcao: true },
        },
        { id: "e", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
      ],
      edges: [
        { id: "a", source: "t", target: "c1", priority: 0, condition: { type: "always" } },
        { id: "b", source: "c1", target: "e", priority: 0, condition: { type: "always" } },
      ],
    };
    const filters: Array<[string, unknown]> = [];
    deps.client.mockResolvedValue(
      fakeClient(
        {
          contato: { id: ID, custom_fields: { nome_completo: "Lia Mendes" } },
          roteiros: [
            {
              id: "e1",
              status: "completed",
              started_at: "2026-09-24T10:00:00Z",
              completed_at: "2026-09-24T10:05:00Z",
              followup_flow_pointers: { name: "Sign-up", surface: "atendimento" },
              followup_flow_versions: { graph: graph },
            },
          ],
        },
        filters,
      ),
    );
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ nome: string; campos: unknown[] }> };
    expect(body.data).toHaveLength(1);
    expect(body.data[0]!.campos).toEqual([{ key: "nome_completo", label: "Full name", valor: "Lia Mendes" }]);
    expect(filters).toContainEqual(["followup_flow_pointers.surface", "atendimento"]);
    expect(filters).toContainEqual(["organization_id", "org"]);
  });

  it("⭐ returns an empty list without querying scripts for an anonymized contact", async () => {
    deps.modulo.mockResolvedValue(true);
    const tables: string[] = [];
    const queryChain = {
      select: () => queryChain,
      eq: () => queryChain,
      maybeSingle: async () => ({ data: { id: ID, custom_fields: {}, is_anonymized: true }, error: null }),
    };
    deps.client.mockResolvedValue({ from: (t: string) => (tables.push(t), queryChain) });
    const res = await GET(req(), ctx);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { data: unknown[] }).data).toEqual([]);
    expect(tables).toEqual(["contacts"]);
  });
});

describe("GET /api/v1/contacts/:id/roteiros — deal for the run (#3363)", () => {
  const dealGraph = {
    nodes: [
      { id: "t", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
      {
        id: "c1",
        type: "collect",
        label: "Destino",
        position: { x: 0, y: 0 },
        config: {
          key: "destino_viagem",
          label: "Destino",
          type: "text",
          required: true,
          permite_correcao: true,
          destino: "negocio",
        },
      },
      { id: "e", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
    ],
    edges: [
      { id: "a", source: "t", target: "c1", priority: 0, condition: { type: "always" } },
      { id: "b", source: "c1", target: "e", priority: 0, condition: { type: "always" } },
    ],
  };
  const script = (status: string) => ({
    id: "e1",
    status,
    started_at: "2026-09-24T10:00:00Z",
    completed_at: null,
    followup_flow_pointers: { name: "Qualificação", surface: "atendimento" },
    followup_flow_versions: { graph: dealGraph },
  });

  it("⭐ two open cards and no saved link: `escolha_pendente`, with no default", async () => {
    deps.modulo.mockResolvedValue(true);
    deps.client.mockResolvedValue(
      fakeClient({
        contato: { id: ID, custom_fields: {} },
        roteiros: [script("coletando")],
        eventos: [],
        leads: [
          { id: "l1", title: "Viagem Chile", custom_fields: {} },
          { id: "l2", title: "Viagem Bahia", custom_fields: {} },
        ],
      }),
    );
    const res = await GET(req(), ctx);
    const body = (await res.json()) as {
      data: Array<{
        negocio?: { vinculo: unknown; candidatos: unknown[]; escolha_pendente: boolean };
        campos: Array<{ valor: string | null }>;
      }>;
    };
    expect(body.data[0]!.negocio).toEqual({
      vinculo: null,
      candidatos: [
        { id: "l1", titulo: "Viagem Chile" },
        { id: "l2", titulo: "Viagem Bahia" },
      ],
      escolha_pendente: true,
    });
    // Don't show the most recent card as if it were the target.
    expect(body.data[0]!.campos[0]!.valor).toBeNull();
  });

  it("⭐ with a saved link, the record names the card and reads ITS value", async () => {
    deps.modulo.mockResolvedValue(true);
    deps.client.mockResolvedValue(
      fakeClient({
        contato: { id: ID, custom_fields: {} },
        roteiros: [script("coletando")],
        eventos: [
          { enrollment_id: "e1", payload: { lead_id: "l2" } },
          // A second event (which should not exist) does not change the target.
          { enrollment_id: "e1", payload: { lead_id: "l1" } },
        ],
        leads: [
          { id: "l1", title: "Viagem Chile", custom_fields: { destino_viagem: "Chile" } },
          { id: "l2", title: "Viagem Bahia", custom_fields: { destino_viagem: "Bahia" } },
        ],
      }),
    );
    const res = await GET(req(), ctx);
    const body = (await res.json()) as {
      data: Array<{
        negocio?: { vinculo: { id: string } | null; escolha_pendente: boolean };
        campos: Array<{ valor: string | null }>;
      }>;
    };
    expect(body.data[0]!.negocio?.vinculo).toEqual({ id: "l2", titulo: "Viagem Bahia" });
    expect(body.data[0]!.negocio?.escolha_pendente).toBe(false);
    expect(body.data[0]!.campos[0]!.valor).toBe("Bahia");
  });

  it("does not ask for a selection after completion; a new run resolves it again", async () => {
    deps.modulo.mockResolvedValue(true);
    deps.client.mockResolvedValue(
      fakeClient({
        contato: { id: ID, custom_fields: {} },
        roteiros: [script("completed")],
        eventos: [],
        leads: [
          { id: "l1", title: "Viagem Chile", custom_fields: {} },
          { id: "l2", title: "Viagem Bahia", custom_fields: {} },
        ],
      }),
    );
    const res = await GET(req(), ctx);
    const body = (await res.json()) as { data: Array<{ negocio?: unknown }> };
    expect(body.data[0]!.negocio).toBeUndefined();
  });
});
