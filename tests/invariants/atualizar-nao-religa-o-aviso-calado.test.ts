import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";

const BASELINE = join(process.cwd(), "supabase", "baseline.sql");

const ORG = "93510000-0000-4000-8000-000000000001";
const USER = "93510000-1111-4000-8000-000000000001";
const CALOU = "93510000-2222-4000-8000-000000000001";
const NOTCALOU = "93510000-2222-4000-8000-000000000002";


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

function caladosOf(id: string): string {
  return sql(`select array_to_string(tipos_calados, ',') from public.push_subscriptions where id = '${id}';`);
}

describe("silent warning survives an update.sh", () => {
  beforeAll(() => {
    sql(`
      insert into auth.users (id, email) values ('${USER}', 'aviso-calado-9351@invariant.test')
      on conflict (id) do nothing;
      insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'inv-9351-aviso-calado', 'Aviso Calado LTDA', 'Aviso Calado', '{}'::jsonb)
      on conflict (id) do nothing;
      insert into public.push_subscriptions (id, organization_id, user_id, endpoint, p256dh, auth, tipos_calados)
      values ('${CALOU}', '${ORG}', '${USER}', 'https://fcm.googleapis.com/fcm/send/inv-9351-calou', 'p', 'a',
              array['message', 'handoff']);
      insert into public.push_subscriptions (id, organization_id, user_id, endpoint, p256dh, auth)
      values ('${NOTCALOU}', '${ORG}', '${USER}', 'https://fcm.googleapis.com/fcm/send/inv-9351-nao-calou', 'p', 'a');
    `);
  });

  it(
    "re-applying the baseline does not change the types that each device has silenced",
    () => {


      expect(caladosOf(CALOU)).toBe("message,handoff");
      expect(caladosOf(NOTCALOU)).toBe("");

      reaplicarBaseline();

      expect(
        caladosOf(CALOU),
        "a atualização religou avisos que o aparelho tinha calado — o celular volta a tocar sem a pessoa ter mexido",
      ).toBe("message,handoff");
      expect(caladosOf(NOTCALOU), "o aparelho que não calou nada deixou de receber algum tipo").toBe("");
    },
    TIME_OF_ONE_UPDATE,
  );
});
