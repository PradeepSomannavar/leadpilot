// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActiveOrg, AuthUser } from "@/lib/auth/types";
import type * as Engine from "@/lib/automation/engine";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/automation/actions/register-all", () => ({}));
vi.mock("@/lib/automation/engine", async (original) => ({
  ...(await original<typeof Engine>()),
  buildContext: vi.fn(async () => ({})),
}));

type Row = Record<string, unknown>;
const database: { tabelas: Record<string, Row[]>; inserts: Array<{ tabela: string; linha: Row }>; updates: Array<{ tabela: string; patch: Row; filtros: Array<[string, unknown]> }> } = {
  tabelas: {},
  inserts: [],
  updates: [],
};

function customer() {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      const lists: Array<[string, unknown[]]> = [];
      let patch: Row | null = null;
      let inserida: Row | null = null;
      const rows = () =>
        (database.tabelas[table] ?? []).filter(
          (l) => filters.every(([c, v]) => l[c] === v) && lists.every(([c, vs]) => vs.includes(l[c])),
        );
      const resolve = () => {
        if (inserida) return { data: { id: "run-novo", ...inserida }, error: null };
        if (patch) {
          const target = rows();
          database.updates.push({ tabela: table, patch, filtros: [...filters] });
          for (const l of target) Object.assign(l, patch);
          return { data: target.map((l) => ({ id: l.id })), error: null };
        }
        return { data: rows(), error: null };
      };
      const q: Record<string, unknown> = {
        select: () => q,
        update: (p: Row) => ((patch = p), q),
        insert: (l: Row) => (database.inserts.push({ tabela: table, linha: l }), (inserida = l), q),
        eq: (c: string, v: unknown) => (filters.push([c, v]), q),
        in: (c: string, vs: unknown[]) => (lists.push([c, vs]), q),
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () => resolve(),
        then: (ok: (r: unknown) => unknown) => Promise.resolve(resolve()).then(ok),
      };
      return q;
    },
  };
}
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => customer() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => customer() }));

import { requireRole } from "@/lib/auth/require-role";
import { audit } from "@/lib/audit";
import { registerAction } from "@/lib/automation/actions";
import { MOTIVO_PARADA_NO_ASSISTIDO } from "@/lib/automation/parada-no-assistido";
import { POST } from "@/app/api/v1/automation-rules/runs/[runId]/disparar/route";

const ORG = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const RULE = "44444444-4444-4444-8444-444444444444";
const user = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "gestora@clinica.com.br",
  full_name: "Gestão",
  avatar_url: null,
  is_platform_admin: false,
  idioma: "en" as const,
  organizations: [{ organization_id: ORG, organization_name: "Clínica", role: "manager" }],
} as AuthUser;
const orgActive: ActiveOrg = { orgId: ORG, name: "Clínica", role: "manager" };

const executed: string[] = [];
let outOfWindow = false;

let falham: string[] = [];

let adiam: string[] = [];
for (const typeLocal of ["add_tag", "send_whatsapp_message", "send_email"]) {
  registerAction({
    type: typeLocal,
    ...(typeLocal === "send_whatsapp_message"
      ? { postponeUntil: async () => (outOfWindow ? "2099-01-01T10:00:00.000Z" : null) }
      : {}),
    async execute() {
      executed.push(typeLocal);
      if (adiam.includes(typeLocal)) return { type: typeLocal, status: "postponed" };
      return falham.includes(typeLocal) ? { type: typeLocal, status: "failed", error: "internal_error" } : { type: typeLocal, status: "success" };
    },
  });
}

function world(actionsOfRule = ["add_tag", "send_whatsapp_message", "send_email"]) {
  database.inserts = [];
  database.updates = [];
  database.tabelas = {
    agent_inbox_items: [
      { id: "aviso-1", organization_id: ORG, kind: "other", ref_kind: "automation_rule_run", ref_id: RUN, status: "open" },
    ],
    automation_rule_runs: [
      {
        id: RUN,
        organization_id: ORG,
        rule_id: RULE,
        event_id: "evt-1",
        contact_id: null,
        actions_result: [
          { type: "add_tag", status: "success" },
          { type: "send_whatsapp_message", status: "skipped", error: MOTIVO_PARADA_NO_ASSISTIDO },
          { type: "send_email", status: "skipped", error: MOTIVO_PARADA_NO_ASSISTIDO },
        ],
      },
    ],
    automation_rules: [
      { id: RULE, organization_id: ORG, name: "Sent proposal", actions: actionsOfRule.map((type) => ({ type, config: {} })) },
    ],
    event_log: [{ id: "evt-1", organization_id: ORG, event_type: "lead.stage_changed", metadata: { actor_operation_mode: "assisted" } }],
  };
}

