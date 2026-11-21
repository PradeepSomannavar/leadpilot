import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";

import {
  buildCompromissosBlock,
  compromissosDoContato,
} from "@/lib/agent-engine/agent/compromissos-do-contato";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}

const PORT = Number(process.env.TEST_DB_PORT ?? 54329);
const pool = new pg.Pool({
  host: "127.0.0.1",
  port: PORT,
  user: "postgres",
  password: "postgres",
  database: "postgres",
});

const ORG_A = "c0a1a545-0000-4000-8000-00000000000a";
const ORG_B = "c0a1a545-0000-4000-8000-00000000000b";

const AGORA = new Date("2026-01-01T12:00:00.000Z");
const TITULO_DA_B = "Retorno da cliente da B";
const TITULO_DA_A = "Avaliação do cliente da A";

let contatoDaB = "";
let contatoDaA = "";

beforeAll(async () => {
  for (const [id, slug] of [
    [ORG_A, "compromisso-cross-a"],
    [ORG_B, "compromisso-cross-b"],
  ] as const) {
    await pool.query(
      `insert into organizations (id, slug, legal_name, display_name)
       values ($1, $2, 'Compromisso Cross LTDA', 'Compromisso Cross') on conflict (id) do nothing`,
      [id, slug],
    );
  }

  const b = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name) values ($1, 'Cliente da B') returning id`,
    [ORG_B],
  );
  contatoDaB = b.rows[0]!.id;

  const a = await pool.query<{ id: string }>(
    `insert into contacts (organization_id, name) values ($1, 'Cliente da A') returning id`,
    [ORG_A],
  );
  contatoDaA = a.rows[0]!.id;

  for (const [org, contato, titulo] of [
    [ORG_B, contatoDaB, TITULO_DA_B],
    [ORG_A, contatoDaA, TITULO_DA_A],
  ] as const) {
    await pool.query(
      `insert into calendar_appointments (organization_id, contact_id, title, starts_at, ends_at, status)
       values ($1, $2, $3, '2030-03-10 14:00:00+00', '2030-03-10 15:00:00+00', 'confirmed')`,
      [org, contato, titulo],
    );
  }
});

afterAll(async () => {
  await pool.end();
});

describe("compromissos do contato, com duas organizações no banco", () => {
  it("o cenário está montado: cada organização tem um contato com um compromisso futuro", async () => {
    // Sem isto, o caso cruzado passa verde medindo um banco vazio.
    expect(contatoDaA).not.toBe("");
    expect(contatoDaB).not.toBe("");
    const { rows } = await pool.query<{ organization_id: string; n: string }>(
      `select organization_id, count(*)::text as n from calendar_appointments
        where organization_id in ($1, $2) group by organization_id order by organization_id`,
      [ORG_A, ORG_B],
    );
    expect(rows.map((r) => [r.organization_id, r.n])).toEqual([
      [ORG_A, "1"],
      [ORG_B, "1"],
    ]);
  });

  it("controle positivo: a organização dona lê o compromisso do próprio contato", async () => {
    // Sem este caso, uma consulta que não devolvesse NADA deixaria o caso cruzado
    // verde pelo motivo errado.
    const daB = await compromissosDoContato(pool, ORG_B, contatoDaB, AGORA);
    expect(daB.map((c) => c.title)).toEqual([TITULO_DA_B]);

    const blocoDaA = await buildCompromissosBlock(pool, ORG_A, contatoDaA, AGORA);
    expect(blocoDaA).toContain(TITULO_DA_A);
  });

  it("a organização A, chamada com o contato da B, não lê o compromisso da B", async () => {
    const vazou = await compromissosDoContato(pool, ORG_A, contatoDaB, AGORA);
    expect(
      vazou.map((c) => c.title),
      "o motor da organização A leu compromisso da organização B",
    ).toEqual([]);
  });

  it("e o bloco que vai para o prompt do agente da A fica vazio", async () => {
    // É a função que `inbound-turn.ts` chama com o pool do motor, que ignora RLS.
    const bloco = await buildCompromissosBlock(pool, ORG_A, contatoDaB, AGORA);
    expect(bloco, "o prompt do agente da organização A recebeu compromisso da B").toBe("");
  });
});
