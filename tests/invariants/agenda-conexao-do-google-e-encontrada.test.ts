import { execFileSync } from "node:child_process";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) {
  throw new Error(
    "TEST_DB_CONTAINER not set — rode esta suíte via `pnpm test:db` (scripts/test-db.sh)",
  );
}
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}


function reasonOfError(err: unknown): string {
  const e = err as { stderr?: Buffer | string; message?: string };
  return String(e.stderr ?? e.message ?? err);
}

const ORG = "cccccccc-0201-4000-8000-000000000001";
const OWNER = "cccccccc-0201-4000-8000-000000000002";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values ('${OWNER}', 'dono-conexao@deskcomm.test')
      on conflict (id) do nothing;
    insert into public.organizations (id, slug, display_name, legal_name)
      values ('${ORG}', 'org-conexao-google', 'Org Conexão', 'Org Conexão')
      on conflict (id) do nothing;
    delete from public.calendar_connections where organization_id = '${ORG}';
  `);
});

afterAll(() => {
  sql(`delete from public.calendar_connections where organization_id = '${ORG}';`);
});

describe("the Google connection provider", () => {
  it("CHECK PROHIBITS the value that the three queries were looking for", () => {
    const error = (() => {
      try {
        sql(`
          insert into public.calendar_connections
            (organization_id, user_id, provider, status, account_email)
          values ('${ORG}', '${OWNER}', 'google', 'healthy', 'x@y.z');
        `);
        return null;
      } catch (err) {
        return reasonOfError(err);
      }
    })();
    expect(error, "o banco aceitou provider='google' — o CHECK deixou de proteger").not.toBeNull();
    expect(error).toContain("calendar_connections_provider_check");
  });

  it("the connection recorded by the callback is FOUND by the worker predicate", () => {
    sql(`
      insert into public.calendar_connections
        (organization_id, user_id, provider, status, account_email, oauth_access_token_encrypted)
      values ('${ORG}', '${OWNER}', 'google_calendar', 'healthy', 'dono@clinica.com.br', '\\xDEADBEEF')
      on conflict do nothing;
    `);

    const achadas = sql(`
      select count(*) from public.calendar_connections
       where organization_id = '${ORG}'
         and user_id = '${OWNER}'
         and provider = 'google_calendar'
         and status = 'healthy';
    `).trim();
    expect(
      achadas,
      "o worker não encontraria a conexão que o callback acabou de gravar — é o " +
        "defeito da v1.9.0: a ida CRM→Google nunca saía, e sem rastro nenhum",
    ).toBe("1");
  });

  it("the old value does not find the new line — the divergence was total", () => {
    const withValueOld = sql(`
      select count(*) from public.calendar_connections
       where organization_id = '${ORG}'
         and user_id = '${OWNER}'
         and provider = 'google'
         and status = 'healthy';
    `).trim();
    expect(withValueOld, "o valor antigo achou linha — o CHECK deixou de valer").toBe("0");
  });
});
