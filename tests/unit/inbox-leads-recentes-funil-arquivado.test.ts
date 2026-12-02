import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentes: async () => new Map() }));

const ORG = "org-1";
const CONTACT = "c0000000-0000-4000-8000-000000000001";

type Row = Record<string, unknown>;

function value(row: Row, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, part) => (acc as Row | null)?.[part], row);
}

function databaseFalse(tables: Record<string, Row[]>) {
  const selects: string[] = [];
  const trails: Record<string, string[]> = {};
  const from = (table: string) => {
    const trail = (trails[table] ??= []);
    let rows = [...(tables[table] ?? [])];
    let limit = Infinity;
    const chain = {
      select: (cols: string) => (selects.push(cols), trail.push("select"), chain),
      eq: (col: string, val: unknown) => ((rows = rows.filter((l) => value(l, col) === val)), trail.push("eq"), chain),
      is: (col: string, val: unknown) => ((rows = rows.filter((l) => (value(l, col) ?? null) === val)), chain),
      not: (col: string, op: string, val: unknown) => ((rows = rows.filter((l) => (value(l, col) ?? null) !== val)), chain),
      order: () => chain,
      limit: (n: number) => ((limit = n), trail.push("limit"), chain),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (response: (v: unknown) => unknown) =>
        Promise.resolve({ data: rows.slice(0, limit), error: null }).then(response),
    };
    return chain;
  };
  return {
    auth: { getUser: async () => ({ data: { user: { id: "u-1" } }, error: null }) },
    from,
    selects,
    trilhas: trails,
  };
}

function lead(id: string, pipeline: { name: string; is_archived: boolean }, stage: string): Row {
  return {
    id, organization_id: ORG, contact_id: CONTACT, title: "Felipe", status: "open",
    value_cents: null, currency: null, updated_at: "2026-09-15T12:00:00.000Z",
    pipeline_id: `p-${id}`, custom_fields: {},
    crm_pipelines: { ...pipeline, settings: {} },
    crm_stages: { name: stage },
  };
}

describe("crm-summary: recent leads", () => {
  it("does not return an archived funnel lead and says other funnel and stage", async () => {
    const database = databaseFalse({
      contacts: [{ id: CONTACT, organization_id: ORG }],
      crm_leads: [
        lead("lead-arquivado", { name: "Funil antigo", is_archived: true }, "New"),
        lead("lead-ativo", { name: "GMN Advogados", is_archived: false }, "New"),
      ],
    });
    vi.mocked(createClient).mockResolvedValue(database as never);

    const { GET } = await import("@/app/api/v1/contacts/[id]/crm-summary/route");
    const response = await GET(new NextRequest(`http://x/api/v1/contacts/${CONTACT}/crm-summary`), {
      params: Promise.resolve({ id: CONTACT }),
    });
    const body = (await response.json()) as { data: { leads: Row[] } };

    expect(response.status).toBe(200);
    expect(body.data.leads.map((l) => [l.id, l.funil_nome, l.etapa_nome])).toEqual([
      ["lead-ativo", "GMN Advogados", "New"],
    ]);

    expect(database.selects.join("|")).toContain("crm_pipelines!inner");
    expect(database.selects.join("|")).toContain("crm_stages!crm_leads_stage_id_fkey(name)");
    const trail = database.trilhas.crm_leads ?? [];
    expect(trail.lastIndexOf("eq")).toBeLessThan(trail.indexOf("limit"));
  });
});
