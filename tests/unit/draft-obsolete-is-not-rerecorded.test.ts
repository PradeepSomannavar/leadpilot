import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { chooseDisplayVersions } from "@/lib/ai/agents/screen-versions";

const ORG = "33333333-3333-4333-8333-333333333333";
const AGENT = "44444444-4444-4444-8444-444444444444";
const CREDENTIAL = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: "user-1", email: "u@example.com" })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, name: "Org", role: "admin" })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/ai/agents/scope", () => ({
  validateVersionScope: vi.fn(async () => ({ ok: true })),
  scopeMessage: () => "Escopo inválido.",
}));

import { saveAgentDraftAction } from "@/app/app/ai/agents/[id]/_actions";
import { createAdminClient } from "@/lib/supabase/admin";

interface VersionRow {
  id: string;
  organization_id: string;
  agent_id: string;
  version_number: number;
  status: string;
  system_prompt: string;
  [k: string]: unknown;
}

function version(n: number, status: string, prompt: string): VersionRow {
  return {
    id: `v${n}`,
    organization_id: ORG,
    agent_id: AGENT,
    version_number: n,
    status,
    system_prompt: prompt,
  };
}

function apply(rows: VersionRow[], filters: Array<[string, unknown]>) {
  return rows.filter((l) => filters.every(([c, v]) => l[c] === v));
}

function adminDouble(agent: Record<string, unknown>, versions: VersionRow[]) {
  return {
    from(table: string) {
      if (table === "ai_agents") {
        const sel: Record<string, unknown> = {
          eq: () => sel,
          maybeSingle: async () => ({ data: agent, error: null }),
        };
        const upd: Record<string, unknown> = {
          eq: () => upd,
          then: (r: (v: { error: null }) => unknown) => r({ error: null }),
        };
        return { select: () => sel, update: () => upd };
      }

      const construirSelect = () => {
        const filters: Array<[string, unknown]> = [];
        let desc = false;
        let lim = Number.POSITIVE_INFINITY;
        const rows = () => {
          const r = apply(versions, filters);
          r.sort((a, b) =>
            desc ? b.version_number - a.version_number : a.version_number - b.version_number,
          );
          return r.slice(0, lim);
        };
        const q: Record<string, unknown> = {
          eq: (c: string, v: unknown) => {
            filters.push([c, v]);
            return q;
          },
          order: (cLocal: string, o?: { ascending?: boolean }) => {
            desc = o?.ascending === false;
            return q;
          },
          limit: (n: number) => {
            lim = n;
            return q;
          },
          maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
          single: async () => ({ data: rows()[0] ?? null, error: null }),


          then: (r: (v: { data: VersionRow[]; error: null }) => unknown) =>
            r({ data: rows(), error: null }),
        };
        return q;
      };

      return {
        select: construirSelect,
        update: (payload: Record<string, unknown>) => {
          const filters: Array<[string, unknown]> = [];
          const upd: Record<string, unknown> = {
            eq: (c: string, v: unknown) => {
              filters.push([c, v]);
              return upd;
            },
            select: () => upd,
            single: async () => {
              const target = apply(versions, filters);
              for (const l of target) Object.assign(l, payload);
              return { data: target[0] ?? null, error: target[0] ? null : { message: "sem linha" } };
            },
          };
          return upd;
        },
        insert: (payload: Record<string, unknown>) => {
          const newValue = {
            id: `v${payload.version_number as number}`,
            ...payload,
          } as unknown as VersionRow;
          versions.push(newValue);
          return {
            select: () => ({
              single: async () => ({
                data: { id: newValue.id, version_number: newValue.version_number },
                error: null,
              }),
            }),
          };
        },
      };
    },
  };
}

const PROMPT_NEW = "Você é a recepção da clínica. Atenda com educação e agende.";

