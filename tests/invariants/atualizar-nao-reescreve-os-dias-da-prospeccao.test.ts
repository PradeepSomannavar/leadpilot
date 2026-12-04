import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

const ORG = "a2699000-0000-4000-8000-000000002699";
const CHANNEL_CHOSE_ALL = "a2699000-0000-4000-8000-0000000000a1";
const CANALWITHOUTDOMINGO = "a2699000-0000-4000-8000-0000000000b1";
const CHANNEL_WITH_SUNDAY = "a2699000-0000-4000-8000-0000000000b2";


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

function channel(id: string, allowSunday: boolean): void {
  sql(`
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
    values ('${id}', '${ORG}', '${id}', '\\x00');
    insert into public.channel_knobs (organization_id, channel_session_id, allow_sunday)
    values ('${ORG}', '${id}', ${allowSunday});
  `);
}

function daysOf(id: string): string {
  return sql(`select prospeccao_dias::text from public.channel_knobs where channel_session_id = '${id}';`);
}

describe("the days of prospecting survive an update.sh", () => {
  beforeAll(() => {
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'inv-2699-dias', 'Dias LTDA', 'Dias', '{}'::jsonb)
      on conflict (id) do nothing;
    `);
  });

  it(
    "(a) Updated installation: all days marked with response Sunday off continue every day",
    () => {
      channel(CHANNEL_CHOSE_ALL, false);
      sql(`update public.channel_knobs set prospeccao_dias = '{0,1,2,3,4,5,6}' where channel_session_id = '${CHANNEL_CHOSE_ALL}';`);
      expect(daysOf(CHANNEL_CHOSE_ALL)).toBe("{0,1,2,3,4,5,6}");

      reaplicarBaseline();

      expect(
        daysOf(CHANNEL_CHOSE_ALL),
        "a atualização tirou o domingo da prospecção que o operador tinha marcado — o update.sh re-amarrou o domingo da resposta ao da prospecção",
      ).toBe("{0,1,2,3,4,5,6}");
    },
    TIME_OF_ONE_UPDATE,
  );

  it(
    "(b) clone from before 0642: those who did not send prospectuses on Sundays from Monday to Saturday, the rest every day",
    () => {
      sql(`alter table public.channel_knobs drop column prospeccao_dias;`);
      channel(CANALWITHOUTDOMINGO, false);
      channel(CHANNEL_WITH_SUNDAY, true);
      expect(
        sql(`
          select count(*) from information_schema.columns
           where table_schema = 'public' and table_name = 'channel_knobs' and column_name = 'prospeccao_dias';
        `),
        "não consegui montar o clone pré-0642",
      ).toBe("0");

      reaplicarBaseline();

      expect(daysOf(CANALWITHOUTDOMINGO), "o clone de antes da 0642 não recebeu o backfill").toBe("{1,2,3,4,5,6}");
      expect(daysOf(CHANNEL_WITH_SUNDAY)).toBe("{0,1,2,3,4,5,6}");
    },
    TIME_OF_ONE_UPDATE,
  );
});
