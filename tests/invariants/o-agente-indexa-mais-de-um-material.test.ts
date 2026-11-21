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

/** Conta as linhas que existem DEPOIS da tentativa — presença é o que decide. */
function tentarInserirVersao(id: string, fonte: string, numero: number): boolean {
  sql(`
    do $$ begin
      insert into public.ai_knowledge_versions
        (id, organization_id, agent_id, knowledge_source_id, version_number, status)
      values ('${id}', '${ORG}', '${AGENTE}', ${fonte}, ${numero}, 'building');
    exception when others then null; end $$;
    select 1;
  `);
  return sql(`select count(*) from public.ai_knowledge_versions where id = '${id}';`)
    .split("\n").pop() === "1";
}

const ORG = "b0b0b0b0-0000-4000-8000-00000000000a";
const AGENTE = "b0b0b0b0-2222-4000-8000-00000000000a";
const FONTE_A = "b0b0b0b0-3333-4000-8000-00000000000a";
const FONTE_B = "b0b0b0b0-3333-4000-8000-00000000000b";

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'acervo-inv', 'Acervo Invariant', 'Acervo') on conflict (id) do nothing;

    insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENTE}', '${ORG}', 'Agente do invariante', '') on conflict (id) do nothing;

    insert into public.ai_knowledge_sources
      (id, organization_id, agent_id, source_type, name, status, is_active)
    values
      ('${FONTE_A}', '${ORG}', '${AGENTE}', 'documento', 'Material A', 'ready', true),
      ('${FONTE_B}', '${ORG}', '${AGENTE}', 'documento', 'Material B', 'ready', true)
      on conflict (id) do nothing;
  `);
});

describe("ai_knowledge_versions — o número da versão conta por MATERIAL", () => {
  it("o primeiro material do agente indexa (controle positivo)", () => {
    const ok = tentarInserirVersao("b0b0b0b0-4444-4000-8000-00000000000a", `'${FONTE_A}'`, 1);
    expect(ok, "nem o primeiro material entrou — a sonda está cega").toBe(true);
  });

  it("o SEGUNDO material do mesmo agente também indexa — era exatamente isto que falhava", () => {
    const ok = tentarInserirVersao("b0b0b0b0-4444-4000-8000-00000000000b", `'${FONTE_B}'`, 1);
    expect(ok, "o segundo material do agente continua colidindo com o primeiro").toBe(true);
  });

  it("a MESMA fonte não repete número — o invariante que se preserva", () => {
    const ok = tentarInserirVersao("b0b0b0b0-4444-4000-8000-00000000000c", `'${FONTE_A}'`, 1);
    expect(ok, "a mesma fonte conseguiu repetir version_number").toBe(false);
  });

  it("versão LEGADA (fonte NULL) segue única por agente", () => {
    const primeira = tentarInserirVersao("b0b0b0b0-5555-4000-8000-00000000000a", "null", 90);
    expect(primeira, "a versão legada nem entrou — sonda cega").toBe(true);

    const repetida = tentarInserirVersao("b0b0b0b0-5555-4000-8000-00000000000b", "null", 90);
    expect(repetida, "duas versões legadas com o mesmo número no mesmo agente").toBe(false);
  });
});
