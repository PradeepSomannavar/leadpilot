import { execFileSync } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
}
const c: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    ["exec", "-i", c, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
    { input: script, encoding: "utf8" },
  ).trim();
}


function tryInsertVersion(id: string, source: string, number: number): boolean {
  sql(`
    do $$ begin
      insert into public.ai_knowledge_versions
        (id, organization_id, agent_id, knowledge_source_id, version_number, status)
      values ('${id}', '${ORG}', '${AGENT}', ${source}, ${number}, 'building');
    exception when others then null; end $$;
    select 1;
  `);
  return sql(`select count(*) from public.ai_knowledge_versions where id = '${id}';`)
    .split("\n").pop() === "1";
}

const ORG = "b0b0b0b0-0000-4000-8000-00000000000a";
const AGENT = "b0b0b0b0-2222-4000-8000-00000000000a";
const SOURCE = "b0b0b0b0-3333-4000-8000-00000000000a";
const SOURCE_B = "b0b0b0b0-3333-4000-8000-00000000000b";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'acervo-inv', 'Acervo Invariant', 'Acervo') on conflict (id) do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENT}', '${ORG}', 'Agente do invariante', '') on conflict (id) do nothing;

    insert into public.ai_knowledge_sources
      (id, organization_id, agent_id, source_type, name, status, is_active)
    values
      ('${SOURCE}', '${ORG}', '${AGENT}', 'documento', 'Material A', 'ready', true),
      ('${SOURCE_B}', '${ORG}', '${AGENT}', 'documento', 'Material B', 'ready', true)
      on conflict (id) do nothing;
  `);
});

describe("ai_knowledge_versions — version number counts per MATERIAL", () => {
  it("the first agent material indexes (positive control)", () => {
    const ok = tryInsertVersion("b0b0b0b0-4444-4000-8000-00000000000a", `'${SOURCE}'`, 1);
    expect(ok, "nem o primeiro material entrou — a sonda está cega").toBe(true);
  });

  it("the SECOND material from the same agent also indexes — this was exactly what was failing", () => {
    const ok = tryInsertVersion("b0b0b0b0-4444-4000-8000-00000000000b", `'${SOURCE_B}'`, 1);
    expect(ok, "o segundo material do agente continua colidindo com o primeiro").toBe(true);
  });

  it("the SAME source does not repeat a number — the invariant that is preserved", () => {
    const ok = tryInsertVersion("b0b0b0b0-4444-4000-8000-00000000000c", `'${SOURCE}'`, 1);
    expect(ok, "a mesma fonte conseguiu repetir version_number").toBe(false);
  });

  it("LEGACY version (NULL source) remains unique per agent", () => {
    const first = tryInsertVersion("b0b0b0b0-5555-4000-8000-00000000000a", "null", 90);
    expect(first, "a versão legada nem entrou — sonda cega").toBe(true);

    const repeated = tryInsertVersion("b0b0b0b0-5555-4000-8000-00000000000b", "null", 90);
    expect(repeated, "duas versões legadas com o mesmo número no mesmo agente").toBe(false);
  });
});