const VERSION_PAYLOAD = {
  system_prompt: PROMPT_NEW,
  provider: "anthropic",
  model: "claude-sonnet-5",
  credential_id: CREDENTIAL,
  tool_ids: [],
  channel_session_id: CHANNEL,
  max_steps: 10,
  token_budget: 50000,
  cost_budget_cents: 50,
  history_message_window: 20,
  history_token_window: 8000,
  handoff_keywords: [],
  handoff_tool_enabled: true,
  cases_enabled: false,
  split_messages: false,
  split_max_chars: 600,
  followup: { enabled: false, flow_pointer_ids: [] },
  operator_enabled: false,
  operator_model: null,
  operator_tool_ids: [],
  pipeline_ids: [],
  knowledge_source_ids: [],
};

function agentWith(publishedVersionId: string | null) {
  return {
    id: AGENT,
    kind: "mcp_agent",
    archived_at: null,
    name: "Recepção",
    description: "atende quem chega",
    priority: 3,
    published_version_id: publishedVersionId,
  };
}

async function save(versions: VersionRow[], publishedVersionId: string | null) {
  vi.mocked(createAdminClient).mockReturnValue(
    adminDouble(agentWith(publishedVersionId), versions) as never,
  );
  return (await saveAgentDraftAction(AGENT, VERSION_PAYLOAD)) as {
    ok: boolean;
    data?: { version_id: string; version_number: number };
    error?: string;
    message?: string;
  };
}

describe("saveAgentDraftAction — in which version the writing falls", () => {
  beforeEach(() => vi.clearAllMocks());

  it("does not re-record the OVERCOME draft: it is historic and the screen promises that it is still there", async () => {
    const versions = [
      version(5, "draft", "trabalho antigo, parado no rascunho v5"),
      version(6, "published", "o texto que atende hoje"),
    ];
    const response = await save(versions, "v6");

    expect(response.ok, JSON.stringify(response)).toBe(true);
    const v5 = versions.find((v) => v.id === "v5")!;
    expect(
      v5.system_prompt,
      "o rascunho superado foi regravado — o Histórico passou a mostrar um texto que ninguém rascunhou ali",
    ).toBe("trabalho antigo, parado no rascunho v5");
    expect(v5.status).toBe("draft");
  });

  it("creates a CURRENT draft, which is what the screen reopens and the button publishes", async () => {
    const versions = [
      version(5, "draft", "trabalho antigo, parado no rascunho v5"),
      version(6, "published", "o texto que atende hoje"),
    ];
    const response = await save(versions, "v6");

    expect(response.data?.version_number).toBe(7);
    const newValue = versions.find((v) => v.id === response.data!.version_id)!;
    expect(newValue.system_prompt).toBe(PROMPT_NEW);
    expect(newValue.status).toBe("draft");



    const screen = chooseDisplayVersions(versions, "v6");
    expect(
      screen.draft?.id,
      "o servidor escreveu numa versão que a tela não abre — a pessoa vê 'salvo' e nada muda",
    ).toBe(response.data!.version_id);
    expect(screen.draftObsoleto).toBeNull();
    expect(versions.find((v) => v.id === "v5")!.system_prompt).toBe(
      "trabalho antigo, parado no rascunho v5",
    );
  });

  it("CURRENT draft continues to be re-recorded, without inflating the sequence", async () => {
    const versions = [
      version(6, "published", "o texto que atende hoje"),
      version(7, "draft", "rascunho em andamento"),
    ];
    const response = await save(versions, "v6");

    expect(response.data?.version_id).toBe("v7");
    expect(versions).toHaveLength(2);
    expect(versions.find((v) => v.id === "v7")!.system_prompt).toBe(PROMPT_NEW);
  });

  it("without a published version (agent paused), the existing draft is current and is rewritten", async () => {
    const versions = [
      version(5, "draft", "rascunho do agente pausado"),
      version(6, "superseded", "a que atendia antes de pausar"),
    ];
    const response = await save(versions, null);

    expect(response.data?.version_id).toBe("v5");
    expect(versions).toHaveLength(2);
    expect(versions.find((v) => v.id === "v5")!.system_prompt).toBe(PROMPT_NEW);
  });

  it("The POINTEIRO decides what is published, not the status column", async () => {
    const versions = [
      version(6, "published", "a que o motor executa"),
      version(7, "draft", "rascunho em andamento"),
      version(8, "published", "linha em drift: marcada published, sem ponteiro"),
    ];
    const response = await save(versions, "v6");

    expect(response.data?.version_id).toBe("v7");
    expect(versions).toHaveLength(3);
  });
});


