import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { mensagemDoEscopo, validarEscopoDaVersao } from "@/lib/ai/agents/escopo";
import { versionCreateSchema, versionPatchSchema } from "@/lib/ai/agents/validation";
import { createMcpAgentDraft } from "@/lib/ai/agents/create-draft";

const ORG = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const USER = "11111111-1111-4111-8111-111111111111";
const AGENT = "33333333-3333-4333-8333-333333333333";
const VERSION = "44444444-4444-4444-8444-444444444444";

type Row = Record<string, unknown>;


const PONTEIROS: Row[] = [
  { organization_id: ORG, name: "visita-ao-imovel" },
  { organization_id: null, name: "agendamento" },
  { organization_id: OTHER_ORG, name: "so-da-vizinha" },
];


function databaseFalse(writes: Array<{ tabela: string; valor: Row }>) {
  const tables: Record<string, Row[]> = {
    skill_pointers: PONTEIROS,
    ai_agent_versions: [{ id: VERSION, organization_id: ORG, agent_id: AGENT, status: "draft", followup: {} }],
  };
  return {
    from(table: string) {
      const filters: Array<(l: Row) => boolean> = [];
      let load: Row | null = null;
      const rows = () => (tables[table] ?? []).filter((l) => filters.every((f) => f(l)));
      const q = {
        select: () => q,
        eq: (c: string, v: unknown) => (filters.push((l) => l[c] === v), q),
        in: (c: string, vs: unknown[]) => (filters.push((l) => vs.includes(l[c])), q),
        or: (expr: string) => {
          const m = /^organization_id\.eq\.([^,]+),organization_id\.is\.null$/.exec(expr);
          if (!m) throw new Error(`filtro or inesperado: ${expr}`);
          filters.push((l) => l.organization_id === m[1] || l.organization_id === null);
          return q;
        },
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () => ({ data: { ...(rows()[0] ?? {}), ...(load ?? {}) }, error: null }),
        update: (v: Row) => ((load = v), writes.push({ tabela: table, valor: v }), q),
        then: (r: (x: unknown) => unknown) => r({ data: rows(), error: null }),
      };
      return q;
    },
  };
}

const writes: Array<{ tabela: string; valor: Row }> = [];

beforeEach(() => {
  writes.length = 0;
  vi.mocked(createAdminClient).mockReturnValue(databaseFalse(writes) as never);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: USER, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "admin" },
  } as never);
});

const BASE = {
  system_prompt: "Você é um atendente de testes.",
  provider: "anthropic" as const,
  model: "claude-sonnet-4-6",
  credential_id: null,
  channel_session_id: null,
};

describe("version schema", () => {
  it("without the field, the default is null = all (the behavior as before)", () => {
    const v = versionCreateSchema.parse(BASE);
    expect(v.skill_names).toBeNull();
  });

  it("[] passes (none) and repeated turns into a", () => {
    expect(versionCreateSchema.parse({ ...BASE, skill_names: [] }).skill_names).toEqual([]);
    expect(
      versionCreateSchema.parse({ ...BASE, skill_names: ["agendamento", " agendamento "] }).skill_names,
    ).toEqual(["agendamento"]);
  });

  it("more than 100 names, or empty name, is rejected", () => {
    const many = Array.from({ length: 101 }, (_, i) => `s${i}`);
    expect(versionCreateSchema.safeParse({ ...BASE, skill_names: many }).success).toBe(false);
    expect(versionCreateSchema.safeParse({ ...BASE, skill_names: ["  "] }).success).toBe(false);
  });

  it("PATCH without the field does not touch it (it does not become null by default)", () => {
    expect(versionPatchSchema.parse({ max_steps: 5 })).not.toHaveProperty("skill_names");
  });
});

