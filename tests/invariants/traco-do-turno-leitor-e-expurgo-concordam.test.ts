import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { COLUNAS_DO_TRACO, reciboDoTraco } from "@/lib/agent-engine/agent/recibo-do-traco";
import { janelaDaLeitura } from "@/lib/retencao/janela-do-traco";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Rode por pnpm test:db no banco efêmero.");
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 1,
});
afterAll(() => pool.end());

const PERSONAL = "Pessoa Sintética traco3201@example.test +5511999032010";
const SECRET = "sk-synthetic-trace-3201-never-used";
type Row = Parameters<typeof reciboDoTraco>[0];

async function withFixture(
  proof: (
    client: pg.PoolClient,
    ids: { orgs: string[]; users: string[]; traces: string[]; contato: string },
  ) => Promise<void>,
) {
  const client = await pool.connect();
  await client.query("begin; set local timezone = 'UTC'");
  try {
    const ids = {
      orgs: [randomUUID(), randomUUID()],
      users: [randomUUID(), randomUUID()],
      traces: [randomUUID(), randomUUID()],
      contato: randomUUID(),
    };
    for (let i = 0; i < 2; i++) {
      await client.query(
        "insert into organizations(id,slug,legal_name,display_name) values($1,$2,'Empresa sintética','Empresa sintética')",
        [ids.orgs[i], `traco-${ids.orgs[i]}`],
      );
      await client.query("insert into auth.users(id,email) values($1,$2)", [
        ids.users[i],
        `${ids.users[i]}@invariant.test`,
      ]);
      await client.query(
        "insert into user_organizations(user_id,organization_id,role,accepted_at) values($1,$2,'manager',now())",
        [ids.users[i], ids.orgs[i]],
      );
      await client.query(
        `insert into agent_turn_traces(id,organization_id,job_id,contact_id,status,error_code,error_message,ferramentas,skills,kb_sources)
        values($1,$2,$3,$4,'failed','TypeError',$5,$6::jsonb,$7::jsonb,'[]')`,
        [
          ids.traces[i],
          ids.orgs[i],
          randomUUID(),
          ids.contato,
          `${PERSONAL} ${SECRET}`,
          JSON.stringify([
            {
              nome: "crm_get_contact",
              estado: "falhou",
              erro: `${PERSONAL} ${SECRET}`,
              duracao_ms: 12,
              body: PERSONAL,
            },
          ]),
          JSON.stringify([{ nome: PERSONAL, versao_id: randomUUID(), gatilho: SECRET }]),
        ],
      );
    }
    await proof(client, ids);
  } finally {
    await client.query("rollback");
    client.release();
  }
}

describe("the technical reader and pruning in real Postgres", () => {
  it("two organizations: RLS and the explicit filter do not allow the same contact to be passed through", async () => {
    await withFixture(async (client, ids) => {
      for (let i = 0; i < 2; i++) {
        await client.query("set local role authenticated");
        await client.query("select set_config('request.jwt.claims',$1,true)", [
          JSON.stringify({ sub: ids.users[i] }),
        ]);
        const visible = await client.query(
          "select id from agent_turn_traces where contact_id=$1",
          [ids.contato],
        );
        expect(visible.rows.map((r) => r.id)).toEqual([ids.traces[i]]);
        const other = await client.query(
          "select id from agent_turn_traces where organization_id=$1 and contact_id=$2",
          [ids.orgs[1 - i], ids.contato],
        );
        expect(other.rows).toEqual([]);
        await client.query("reset role");
      }
    });
  });

  it("the cut in the middle of the day maintains equality and the recent side, and erases the loser of the two tenants", async () => {
    await withFixture(async (client, ids) => {
      const clock = (
        await client.query<{ agora: string; corte: string }>(
          "select now()::text as agora, (now()-make_interval(days=>100))::text as corte",
        )
      ).rows[0];
      if (!clock) throw new Error("O banco não devolveu o relógio da transação");
      const window = janelaDaLeitura({ desde: "2000-01-01" }, 100, new Date(clock.agora));


      expect(window.de.getTime()).toBe(new Date(clock.corte).getTime());
      await client.query(
        "update agent_turn_traces set created_at=now()-make_interval(days=>100)-interval '1 second' where id=any($1::uuid[])",
        [ids.traces],
      );
      const limits = [randomUUID(), randomUUID()];
      for (let i = 0; i < 2; i++)
        await client.query(
          `insert into agent_turn_traces(id,organization_id,job_id,status,created_at)
        values($1,$2,$3,'completed',now()-make_interval(days=>100)+make_interval(secs=>$4))`,
          [limits[i], ids.orgs[0], randomUUID(), i],
        );
      const reading = await client.query(
        "select id from agent_turn_traces where organization_id=$1 and created_at >= $2::timestamptz order by created_at",
        [ids.orgs[0], clock.corte],
      );
      expect(reading.rows.map((r) => r.id)).toEqual(limits);
      await client.query("set local role service_role");
      const removed = await client.query(
        "select public.fn_expurgar_traco_do_turno_vencido(100,10000) as n",
      );
      expect(Number(removed.rows[0].n)).toBeGreaterThanOrEqual(2);
      await client.query("reset role");
      expect(
        (
          await client.query("select id from agent_turn_traces where id=any($1::uuid[])", [
            ids.traces,
          ])
        ).rows,
      ).toEqual([]);
      expect(
        (
          await client.query(
            "select id from agent_turn_traces where id=any($1::uuid[]) order by created_at",
            [limits],
          )
        ).rows.map((r) => r.id),
      ).toEqual(limits);
    });
  });

  it("personal content actually saved in the legacy does not come out through the projected receipt", async () => {
    await withFixture(async (client, ids) => {
      expect(
        (
          await client.query("select error_message from agent_turn_traces where id=$1", [
            ids.traces[0],
          ])
        ).rows[0].error_message,
      ).toContain(PERSONAL);
      for (let i = 0; i < 2; i++) {
        const rows = await client.query<Row>(
          `select ${COLUNAS_DO_TRACO} from agent_turn_traces where organization_id=$1`,
          [ids.orgs[i]],
        );
        const receipts = rows.rows.map(reciboDoTraco);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({
          id: ids.traces[i],
          error_code: "TypeError",
          ferramentas: [
            { nome: "crm_get_contact", estado: "falhou", erro: "internal_error", duracao_ms: 12 },
          ],
        });
        expect(JSON.stringify(receipts)).not.toContain(PERSONAL);
        expect(JSON.stringify(receipts)).not.toContain(SECRET);
      }
    });
  });
});