function argumentsOfCalls(source: string): string[] {
  const calls: string[] = [];
  const target = "chooseDisplayVersions(";
  let i = source.indexOf(target);
  while (i !== -1) {
    let depth = 0;
    let j = i + target.length - 1;
    for (; j < source.length; j++) {
      const c = source[j];
      if (c === "(") depth++;
      else if (c === ")") {
        depth--;
        if (depth === 0) break;
      }
    }
    calls.push(source.slice(i + target.length, j));
    i = source.indexOf(target, j);
  }
  return calls;
}

function secondArgument(args: string): string | null {
  let depth = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      return args
        .slice(i + 1)
        .replace(/\/\/[^\n]*/g, "")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/,\s*$/, "")
        .trim();
    }
  }
  return null;
}


function sourcesOf(root: string, dir: string, output: string[] = []): string[] {
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === ".next") continue;
      sourcesOf(root, rel, output);
    } else if (/\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
      output.push(rel);
    }
  }
  return output;
}

describe("no production caller decides the published by guess", () => {
  const root = process.cwd();
  const files = ["app", "lib", "components", "hooks", "workers"]
    .flatMap((d) => sourcesOf(root, d))
    .filter(
      (p) =>
        p !== "lib/ai/agents/screen-versions.ts" &&
        readFileSync(join(root, p), "utf8").includes("chooseDisplayVersions("),
    )
    .map((p) => relative(".", p).replaceAll("\\", "/"));

  it("the probe sees something (positive control)", () => {
    expect(files.length, "a varredura não achou chamador nenhum: sonda cega").toBeGreaterThan(0);
    expect(files).toContain("app/app/ai/agents/[id]/page.tsx");
    expect(files).toContain("app/app/ai/agents/[id]/_actions.ts");
  });

  it.each(files)("%s passes the pointer on every call", (file) => {
    const calls = argumentsOfCalls(readFileSync(join(root, file), "utf8"));
    expect(calls.length, `${file}: recorte de chamada falhou`).toBeGreaterThan(0);
    for (const args of calls) {
      const pointer = secondArgument(args);
      expect(
        pointer,
        `${file}: chamada sem o ponteiro — a publicada seria decidida por 'status', ` +
          `que é palpite. Passe \`published_version_id ?? null\`.`,
      ).not.toBeNull();
      expect(
        pointer,
        `${file}: o ponteiro veio \`undefined\` — a régua cai no palpite igual a omitir. ` +
          `\`null\` é o dado "não há publicada"; \`undefined\` é "não perguntei".`,
      ).not.toBe("undefined");
    }
  });

  it("the action asks for the pointer column in the SELECT that it uses to decide", () => {
    const source = readFileSync(join(root, "app/app/ai/agents/[id]/_actions.ts"), "utf8");
    const selects = [...source.matchAll(/\.from\("ai_agents"\)\s*\n\s*\.select\("([^"]+)"\)/g)].map(
      (m) => m[1]!,
    );
    expect(selects.length, "não achei SELECT nenhum em ai_agents: sonda cega").toBeGreaterThan(0);
    const registration = selects.filter((s) => s.includes("name") && s.includes("priority"));
    expect(registration, "o SELECT do cadastro sumiu ou mudou de forma").toHaveLength(1);
    expect(registration[0]).toContain("published_version_id");
  });
});
