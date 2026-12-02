import { describe, it, expect, vi } from "vitest";



vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));

import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { GET, enrollmentToQueueRow } from "@/app/api/v1/ai/followups/queue/route";

const base = {
  id: "e1",
  contact_id: "c1",
  current_node_id: "n1",
  next_eval_at: "2026-07-23T00:00:00Z",
  status: "active",
  outcome: null,
  contacts: { id: "c1", name: "Ana", display_name: null, phone_number: null },
  followup_flow_pointers: { name: "Reativação" },
};

describe("enrollmentToQueueRow — agent_name", () => {
  it("pinned agent (object embed) → agent_name", () => {
    const row = enrollmentToQueueRow({ ...base, ai_agents: { name: "Vendedor IA" } });
    expect(row.agent_name).toBe("Vendedor IA");
    expect(row.flow_name).toBe("Reativação");
    expect(row.contact.name).toBe("Ana");
  });

  it("pinned agent (single-item array embed, as PostgREST may return) → agent_name", () => {
    const row = enrollmentToQueueRow({ ...base, ai_agents: [{ name: "Vendedor IA" }] });
    expect(row.agent_name).toBe("Vendedor IA");
  });

  it("no pinned agent (agent_id null) → agent_name null", () => {
    const row = enrollmentToQueueRow({ ...base, ai_agents: null });
    expect(row.agent_name).toBeNull();
  });
});

type Row = Record<string, unknown>;


function project(rows: Row[], select: string): Row[] {
  const columns = select.split(/,(?![^(]*\))/).map((c) => c.trim().split(/[:(]/)[0]!.trim());
  return rows.map((l) => Object.fromEntries(columns.filter((c) => c in l).map((c) => [c, l[c]])));
}

function databaseFake(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      let select = "*";
      const b = {
        select(s: string) { select = s; return b; },
        eq() { return b; }, order() { return b; }, limit() { return b; },
        in() { return b; }, or() { return b; }, is() { return b; }, gt() { return b; },
        then(res: (v: { data: Row[]; error: null }) => unknown) {
          return Promise.resolve({ data: project(tables[table] ?? [], select), error: null }).then(res);
        },
      };
      return b;
    },
  };
}

describe("GET /api/v1/ai/followups/queue — promise status", () => {
  it("one-shot trigger disabled by suspension (last_error=org_nao_operante) → not triggered, not completed", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { idioma: "pt-BR" },
      org: { orgId: "o1" },
    } as unknown as Awaited<ReturnType<typeof requireRole>>);
    const promise = {
      id: "j1", contact_id: "c1", next_run_at: null, payload: {}, cancelled_at: null,
      contacts: { id: "c1", name: "Ana", display_name: null, phone_number: null },
    };
    vi.mocked(createClient).mockResolvedValue(
      databaseFake({
        followup_enrollments: [],
        cron_jobs: [
          { ...promise, id: "j1", enabled: false, last_error: "org_nao_operante" },
          { ...promise, id: "j2", enabled: false, last_error: null },
        ],
      }) as unknown as Awaited<ReturnType<typeof createClient>>,
    );

    const res = await GET(new NextRequest("http://localhost/api/v1/ai/followups/queue"));
    const body = (await res.json()) as { data: Array<{ id: string; status: string }> };

    expect(res.status).toBe(200);
    expect(Object.fromEntries(body.data.map((r) => [r.id, r.status]))).toEqual({
      j1: "não disparada",
      j2: "concluída",
    });
  });
});
