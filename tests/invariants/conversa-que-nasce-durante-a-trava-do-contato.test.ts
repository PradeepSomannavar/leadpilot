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
const C1 = "aaaaaaaa-0000-4000-8000-00000000f1c1";

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

function psqlAssincrono(script: string): Promise<{ saida: string; ms: number }> {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const p = spawn(
      "docker",
      ["exec", "-i", CONTAINER as string, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-"],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let saida = "";
    let erro = "";
    p.stdout.on("data", (d: Buffer) => (saida += d.toString()));
    p.stderr.on("data", (d: Buffer) => (erro += d.toString()));
    p.on("close", (codigo) => {
      if (codigo === 0) resolve({ saida, ms: Date.now() - t0 });
      else reject(new Error(`psql falhou (${codigo}): ${erro}`));
    });
    p.stdin.end(script);
  });
}

function comTempoNoBanco(chamada: string): string {
  return [
    "select clock_timestamp() as t0 \\gset",
    `${chamada};`,
    "select round(extract(epoch from clock_timestamp() - :'t0'::timestamptz) * 1000);",
  ].join("\n");
}

function semear() {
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
      values ('${C1}', '${ORG}', false, false);
  `);
}

const bitDaConversa = () =>
  lastLine(
    sql(`select coalesce(c.contato_trava_humano::text, '(sem conversa)')
           from public.conversations c where c.contact_id = '${C1}'`),
  );

describe("a conversa que nasce durante a trava do contato (issue #2748)", () => {
  it("⭐ conversa que nasce com force_human EM VOO nasce aguardando (for share)", async () => {
    semear();

    // A sessão que segura o UPDATE (2 s) sem commit.
    const travando = psqlAssincrono(
      `begin;\nupdate public.contacts set force_human = true where id = '${C1}';\nselect pg_sleep(2);\ncommit;`,
    );
    await dormir(600); // a trava já está tomada

    // A sessão que cria a conversa no meio: com `for share` ela espera o commit.
    const nascendo = await psqlAssincrono(
      `select public.fn_upsert_wa_conversation('${ORG}', '${C1}', '${SESS}');`,
    );
    await travando;

    expect(
      bitDaConversa(),
      "a conversa nasceu com a leitura ANTIGA do contato: o `for share` sumiu do gatilho",
    ).toBe("true");
    expect(
      nascendo.ms,
      "a sessão da conversa não esperou o commit da trava — leu sem lock",
    ).toBeGreaterThan(900);
  });

  it("⭐ mensagem em conversa que JÁ existe não espera a trava (o pulo da leitura)", async () => {
    semear();
    // A conversa existe desde antes (upsert com o contato limpo).
    await psqlAssincrono(`select public.fn_upsert_wa_conversation('${ORG}', '${C1}', '${SESS}');`);
    expect(bitDaConversa()).toBe("false");

    const segurando = psqlAssincrono(
      `begin;\nupdate public.contacts set phone_number = phone_number where id = '${C1}';\nselect pg_sleep(2);\ncommit;`,
    );
    await dormir(600);

    // A MESMA mensagem de novo: a conversa existe, o upsert só conflita — não
    // há valor a calcular, e o gatilho não pode pagar a leitura com lock.
    const conflitando = await psqlAssincrono(
      comTempoNoBanco(`select public.fn_upsert_wa_conversation('${ORG}', '${C1}', '${SESS}')`),
    );
    await segurando;

    // O tempo é o do banco, só da chamada: esperar a trava seria esperar o
    // commit da sessão concorrente (o `pg_sleep(2)`), sem a subida do processo.
    const msNoBanco = lastLine(conflitando.saida.trim());
    expect(msNoBanco, "a saída não trouxe o tempo medido no banco").toMatch(/^\d+$/);
    expect(
      Number(msNoBanco),
      "a mensagem em conversa existente esperou a trava — o pulo da leitura caiu",
    ).toBeLessThan(700);
    // E o bit segue o do contato (oupsert de mensagem não mexe nele).
    expect(bitDaConversa()).toBe("false");
  });
});
