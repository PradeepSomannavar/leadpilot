import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

const ORG = "a8470000-0000-4000-8000-000000000847";
const TYPE_ENABLED_BY_OPERADOR = "a8470000-0000-4000-8000-0000000000a1";
const TYPE_OF_HISTORY = "a8470000-0000-4000-8000-0000000000b1";


const TIME_OF_ONE_UPDATE = 300_000;

function reaplicarBaseline(): void {
  const psqlLocal = process.env.TEST_DB_PSQL;
  const container = process.env.TEST_DB_CONTAINER;
  const argsPsql = ["-v", "ON_ERROR_STOP=1", "-q", "-f", "-"];
  const [bin, args] = psqlLocal
    ? [psqlLocal, [process.env.TEST_DB_CONN ?? "postgres://postgres@localhost/postgres", ...argsPsql]]
    : ["docker", ["exec", "-i", container as string, "psql", "-U", "postgres", "-d", "postgres", ...argsPsql]];

  const r = spawnSync(bin, args, {
    input: readFileSync(BASELINE),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  expect(r.error, "não consegui executar o psql").toBeUndefined();
  expect(r.status, `re-aplicar o baseline falhou:\n${r.stderr.slice(-2000)}`).toBe(0);
}

function defaultOfColumn(): string {
  return sql(`
    select column_default from information_schema.columns
     where table_schema = 'public'
       and table_name = 'calendar_event_types'
       and column_name = 'reminder_enabled';
  `);
}

function reminderOf(type: string): string {
  return sql(`select reminder_enabled from public.calendar_event_types where id = '${type}';`);
}

describe("reminder survives an update.sh", () => {
  beforeAll(() => {
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'inv-847-lembrete', 'Lembrete LTDA', 'Lembrete', '{}'::jsonb)
      on conflict (id) do nothing;
    `);
  });

  it(
    "(a) installation that has already updated: the reminder that the operator called remains on",
    () => {


      expect(defaultOfColumn(), "o banco não está no estado de uma instalação atualizada").toBe("false");


      sql(`
        insert into public.calendar_event_types (id, organization_id, name, slug, reminder_enabled)
        values ('${TYPE_ENABLED_BY_OPERADOR}', '${ORG}', 'Consulta', 'consulta-847', true);
      `);
      expect(reminderOf(TYPE_ENABLED_BY_OPERADOR)).toBe("t");

      reaplicarBaseline();

      expect(
        reminderOf(TYPE_ENABLED_BY_OPERADOR),
        "a atualização desligou o lembrete que o operador tinha ligado — o cliente deixa de ser avisado do compromisso, sem erro e sem log",
      ).toBe("t");
      expect(defaultOfColumn()).toBe("false");
    },
    TIME_OF_ONE_UPDATE,
  );

  it(
    "(b) clone from before 0194: the history that no one chose is corrected to off",
    () => {
      sql(`alter table public.calendar_event_types alter column reminder_enabled set default true;`);
      sql(`
        insert into public.calendar_event_types (id, organization_id, name, slug)
        values ('${TYPE_OF_HISTORY}', '${ORG}', 'Retorno', 'retorno-847');
      `);
      expect(defaultOfColumn(), "não consegui montar o clone pré-0194").toBe("true");
      expect(reminderOf(TYPE_OF_HISTORY)).toBe("t");

      reaplicarBaseline();

      expect(
        reminderOf(TYPE_OF_HISTORY),
        "o clone de antes da 0194 não recebeu a correção do histórico — a guarda leu um default que já tinha sido gravado",
      ).toBe("f");
      expect(defaultOfColumn(), "o default não voltou a nascer desligado").toBe("false");
    },
    TIME_OF_ONE_UPDATE,
  );
});
