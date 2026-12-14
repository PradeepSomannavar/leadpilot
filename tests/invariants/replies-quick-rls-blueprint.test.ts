import { spawn } from "node:child_process";
import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const container = process.env.TEST_DB_CONTAINER ?? "";


const ORG = "b1e00000-0000-4000-8000-000000000001";
const ORG_AGENT = "b1e00000-0000-4000-8000-000000000002";
const ORG_B = "b1e00000-0000-4000-8000-000000000003";
const ORG_RACE = "b1e00000-0000-4000-8000-000000000004";
const MANAGER = "b1e00000-1111-4000-8000-000000000001";
const AGENT = "b1e00000-1111-4000-8000-000000000002";

const FUNCTION = "public.fn_importar_blueprint_de_respostas_rapidas";

const ITEMS = [
  {
    titulo: "Boas-vindas",
    corpo: "Ola, como podemos ajudar?",
    atalho: "bv",
    mostrar_na_barra: true,
  },
  { titulo: "Audio", corpo: "", atalho: null, mostrar_na_barra: true },
  { titulo: "Deadline", corpo: "Chega em 5 dias.", atalho: null, mostrar_na_barra: false },
];

const call = (org: string) =>
  `select ${FUNCTION}('${org}', '${JSON.stringify(ITEMS)}'::jsonb)::text;`;

const as = (user: string, body: string) => `
  set role authenticated;
  select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
  ${body}
`;

function apply(user: string, org: string): { aplicado: boolean; importadas: number } {
  return JSON.parse(lastLine(sql(as(user, call(org)))));
}

const rowsOf = (org: string) =>
  Number(sql(`select count(*) from public.message_templates where organization_id = '${org}';`));

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${MANAGER}', 'blueprint-manager@invariant.test'),
      ('${AGENT}', 'blueprint-agent@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'blueprint-a', 'Blueprint A', 'Blueprint A'),
      ('${ORG_AGENT}', 'blueprint-agent', 'Blueprint Agent', 'Blueprint Agent'),
      ('${ORG_B}', 'blueprint-b', 'Blueprint B', 'Blueprint B'),
      ('${ORG_RACE}', 'blueprint-corrida', 'Blueprint Corrida', 'Blueprint Corrida')
      on conflict do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER}', '${ORG}', 'manager', now()),
      ('${MANAGER}', '${ORG_RACE}', 'manager', now()),
      ('${AGENT}', '${ORG_AGENT}', 'agent', now())
      on conflict do nothing;
  `);
});

describe("9091 — the function with the role of the caller", () => {
  it("manager applies in the organization itself: shared, in order, with the author", () => {
    expect(apply(MANAGER, ORG)).toEqual({ aplicado: true, importadas: 2 });

    const rows = sql(`
      select string_agg(
        concat_ws('|', title, coalesce(owner_user_id::text, 'null'), ordem::text,
                  midias::text, created_by_user_id::text),
        E'\\n' order by ordem)
        from public.message_templates where organization_id = '${ORG}';
    `);


    expect(rows.split("\n")).toEqual([
      `Boas-vindas|null|0|[]|${MANAGER}`,
      `Deadline|null|2|[]|${MANAGER}`,
    ]);
  });

  it("the second call returns applied=false and does not duplicate", () => {
    expect(rowsOf(ORG)).toBe(2);
    expect(apply(MANAGER, ORG)).toEqual({ aplicado: false, importadas: 0 });
    expect(rowsOf(ORG)).toBe(2);
  });

  it("agent is rejected by RLS and the organization is left empty", () => {
    expect(() => apply(AGENT, ORG_AGENT)).toThrow(/row-level security/);
    expect(rowsOf(ORG_AGENT)).toBe(0);
  });

  it("manager from A with p_org from B is rejected, with zero lines in B", () => {
    expect(() => apply(MANAGER, ORG_B)).toThrow(/row-level security/);
    expect(rowsOf(ORG_B)).toBe(0);
  });

  it("`anon` does not execute: no privilege in the catalog and permission denied in the call", () => {
    expect(sql(`select has_function_privilege('anon', '${FUNCTION}(uuid, jsonb)', 'EXECUTE');`)).toBe(
      "f",
    );
    expect(() => sql(`set role anon; ${call(ORG_B)}`)).toThrow(/permission denied/);
    expect(rowsOf(ORG_B)).toBe(0);
  });
});


function session(name: string, script: string): Promise<{ codigo: number | null; saida: string }> {
  return new Promise((resolves) => {
    const psql = spawn("docker", [
      "exec",
      "-i",
      "-e",
      `PGAPPNAME=${name}`,
      container,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-tA",
      "-f",
      "-",
    ]);
    let output = "";
    psql.stdout.on("data", (piece: Buffer) => (output += piece.toString()));
    psql.stderr.on("data", (piece: Buffer) => (output += piece.toString()));
    psql.on("close", (code) => resolves({ codigo: code, saida: output }));
    psql.stdin.end(script);
  });
}

const resultOf = (output: string) =>
  JSON.parse(output.split("\n").find((row) => row.startsWith('{"aplicado"')) ?? "null");


async function until(query: string): Promise<boolean> {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (sql(query) === "1") return true;
    await new Promise((ready) => setTimeout(ready, 100));
  }
  return false;
}

describe("9091 — two connections at the same time", () => {
  it("the second waits for the lock, sees the organization filled and does not duplicate", async () => {

    const first = session(
      "blueprint-primeira",
      `begin;
       set local role authenticated;
       select set_config('request.jwt.claims', '{"sub":"${MANAGER}"}', true);
       ${call(ORG_RACE)}
       select pg_sleep(6);
       commit;`,
    );
    expect(
      await until(`
        select count(*) from pg_locks l join pg_stat_activity a using (pid)
         where a.application_name = 'blueprint-primeira'
           and l.locktype = 'advisory' and l.granted;`),
    ).toBe(true);

    const second = session("blueprint-segunda", as(MANAGER, call(ORG_RACE)));
    expect(
      await until(`
        select count(*) from pg_stat_activity
         where application_name = 'blueprint-segunda'
           and wait_event_type = 'Lock' and wait_event = 'advisory';`),
    ).toBe(true);

    const [a, b] = await Promise.all([first, second]);
    expect(a.codigo, a.saida).toBe(0);
    expect(b.codigo, b.saida).toBe(0);
    expect(resultOf(a.saida)).toEqual({ aplicado: true, importadas: 2 });
    expect(resultOf(b.saida)).toEqual({ aplicado: false, importadas: 0 });
    expect(rowsOf(ORG_RACE)).toBe(2);
  }, 60_000);
});
