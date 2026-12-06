import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";

import { createPort } from "@/lib/db";
import { generateOccurrences } from "@/lib/tarefas/recorrencia";

if (!process.env.TEST_DB_PORT) throw new Error("TEST_DB_PORT ausente — execute pnpm test:db");

const pool = new Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT}/postgres`,
  max: 4,
});


const db = createPort(pool);

afterAll(async () => {
  await pool.end();
});


const ORG_SP = "e4595000-0000-4000-8000-00000000000a";
const ORG_MA = "e4595000-0000-4000-8000-00000000000b";


const SECOND_8_H = new Date("2026-11-16T11:00:00.000Z");

const RULE_SECOND_9_H = { dias: [1], hora: 9, ativa: true };

async function createTask(organizationId: string, titulo: string, recurrence: unknown): Promise<string> {
  const [row] = await db.query<{ id: string }>(
    `insert into crm_tasks (organization_id, title, recurrence)
     values ($1, $2, $3::jsonb)
     returning id`,
    [organizationId, titulo, recurrence === null ? null : JSON.stringify(recurrence)],
  );
  if (!row) throw new Error("insert da série não devolveu id");
  return row.id;
}

async function incidentsOf(seriesId: string) {
  return db.query<{ due_date: Date; recurrence: unknown; title: string; status: string }>(
    `select due_date, recurrence, title, status
       from crm_tasks
      where recurrence_source_id = $1
      order by due_date`,
    [seriesId],
  );
}

beforeAll(async () => {
  await pool.query(
    `insert into organizations (id, slug, legal_name, display_name, settings, timezone)
     values ($1, 'recorrencia-4595-sp', 'Org SP', 'Org SP', '{}'::jsonb, 'America/Sao_Paulo'),
            ($2, 'recorrencia-4595-ma', 'Org MA', 'Org MA', '{}'::jsonb, 'America/Manaus')`,
    [ORG_SP, ORG_MA],
  );
});

describe("the series Monday at 9am", () => {
  it("generates the next second, and running again in the same minute does not double", async () => {
    const series = await createTask(ORG_SP, "Ligar para a carteira", RULE_SECOND_9_H);

    await generateOccurrences(db, SECOND_8_H);
    const afterOfFirst = await incidentsOf(series);
    expect(afterOfFirst).toHaveLength(1);



    expect(afterOfFirst[0]!.due_date.toISOString()).toBe("2026-11-16T12:00:00.000Z");
    expect(afterOfFirst[0]!.status).toBe("pending");
    expect(afterOfFirst[0]!.recurrence).toBeNull();



    const second = await generateOccurrences(db, SECOND_8_H);
    expect(second.criadas).toBe(0);
    expect(await incidentsOf(series)).toHaveLength(1);
  });

  it("two COMPETITION rounds record only one — the only index is the one who slashes", async () => {
    const series = await createTask(ORG_SP, "Conferir a agenda do dia", RULE_SECOND_9_H);
    await Promise.all([generateOccurrences(db, SECOND_8_H), generateOccurrences(db, SECOND_8_H)]);
    expect(await incidentsOf(series)).toHaveLength(1);

    const [existing] = await incidentsOf(series);
    const duplicate = await pool
      .query(
        `insert into crm_tasks (organization_id, title, due_date, recurrence_source_id)
         values ($1, 'duplicata', $2, $3)`,
        [ORG_SP, existing!.due_date, series],
      )
      .then(() => null)
      .catch((error: { code?: string }) => error);
    expect(duplicate?.code).toBe("23505");
  });
});

describe("which NEVER happens", () => {
  it("task without recurrence is not generated (this is the case for the entire history)", async () => {
    const avulsa = await createTask(ORG_SP, "Revisar os textos do agente", null);
    await generateOccurrences(db, SECOND_8_H);
    expect(await incidentsOf(avulsa)).toHaveLength(0);
  });

  it("series off stops generating", async () => {
    const disabled = await createTask(ORG_SP, "Religar a carteira antiga", {
      ...RULE_SECOND_9_H,
      ativa: false,
    });
    await generateOccurrences(db, SECOND_8_H);
    expect(await incidentsOf(disabled)).toHaveLength(0);
  });

  it("organization series PARADA does not generate — suspension is valid for recurrence", async () => {
    const stopped = await createTask(ORG_MA, "Carteira da org suspensa", RULE_SECOND_9_H);

    await generateOccurrences(db, SECOND_8_H, new Set([ORG_MA]));

    expect(await incidentsOf(stopped)).toHaveLength(0);
  });
});

describe("the axis is that of the organization", () => {
  it("the same 9am rule becomes 13:00Z in Manaus and 12:00Z in Brasília", async () => {
    const inManaus = await createTask(ORG_MA, "Ligar para a carteira do Norte", RULE_SECOND_9_H);
    await generateOccurrences(db, SECOND_8_H);

    const [incident] = await incidentsOf(inManaus);
    expect(incident).toBeDefined();


    expect(incident!.due_date.toISOString()).toBe("2026-11-16T13:00:00.000Z");
  });
});