describe("validarEscopoDaVersao — skill_names", () => {
  const db = () => databaseFalse([]) as never;

  it("null and [] pass without name query", async () => {
    expect(await validarEscopoDaVersao(db(), ORG, { skill_names: null })).toEqual({ ok: true });
    expect(await validarEscopoDaVersao(db(), ORG, { skill_names: [] })).toEqual({ ok: true });
  });

  it("org skill and platform skill (not installed) pass", async () => {
    expect(
      await validarEscopoDaVersao(db(), ORG, { skill_names: ["visita-ao-imovel", "agendamento"] }),
    ).toEqual({ ok: true });
  });

  it("non-existent name, or from ANOTHER organization, is refused with the field and the absent", async () => {
    const r = await validarEscopoDaVersao(db(), ORG, {
      skill_names: ["agendamneto", "so-da-vizinha", "agendamento"],
    });
    expect(r).toEqual({ ok: false, campo: "skill_names", ausentes: ["agendamneto", "so-da-vizinha"] });
    if (r.ok) return;
    expect(mensagemDoEscopo(r)).toContain("One of the checked skills no longer exists in this organization (");
  });
});

describe("PATCH /ai/agents/:id/versions/:vid — skill_names", () => {
  async function patch(body: Row) {
    const { PATCH } = await import("@/app/api/v1/ai/agents/[id]/versions/[vid]/route");
    return PATCH(
      new NextRequest("http://localhost/api/v1/ai/agents/x/versions/y", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: AGENT, vid: VERSION }) },
    );
  }

  it("writes the list when names exist", async () => {
    const r = await patch({ skill_names: ["agendamento"] });
    expect(r.status).toBe(200);
    expect(writes).toEqual([{ tabela: "ai_agent_versions", valor: { skill_names: ["agendamento"] } }]);
  });

  it("write null (return to all)", async () => {
    const r = await patch({ skill_names: null });
    expect(r.status).toBe(200);
    expect(writes).toEqual([{ tabela: "ai_agent_versions", valor: { skill_names: null } }]);
  });

  it("refuses non-existent name with 422 validation_failed, without recording anything", async () => {
    const r = await patch({ skill_names: ["agendamneto"] });
    expect(r.status).toBe(422);
    expect((await r.json()).error.code).toBe("validation_failed");
    expect(writes).toEqual([]);
  });
});

describe("createMcpAgentDraft — canonical creation also checks", () => {
  function dbFalse(skillsThatExist: string[]) {
    const sqls: string[] = [];
    const query = vi.fn(async (sql: string, params: unknown[] = []) => {
      sqls.push(sql);
      if (sql.includes("from skill_pointers")) {
        const orders = params[1] as string[];
        return { rows: orders.filter((n) => skillsThatExist.includes(n)).map((name) => ({ name })) };
      }
      if (sql.startsWith("insert into ai_agents")) return { rows: [{ id: "a" }] };
      if (sql.startsWith("insert into ai_agent_versions")) return { rows: [{ id: "v" }] };
      return { rows: [] };
    });
    return { db: { query } as never, sqls };
  }
  const body = (skill_names: string[] | null) => ({ name: "Agent", version: { ...BASE, skill_names } });

  it("non-existent name throws skill_scope_invalid before any INSERT", async () => {
    const { db, sqls } = dbFalse(["agendamento"]);
    await expect(
      createMcpAgentDraft(db, { orgId: ORG, userId: USER }, body(["agendamneto"])),
    ).rejects.toThrow("skill_scope_invalid");
    expect(sqls.some((s) => s.startsWith("insert into"))).toBe(false);
  });

  it("existing name (including platform) normally creates", async () => {
    const { db, sqls } = dbFalse(["agendamento"]);
    await createMcpAgentDraft(db, { orgId: ORG, userId: USER }, body(["agendamento"]));
    expect(sqls.some((s) => s.startsWith("insert into ai_agent_versions"))).toBe(true);
  });

  it("null (all) does not consult any skill", async () => {
    const { db, sqls } = dbFalse([]);
    await createMcpAgentDraft(db, { orgId: ORG, userId: USER }, body(null));
    expect(sqls.some((s) => s.includes("from skill_pointers"))).toBe(false);
  });
});
