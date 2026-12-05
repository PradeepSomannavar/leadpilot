import fs from "node:fs";
import path from "node:path";

import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ROOT = path.resolve(__dirname, "../..");
const FOLDERS = ["app", "lib", "components", "hooks", "workers"];

function files(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

const errors: Array<{ msg: string; ctx: Record<string, unknown> }> = [];
vi.mock("@/lib/logger", () => ({
  logger: {
    error: (msg: string, ctx: Record<string, unknown>) => errors.push({ msg, ctx }),
    warn: () => {},
    info: () => {},
    debug: () => {},
  },
}));


const queries: Array<{ tabela: string; select: string; filtros: string[] }> = [];
const answer: {
  atual: { data: unknown; error: { code: string; message: string } | null };
} = { atual: { data: [], error: null } };

function supabaseFalse(): SupabaseClient {
  const builder = {
    select: (columns: string) => {
      queries[queries.length - 1]!.select = columns;
      return builder;
    },
    eq: (field: string, value: unknown) => {
      queries[queries.length - 1]!.filtros.push(`${field}=${String(value)}`);
      return builder;
    },
    is: (field: string, value: unknown) => {
      queries[queries.length - 1]!.filtros.push(`${field} is ${String(value)}`);
      return Promise.resolve(answer.atual);
    },
  };
  return {
    from: (table: string) => {
      queries.push({ tabela: table, select: "", filtros: [] });
      return builder;
    },
  } as unknown as SupabaseClient;
}

const { AGENTS_USING_KNOWLEDGE_COLUMNS: COLUMNS_AGENTS_THAT_USE, listAgentsUsingKnowledge: listAgentsThatUse, buildAgentsUsingKnowledge: buildAgentsThatUse } =
  await import("@/lib/ai/knowledge/agentes-que-usam");

beforeEach(() => {
  errors.length = 0;
  queries.length = 0;
  answer.atual = { data: [], error: null };
});

describe("the collection screen embed", () => {
  it("names the FK of the published version — `!inner` alone is PGRST201", async () => {
    const { agentes: agents, erro: error } = await listAgentsThatUse(supabaseFalse(), "org-1");

    expect(queries).toHaveLength(1);
    expect(queries[0]!.tabela).toBe("ai_agents");
    expect(queries[0]!.select).toContain(
      "ai_agent_versions!ai_agents_published_version_id_fkey(id, knowledge_source_ids)",
    );
    expect(queries[0]!.select).not.toMatch(/ai_agent_versions\s*!\s*inner/);

    expect(queries[0]!.filtros).toEqual(["organization_id=org-1", "archived_at is null"]);
    expect(agents).toEqual([]);
    expect(error).toBeNull();
    expect(errors).toEqual([]);
  });

  it("the page uses the constructor and does not embed the table itself", () => {
    const source = fs.readFileSync(path.join(ROOT, "app/app/ai/knowledge/sources/page.tsx"), "utf8");
    expect(source).toContain("listAgentsUsingKnowledge(supabase, activeOrg.orgId)");
    expect(source).not.toMatch(/ai_agent_versions\s*!\s*inner/);
    expect(COLUMNS_AGENTS_THAT_USE).toContain("!ai_agents_published_version_id_fkey");
  });
});

describe("the query error", () => {
  it("PGRST201 leaves a trail with the CAUSE, code and organization_id", async () => {
    answer.atual = {
      data: null,
      error: {
        code: "PGRST201",
        message:
          'More than one relationship was found between the tables "ai_agents" and "ai_agent_versions"',
      },
    };

    const { agentes: agents, erro: error } = await listAgentsThatUse(supabaseFalse(), "org-9");


    expect(agents).toEqual([]);
    expect(error).toContain("relationship");

    expect(errors).toHaveLength(1);
    expect(errors[0]!.msg).toMatch(/\[ai\/knowledge\]/);
    expect(errors[0]!.msg).toMatch(/nenhum assistente ainda/);


    expect(errors[0]!.ctx).toMatchObject({
      organization_id: "org-9",
      code: "PGRST201",
    });
    expect(String(errors[0]!.ctx.detail)).toContain("relationship");
  });

  it("without error, nothing is recorded — the log only exists for incidents", async () => {
    const { erro: error } = await listAgentsThatUse(supabaseFalse(), "org-1");

    expect(error).toBeNull();
    expect(errors).toEqual([]);
  });
});

describe("the mapping of the published version", () => {
  it("whoever published material becomes an agent who uses the collection", () => {
    expect(
      buildAgentsThatUse([
        {
          id: "agente-1",
          name: "Sales",
          versao_publicada: { id: "v2", knowledge_source_ids: ["ks-1", "ks-2"] },
        },
      ]),
    ).toEqual([{ id: "agente-1", nome: "Sales", materiais: ["ks-1", "ks-2"] }]);
  });

  it("without a published version, without material or without a list are not included in the list", () => {
    expect(
      buildAgentsThatUse([
        { id: "rascunho", name: "Draft", versao_publicada: null },
        { id: "vazio", name: "Vazio", versao_publicada: { id: "v1", knowledge_source_ids: [] } },
        { id: "nulo", name: "Nulo", versao_publicada: { id: "v3", knowledge_source_ids: null } },
      ]),
    ).toEqual([]);
  });
});

describe("lookout: no file embeds ai_agent_versions from ai_agents without naming the FK", () => {
  it("disapproves the ambiguous embed (`!inner` is not FK's name)", () => {
    const padrao = /ai_agent_versions\s*(?:!\s*(?:inner|left|right|outer)\s*)?\(/;
    const sql = /(?:insert into|update|delete from|from)\s+ai_agent_versions\s*\(/;

    const culpados: string[] = [];
    for (const folder of FOLDERS) {
      for (const file of files(path.join(ROOT, folder))) {
        const src = fs.readFileSync(file, "utf8");
        if (!src.includes('.from("ai_agents")')) continue;
        src.split("\n").forEach((row, i) => {
          if (sql.test(row)) return;
          if (padrao.test(row)) {
            culpados.push(`${path.relative(ROOT, file)}:${i + 1} → ${row.trim()}`);
          }
        });
      }
    }

    expect(culpados).toEqual([]);
  });
});