const click = () =>
  POST(new NextRequest(`https://crm.exemplo/api/v1/automation-rules/runs/${RUN}/disparar`, { method: "POST" }), {
    params: Promise.resolve({ runId: RUN }),
  });
const statusDoNotice = () => database.tabelas.agent_inbox_items![0]!.status;

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: user, org: orgActive });
  vi.mocked(audit).mockClear();
  executed.length = 0;
  outOfWindow = false;
  falham = [];
  adiam = [];
  world();
});

describe("shoot what was stopped in the watched", () => {
  it("triggers ONLY the stopped actions, records a new run pointing to the stopped one and closes the warning", async () => {
    const r = await click();

    expect(r.status).toBe(201);
    expect(executed).toEqual(["send_whatsapp_message", "send_email"]);
    const run = database.inserts.find((i) => i.tabela === "automation_rule_runs")!.linha as {
      status: string;
      actions_result: Array<{ type: string; detail?: { dispatched_from_run_id?: string } }>;
    };
    expect(run.status).toBe("success");
    expect(run.actions_result.map((a) => [a.type, a.detail?.dispatched_from_run_id])).toEqual([
      ["send_whatsapp_message", RUN],
      ["send_email", RUN],
    ]);
    expect(statusDoNotice()).toBe("resolved");
    expect(vi.mocked(audit)).toHaveBeenCalledWith(expect.objectContaining({ action: "automation.held_actions_dispatched" }));
  });

  it("nothing came out (all stops failed): the run stays in Activity, the warning is open again and the response is error", async () => {
    falham = ["send_whatsapp_message", "send_email"];

    const r = await click();
    expect(r.status).toBe(422);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("dispatch_failed");
    const run = database.inserts.find((i) => i.tabela === "automation_rule_runs")!.linha as { status: string };
    expect(run.status).toBe("failed");
    expect(statusDoNotice()).toBe("open");
  });

  it("part of it came out: the warning is resolved, because reopening would invite you to resend what was already out", async () => {
    falham = ["send_whatsapp_message"];

    const r = await click();
    expect(r.status).toBe(201);
    expect(executed).toEqual(["send_whatsapp_message", "send_email"]);
    expect(statusDoNotice()).toBe("resolved");
  });

  it("postponed counts as output: the warning is resolved, otherwise the second click would send double", async () => {
    adiam = ["send_whatsapp_message"];
    falham = ["send_email"];

    const r = await click();
    expect(r.status).toBe(201);
    expect(statusDoNotice()).toBe("resolved");
  });

  it("the second click does not trigger again: the already closed warning is the lock", async () => {
    await click();
    executed.length = 0;

    const r = await click();
    expect(r.status).toBe(409);
    expect(executed).toEqual([]);
  });

  it("warning dismissed with 'Mark resolved' does not fire", async () => {
    database.tabelas.agent_inbox_items![0]!.status = "resolved";

    const r = await click();
    expect(r.status).toBe(409);
    expect(executed).toEqual([]);
  });

  it("Outside the submission window nothing happens and the notice remains open again", async () => {
    outOfWindow = true;

    const r = await click();
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("dispatch_postponed");
    expect(executed).toEqual([]);
    expect(statusDoNotice()).toBe("open");
  });

  it("rule that changed later (position points to another action) does not fire and reopens the warning", async () => {
    world(["add_tag", "send_email", "send_whatsapp_message"]);

    const r = await click();
    expect(r.status).toBe(409);
    expect(executed).toEqual([]);
    expect(statusDoNotice()).toBe("open");
  });

  it("whoever is not a manager receives the requireRole refusal and nothing happens", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }) as never,
    } as never);

    const r = await click();
    expect(r.status).toBe(403);
    expect(executed).toEqual([]);
    expect(statusDoNotice()).toBe("open");
  });
});
