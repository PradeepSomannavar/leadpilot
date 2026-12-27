// @vitest-environment node
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const CONTAINER = process.env.TEST_DB_CONTAINER;
if (!CONTAINER) {
  throw new Error(
    "TEST_DB_CONTAINER not set — run this suite via `pnpm test:db` (scripts/test-db.sh)",
  );
}

const ORG = "eeeeeeee-0000-4000-8000-000000000001";
const SESS = "eeeeeeee-0000-4000-8000-000000000002";
const SESS_2 = "eeeeeeee-0000-4000-8000-000000000003";
const C_1 = "eeeeeeee-2222-4000-8000-000000000001";
const C_2 = "eeeeeeee-2222-4000-8000-000000000002";
const CONV_1 = "eeeeeeee-4444-4000-8000-000000000001";
const CONV_2 = "eeeeeeee-4444-4000-8000-000000000002";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Round = { saida: string; erro: string; codigo: number | null; ms: number };


function psql(script: string, stopInError = true): Promise<Round> {
  return new Promise((resolves) => {
    const t0 = Date.now();
    const args = [
      "exec",
      "-i",
      CONTAINER as string,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-tA",
    ];
    if (stopInError) args.push("-v", "ON_ERROR_STOP=1");
    args.push("-f", "-");
    const p = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    let error = "";
    p.stdout.on("data", (d: Buffer) => (output += d.toString()));
    p.stderr.on("data", (d: Buffer) => (error += d.toString()));
    p.on("close", (code) => resolves({ saida: output, erro: error, codigo: code, ms: Date.now() - t0 }));
    p.stdin.end(script);
  });
}

const count40P01 = (...errors: string[]) =>
  (errors.join("\n").match(/deadlock detected/g) ?? []).length;

function seed() {
  sql(`
    delete from conversations where organization_id = '${ORG}';
    delete from contact_phones where organization_id = '${ORG}';
    delete from contacts where organization_id = '${ORG}';
    delete from channel_sessions where organization_id = '${ORG}';
    delete from organizations where id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'fusao-fichas-2884', 'Fusão LTDA', 'Fusão');
    insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
      values ('${SESS}', '${ORG}', '\\x00', 'fusao-fichas-2884'),
             ('${SESS_2}', '${ORG}', '\\x00', 'fusao-fichas-2884-b');
    insert into contacts (id, organization_id, name, force_human, is_blocked)
      values ('${C_1}', '${ORG}', 'Ficha que fica', false, false),
             ('${C_2}', '${ORG}', 'Ficha absorvida', false, false);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_1}', '${ORG}', '${C_1}', '${SESS}', 'open'),
             ('${CONV_2}', '${ORG}', '${C_2}', '${SESS_2}', 'open');
  `);
}

describe("token merging follows the unique lock order (issue #2884)", () => {
  it("⭐ the transition to human and the merging of tokens do not close the cycle (the reverse order gives 40P01)", async () => {
    seed();

    const locking = psql(
      `begin;\n` +
        `update public.contacts set name = name where id = '${C_1}';\n` +
        `select pg_sleep(1.5);\n` +
        `update public.contacts set force_human = true where id = '${C_1}';\n` +
        `commit;`,
    );
    await sleep(500);



    const fundindo = psql(
      `select public.fn_mesclar_contatos('${ORG}'::uuid, '${C_1}'::uuid, array['${C_2}']::uuid[]);`,
    );
    const [ra, rb] = await Promise.all([locking, fundindo]);

    expect(
      count40P01(ra.erro, rb.erro),
      "a passagem para humano e a fusão de fichas fecharam o ciclo AB-BA (40P01): " +
        "a fusão está travando as CONVERSAS antes dos CONTATOS",
    ).toBe(0);
    expect(ra.codigo, `a passagem para humano não concluiu: ${ra.erro}`).toBe(0);
    expect(rb.codigo, `a fusão de fichas não concluiu: ${rb.erro}`).toBe(0);


    expect(lastLine(sql(`select force_human::text from public.contacts where id = '${C_1}'`))).toBe(
      "true",
    );
    expect(
      lastLine(sql(`select coalesce(is_merged_into::text,'null') from public.contacts where id = '${C_2}'`)),
    ).toBe(C_1);
    expect(
      lastLine(
        sql(`select contact_id::text from public.conversations where id = '${CONV_2}'`),
      ),
    ).toBe(C_1);
  });

  it("⭐ the order in the installed body: contacts before conversations", () => {
    const body = sql(
      `select prosrc from pg_proc where proname='fn_mesclar_contatos' and pronamespace='public'::regnamespace`,
    );

    const source = body
      .split("\n")
      .map((l) => l.replace(/--.*$/, ""))
      .join(" ")
      .replace(/\s+/g, " ");

    const lockContact = source.indexOf(
      "from public.contacts where id = any(array[p_contato_principal]||p_contatos_secundarios)",
    );
    const lockConversation = source.indexOf(
      "from public.conversations where organization_id=p_organization_id",
    );

    expect(lockContact, "a fusão não trava os CONTATOS por id (a linha sumiu do corpo)").toBeGreaterThan(
      -1,
    );
    expect(lockConversation, "a fusão não trava as CONVERSAS (a linha sumiu do corpo)").toBeGreaterThan(
      -1,
    );
    expect(
      lockContact,
      "a fusão trava as CONVERSAS antes dos CONTATOS — a ordem AB-BA com o gatilho do contato " +
        "e com a fn_mark_conversation_message está de volta",
    ).toBeLessThan(lockConversation);
  });
});
