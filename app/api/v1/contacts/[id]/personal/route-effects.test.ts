import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { loadAuthUser } from "@/lib/auth/server";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";

import { POST } from "./route";

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";

interface Row {
  id: string;
  organization_id: string;
  contact_id?: string;
  status: string;
  [k: string]: unknown;
}

const tables: Record<string, Row[]> = {};
let enrollmentEvents: Array<Record<string, unknown>> = [];
let activities: Array<Record<string, unknown>> = [];
const rpcCalls: Array<{ funcao: string; args: Record<string, unknown> }> = [];
/** The fake return value of the RAG chunk removal RPC (#2394). */
let removedRagChunks = 0;

const context = () => ({ params: Promise.resolve({ id: CONTACT }) });
const req = () => new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/personal`, { method: "POST" });

function matches(row: Row, filters: Record<string, unknown>, ins: Record<string, unknown[]>): boolean {
  for (const [k, v] of Object.entries(filters)) {
    if ((row[k] as unknown) !== v) return false;
  }
  for (const [k, vs] of Object.entries(ins)) {
    if (!vs.includes(row[k] as string)) return false;
  }
  return true;
}

function fakeQuery(table: string) {
  const state = {
    op: "select" as "select" | "update" | "insert",
    patch: {} as Record<string, unknown>,
    filtros: {} as Record<string, unknown>,
    ins: {} as Record<string, unknown[]>,
    nulo: [] as string[],
    inserido: null as Record<string, unknown> | null,
  };
  const rows = () => tables[table] ?? [];
  const result = () => {
    if (state.op === "insert") {
      if (table === "followup_enrollment_events") enrollmentEvents.push(state.inserido!);
      if (table === "crm_lead_activities") activities.push(state.inserido!);
      return { data: null, error: null };
    }
    if (state.op === "update") {
      const targets = rows().filter((l) => {
        if (!matches(l, state.filtros, state.ins)) return false;
        for (const c of state.nulo) if (l[c] !== null && l[c] !== undefined) return false;
        return true;
      });
      for (const a of targets) Object.assign(a, state.patch);
      return { data: targets.map((a) => ({ id: a.id })), error: null };
    }
    // select
    if (table === "contacts") {
      const row = rows().find((l) => matches(l, state.filtros, state.ins));
      return { data: row ? { ...row } : null, error: null };
    }
    return { data: rows().filter((l) => matches(l, state.filtros, state.ins)).map((l) => ({ ...l })), error: null };
  };
  const q = {
    select: () => q,
    update: (p: Record<string, unknown>) => {
      state.op = "update";
      state.patch = p;
      return q;
    },
    insert: (row: Record<string, unknown>) => {
      state.op = "insert";
      state.inserido = row;
      return q;
    },
    eq: (k: string, v: unknown) => {
      state.filtros[k] = v;
      return q;
    },
    in: (k: string, v: unknown[]) => {
      state.ins[k] = v;
      return q;
    },
    is: (k: string, v: null) => {
      if (v === null) state.nulo.push(k);
      return q;
    },
    order: () => q,
    limit: () => q,
    maybeSingle: async () => result(),
    single: async () => result(),
    then: (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res),
  };
  return q;
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const k of Object.keys(tables)) delete tables[k];
  enrollmentEvents = [];
  activities = [];
  rpcCalls.length = 0;
  removedRagChunks = 0;
  tables["contacts"] = [{ id: CONTACT, organization_id: ORG, status: "", display_name: "Mello", is_personal: false } as Row];
  tables["crm_leads"] = [];
  tables["crm_pipelines"] = [];
  tables["followup_enrollments"] = [];
  tables["cron_jobs"] = [];
  tables["campaign_recipients"] = [];
  tables["prospecting_candidates"] = [];
  tables["conversations"] = [];
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ORG, idioma: "en" },
    org: { orgId: ORG, role: "manager" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => fakeQuery(table),
    rpc: async (functionName: string, args: Record<string, unknown>) => {
      rpcCalls.push({ funcao: functionName, args });
      if (functionName === "fn_conversation_assign") return { data: [{ id: args["p_conversation_id"] }], error: null };
      if (functionName === "fn_contato_pessoal_remove_trechos_do_rag") return { data: removedRagChunks, error: null };
      return { data: { id: args["p_conversation"] }, error: null };
    },
  } as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(audit).mockResolvedValue(undefined);
});

const auditActions = () => vi.mocked(audit).mock.calls.map((c) => c[0]?.action);

describe("marking personal: cancels active, dormant, and collecting follow-ups", () => {
  it("sets active, dormant, and collecting records to cancelled with a distinct reason", async () => {
    tables["followup_enrollments"] = ["active", "waiting_reply", "paused_handoff", "dormente", "coletando"].map(
      (status, i) => ({
        id: `e${i}`,
        organization_id: ORG,
        contact_id: CONTACT,
        status,
        current_node_id: `n${i}`,
      }) as Row,
    );
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    for (const e of tables["followup_enrollments"]!) {
      expect(e["status"]).toBe("cancelled");
      expect(e["cancel_reason"]).toBe("pessoal");
    }
    expect(enrollmentEvents.filter((v) => v["event_type"] === "cancelled_personal")).toHaveLength(5);
    expect(auditActions().filter((a) => a === "followup_enrollment.cancelled")).toHaveLength(5);
  });

  it("leaves manually paused records untouched, as for blocking (slice 2 prevents sending)", async () => {
    tables["followup_enrollments"] = [
      { id: "m1", organization_id: ORG, contact_id: CONTACT, status: "paused_manual", current_node_id: "n" } as Row,
    ];
    await POST(req(), context());
    expect(tables["followup_enrollments"]![0]!["status"]).toBe("paused_manual");
  });

  it("does not rewrite finished records", async () => {
    tables["followup_enrollments"] = [
      { id: "t1", organization_id: ORG, contact_id: CONTACT, status: "cancelled", current_node_id: "n" } as Row,
    ];
    await POST(req(), context());
    expect(auditActions()).not.toContain("followup_enrollment.cancelled");
  });
});

describe("marking personal: cancels pending one-off callbacks", () => {
  it("cancels an active promise and audits it as followup.cancelled", async () => {
    tables["cron_jobs"] = [
      { id: "j1", organization_id: ORG, contact_id: CONTACT, status: "", kind: "at", job_kind: "followup_turn", enabled: true, cancelled_at: null } as Row,
    ];
    await POST(req(), context());
    const job = tables["cron_jobs"]![0]!;
    expect(job["enabled"]).toBe(false);
    expect(job["cancelled_at"]).not.toBeNull();
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "followup.cancelled", resourceType: "cron_job", resourceId: "j1" }),
    );
  });

  it("leaves callbacks that already fired untouched", async () => {
    tables["cron_jobs"] = [
      { id: "j2", organization_id: ORG, contact_id: CONTACT, status: "", kind: "at", job_kind: "followup_turn", enabled: false, cancelled_at: null } as Row,
    ];
    await POST(req(), context());
    expect(auditActions()).not.toContain("followup.cancelled");
  });
});

describe("marking personal: exits campaigns with a distinct status (D7)", () => {
  it("sets the recipient to `personal`, never `opted_out`", async () => {
    tables["campaign_recipients"] = [
      { id: "r1", organization_id: ORG, contact_id: CONTACT, status: "queued", opted_out_at: null } as Row,
    ];
    await POST(req(), context());
    const r = tables["campaign_recipients"]![0]!;
    expect(r["status"]).toBe("personal");
    expect(r["eligibility_status"]).toBe("excluded");
    expect(r["exclusion_reason"]).toBe("contato_pessoal");
    expect(r["opted_out_at"]).toBeNull();
  });

  it("does not rewrite a recipient who has already exited", async () => {
    tables["campaign_recipients"] = [
      { id: "r2", organization_id: ORG, contact_id: CONTACT, status: "personal" } as Row,
    ];
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { effects: { campanha_saidas: number } } };
    expect(body.data.effects.campanha_saidas).toBe(0);
  });
});

describe("marking personal: skips prospecting with a distinct reason", () => {
  it("sets new and queued records to skipped/contato_pessoal and leaves sent records untouched", async () => {
    tables["prospecting_candidates"] = [
      { id: "p1", organization_id: ORG, contact_id: CONTACT, status: "new" } as Row,
      { id: "p2", organization_id: ORG, contact_id: CONTACT, status: "queued" } as Row,
      { id: "p3", organization_id: ORG, contact_id: CONTACT, status: "sent" } as Row,
    ];
    await POST(req(), context());
    const byId = Object.fromEntries(tables["prospecting_candidates"]!.map((p) => [p.id, p]));
    expect(byId["p1"]!["status"]).toBe("skipped");
    expect(byId["p1"]!["error"]).toBe("contato_pessoal");
    expect(byId["p2"]!["status"]).toBe("skipped");
    expect(byId["p3"]!["status"]).toBe("sent");
  });
});

describe("marking personal: closes conversations and unassigns the agent", () => {
  it("unassigns before closing, audits both actions, and counts one conversation", async () => {
    tables["conversations"] = [
      { id: "c1", organization_id: ORG, contact_id: CONTACT, status: "claimed", assigned_to_user_id: "alguem" } as Row,
    ];
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    expect(rpcCalls.map((c) => c.funcao)).toEqual([
      "fn_conversation_assign",
      "fn_service_status",
      "fn_contato_pessoal_remove_trechos_do_rag",
    ]);
    expect(rpcCalls[0]!.args).toMatchObject({
      p_conversation_id: "c1",
      p_to_user_id: null,
      p_reason: "release",
      p_enforce_expected: false,
    });
    expect(rpcCalls[1]!.args).toMatchObject({ p_conversation: "c1", p_status: "closed" });
    expect(auditActions()).toContain("conversation.released");
    expect(auditActions()).toContain("conversation.closed");
    const body = (await response.json()) as { data: { effects: { conversas_fechadas: number } } };
    expect(body.data.effects.conversas_fechadas).toBe(1);
  });

  it("leaves closed conversations untouched", async () => {
    tables["conversations"] = [
      { id: "c2", organization_id: ORG, contact_id: CONTACT, status: "closed", assigned_to_user_id: null } as Row,
    ];
    await POST(req(), context());
    expect(rpcCalls.filter((c) => c.funcao !== "fn_contato_pessoal_remove_trechos_do_rag")).toHaveLength(0);
    expect(auditActions()).not.toContain("conversation.closed");
  });
});

describe("marking personal: audit and timeline evidence", () => {
  it("includes the counters in the audit and uses the new timeline entry type", async () => {
    tables["followup_enrollments"] = [
      { id: "e1", organization_id: ORG, contact_id: CONTACT, status: "active", current_node_id: "n" } as Row,
    ];
    tables["crm_leads"] = [
      { id: "lead1", organization_id: ORG, contact_id: CONTACT, pipeline_id: "f1", status: "open", last_activity_at: null, created_at: "2026-01-01T00:00:00Z" },
    ];
    await POST(req(), context());
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.marked_personal",
        metadata: expect.objectContaining({ followups_cancelados: 1 }),
      }),
    );
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({ type: "contact_marked_personal", lead_id: "lead1" });
  });
});

describe("marking personal: removes previously ingested RAG chunks (#2394)", () => {
  it("passes the organization and contact to removal and records the count in effects and audit", async () => {
    removedRagChunks = 3;
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    const call = rpcCalls.find((c) => c.funcao === "fn_contato_pessoal_remove_trechos_do_rag");
    expect(call?.args).toEqual({ p_org: ORG, p_contact: CONTACT });
    const body = (await response.json()) as {
      data: { effects: { trechos_de_rag_removidos: number } };
    };
    expect(body.data.effects.trechos_de_rag_removidos).toBe(3);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "contact.marked_personal",
        metadata: expect.objectContaining({ trechos_de_rag_removidos: 3 }),
      }),
    );
  });

  it("counts zero and still returns 200 when there are no ingested chunks", async () => {
    removedRagChunks = 0;
    const response = await POST(req(), context());
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { effects: { trechos_de_rag_removidos: number } };
    };
    expect(body.data.effects.trechos_de_rag_removidos).toBe(0);
  });
});
