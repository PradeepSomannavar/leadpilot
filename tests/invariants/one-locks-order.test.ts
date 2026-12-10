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

const ORG = "dddddddd-0000-4000-8000-000000000001";
const SESS = "dddddddd-0000-4000-8000-000000000002";
const SESS_2 = "dddddddd-0000-4000-8000-000000000003";
const C_1 = "dddddddd-3333-4000-8000-000000000001";
const CONV_1 = "dddddddd-4444-4000-8000-000000000001";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Round = { saida: string; erro: string; codigo: number | null; ms: number };

function psql(script: string, stopInError = true): Promise<Round> {
  return new Promise((resolves) => {
    const t0 = Date.now();
    const args = ["exec", "-i", CONTAINER as string, "psql", "-U", "postgres", "-d", "postgres", "-tA"];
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
    delete from contacts where organization_id = '${ORG}';
    delete from channel_sessions where organization_id = '${ORG}';
    delete from organizations where id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'ordem-de-locks-2884', 'Ordem LTDA', 'Ordem');
    insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
      values ('${SESS}', '${ORG}', '\\x00', 'ordem-de-locks-2884'),
             ('${SESS_2}', '${ORG}', '\\x00', 'ordem-de-locks-2884-b');
    insert into contacts (id, organization_id, force_human, is_blocked)
      values ('${C_1}', '${ORG}', false, false);
    insert into conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONV_1}', '${ORG}', '${C_1}', '${SESS}', 'open');
  `);
}

const carimbar = (conv: string) =>
  `select public.fn_mark_conversation_message('${conv}', 'inbound', 'x', now());`;

describe("an order of locks to mark the message and lock the contact (issue #2884)", () => {
  it("⭐ the message in flight and the transition to human do not complete the cycle (the reverse order gives 40P01)", async () => {
    seed();

    const locking = psql(
      `begin;\n` +
        `update public.contacts set name = name where id = '${C_1}';\n` +
        `select pg_sleep(1.5);\n` +
        `update public.contacts set force_human = true where id = '${C_1}';\n` +
        `commit;`,
    );
    await sleep(500);

    const carimbando = psql(carimbar(CONV_1));
    const [ra, rb] = await Promise.all([locking, carimbando]);

    expect(
      count40P01(ra.erro, rb.erro),
      "a mensagem em voo e a passagem para humano fecharam o ciclo AB-BA (40P01): " +
        "a função está travando a CONVERSA antes do CONTATO",
    ).toBe(0);
    expect(ra.codigo, `a passagem para humano não concluiu: ${ra.erro}`).toBe(0);
    expect(rb.codigo, `a marcação da mensagem não concluiu: ${rb.erro}`).toBe(0);

    expect(lastLine(sql(`select force_human::text from public.contacts where id = '${C_1}'`))).toBe(
      "true",
    );
    expect(
      lastLine(sql(`select contato_trava_humano::text from public.conversations where id = '${CONV_1}'`)),
    ).toBe("true");
  });

  it("⭐ burst (stamp × pass for human) runs with ZERO deadlocks", async () => {
    seed();

    const N = 150;
    const carimbos = Array.from({ length: N }, () => carimbar(CONV_1)).join("\n");
    const travas = Array.from(
      { length: N },
      (_, i) => `update public.contacts set force_human = ${i % 2 === 0} where id = '${C_1}';`,
    ).join("\n");

    const [rc, rt] = await Promise.all([psql(carimbos, false), psql(travas, false)]);
    const mortos = count40P01(rc.erro, rt.erro);
    expect(
      mortos,
      `a rajada da reprodução teve ${mortos} deadlock(s) 40P01 — a ordem de locks voltou a ser inversa`,
    ).toBe(0);

    const forceHuman = lastLine(
      sql(`select force_human::text from public.contacts where id = '${C_1}'`),
    );
    const bit = lastLine(
      sql(`select contato_trava_humano::text from public.conversations where id = '${CONV_1}'`),
    );
    expect(bit).toBe(forceHuman);
  });

  it("⭐ new conversation creation is not a victim of contact lock", async () => {
    seed();


    const locking = psql(
      `begin;\n` +
        `update public.contacts set force_human = true where id = '${C_1}';\n` +
        `select pg_sleep(1.2);\n` +
        `commit;`,
    );
    await sleep(300);



    const creating = await psql(
      `select public.fn_upsert_wa_conversation('${ORG}', '${C_1}', '${SESS_2}');`,
    );
    await locking;

    expect(creating.erro, "a criação da conversa entrou em deadlock (40P01)").not.toContain(
      "deadlock",
    );
    expect(creating.codigo, `a criação da conversa não concluiu: ${creating.erro}`).toBe(0);
    expect(
      lastLine(
        sql(
          `select contato_trava_humano::text from public.conversations
            where contact_id = '${C_1}' and channel_session_id = '${SESS_2}'`,
        ),
      ),
      "a conversa nasceu com a leitura ANTIGA do contato (o `for share` da 0658 caiu)",
    ).toBe("true");
  });
});
