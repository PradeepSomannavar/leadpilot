// @vitest-environment node
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const CONTAINER = process.env.TEST_DB_CONTAINER;
if (!CONTAINER) {
  throw new Error(
    "TEST_DB_CONTAINER not set — run this suite via `pnpm test:invariants` (scripts/test-db.sh)",
  );
}

const ORG = "aaaaaaaa-0000-4000-8000-00000000f101";
const SESS = "aaaaaaaa-0000-4000-8000-00000000f102";
const C_1 = "aaaaaaaa-0000-4000-8000-00000000f1c1";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function psqlAssincrono(script: string): Promise<{ saida: string; ms: number }> {
  return new Promise((resolves, reject) => {
    const t0 = Date.now();
    const p = spawn(
      "docker",
      ["exec", "-i", CONTAINER as string, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let output = "";
    let error = "";
    p.stdout.on("data", (d: Buffer) => (output += d.toString()));
    p.stderr.on("data", (d: Buffer) => (error += d.toString()));
    p.on("close", (code) => {
      if (code === 0) resolves({ saida: output, ms: Date.now() - t0 });
      else reject(new Error(`psql falhou (${code}): ${error}`));
    });
    p.stdin.end(script);
  });
}

function withTimeInDatabase(call: string): string {
  return [
    "select clock_timestamp() as t0 \\gset",
    `${call};`,
    "select round(extract(epoch from clock_timestamp() - :'t0'::timestamptz) * 1000);",
  ].join("\n");
}

function seed() {
  sql(`
    delete from conversations where organization_id = '${ORG}';
    delete from contacts where organization_id = '${ORG}';
    delete from channel_sessions where organization_id = '${ORG}';
    delete from organizations where id = '${ORG}';
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'corrida-forshare-2748', 'Corrida LTDA', 'Corrida');
    insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name)
      values ('${SESS}', '${ORG}', '\\x00', 'corrida-forshare-2748');
    insert into contacts (id, organization_id, force_human, is_blocked)
      values ('${C_1}', '${ORG}', false, false);
  `);
}

const bitOfConversation = () =>
  lastLine(
    sql(`select coalesce(c.contato_trava_humano::text, '(sem conversa)')
           from public.conversations c where c.contact_id = '${C_1}'`),
  );

describe("the conversation that arises during the contact lock (issue #2748)", () => {
  it("⭐ conversation that is born with force_human IN FLIGHT is born waiting (for share)", async () => {
    seed();


    const locking = psqlAssincrono(
      `begin;\nupdate public.contacts set force_human = true where id = '${C_1}';\nselect pg_sleep(2);\ncommit;`,
    );
    await sleep(600);


    const nascendo = await psqlAssincrono(
      `select public.fn_upsert_wa_conversation('${ORG}', '${C_1}', '${SESS}');`,
    );
    await locking;

    expect(
      bitOfConversation(),
      "a conversa nasceu com a leitura ANTIGA do contato: o `for share` sumiu do gatilho",
    ).toBe("true");
    expect(
      nascendo.ms,
      "a sessão da conversa não esperou o commit da trava — leu sem lock",
    ).toBeGreaterThan(900);
  });

  it("⭐ message in conversation that ALREADY exists does not wait for the lock (skip reading)", async () => {
    seed();

    await psqlAssincrono(`select public.fn_upsert_wa_conversation('${ORG}', '${C_1}', '${SESS}');`);
    expect(bitOfConversation()).toBe("false");

    const segurando = psqlAssincrono(
      `begin;\nupdate public.contacts set phone_number = phone_number where id = '${C_1}';\nselect pg_sleep(2);\ncommit;`,
    );
    await sleep(600);



    const conflitando = await psqlAssincrono(
      withTimeInDatabase(`select public.fn_upsert_wa_conversation('${ORG}', '${C_1}', '${SESS}')`),
    );
    await segurando;



    const msInDatabase = lastLine(conflitando.saida.trim());
    expect(msInDatabase, "a saída não trouxe o tempo medido no banco").toMatch(/^\d+$/);
    expect(
      Number(msInDatabase),
      "a mensagem em conversa existente esperou a trava — o pulo da leitura caiu",
    ).toBeLessThan(700);

    expect(bitOfConversation()).toBe("false");
  });
});
