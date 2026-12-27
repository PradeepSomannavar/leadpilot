import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

function newOrg(slug: string): string {
  sql(`
    insert into public.organizations (slug, legal_name, display_name)
    values ('${slug}', 'inv 0165', 'inv 0165');
  `);
  return sql(`select id from public.organizations where slug = '${slug}'`).trim();
}

function insertSession(org: string, cols: Record<string, string>): string {
  const names = ["organization_id", "webhook_secret_encrypted", ...Object.keys(cols)];
  const vals = [`'${org}'`, `'\\x00'::bytea`, ...Object.values(cols)];
  return sql(`
    insert into public.channel_sessions (${names.join(", ")})
    values (${vals.join(", ")});
    select 'ok';
  `);
}

function errorOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? "") + String(err.message ?? "");
  }
  throw new Error("o INSERT passou — a trava não existe neste banco");
}

describe("0165 · handle collision is impossible, not unlikely", () => {
  it("two ORGANIZATIONS cannot have the same active meta_phone_number_id", () => {
    const a = newOrg(`inv-0165-meta-a-${Date.now()}`);
    const b = newOrg(`inv-0165-meta-b-${Date.now()}`);
    insertSession(a, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-pn'` });

    const error = errorOf(() =>
      insertSession(b, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-pn'` }),
    );
    expect(error).toContain("channel_sessions_meta_phone_number_id_ativo_unique");
  });

  it("two ORGANIZATIONS cannot have the same active zernio_account_id", () => {
    const a = newOrg(`inv-0165-zer-a-${Date.now()}`);
    const b = newOrg(`inv-0165-zer-b-${Date.now()}`);
    insertSession(a, { provider: `'zernio'`, zernio_account_id: `'0165-acc'` });

    const error = errorOf(() =>
      insertSession(b, { provider: `'zernio'`, zernio_account_id: `'0165-acc'` }),
    );
    expect(error).toContain("channel_sessions_zernio_account_id_ativo_unique");
  });

  it("the SAME organization also does not repeat the identifier", () => {
    const org = newOrg(`inv-0165-mesma-${Date.now()}`);
    insertSession(org, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-mesma'` });

    const error = errorOf(() =>
      insertSession(org, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-mesma'` }),
    );
    expect(error).toContain("channel_sessions_meta_phone_number_id_ativo_unique");
  });

  it("ARCHIVED channel releases the identifier — otherwise delete and reconnect hangs", () => {
    const org = newOrg(`inv-0165-arq-${Date.now()}`);
    insertSession(org, {
      provider: `'meta_cloud'`,
      meta_phone_number_id: `'0165-arq'`,
      archived_at: `now()`,
    });
    expect(
      lastLine(insertSession(org, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-arq'` })),
    ).toBe("ok");
  });

  it("the scoped search returns the right organization line, and only it", () => {
    const a = newOrg(`inv-0165-busca-a-${Date.now()}`);
    const b = newOrg(`inv-0165-busca-b-${Date.now()}`);
    insertSession(a, {
      provider: `'meta_cloud'`,
      meta_phone_number_id: `'0165-busca'`,
      archived_at: `now()`,
    });
    insertSession(b, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-busca'` });

    const inOrgB = sql(`select organization_id from public.channel_sessions
                         where organization_id = '${b}'
                           and meta_phone_number_id = '0165-busca'
                           and archived_at is null`);
    expect(inOrgB).toBe(b);


    expect(
      sql(`select count(*) from public.channel_sessions
            where organization_id = '${a}'
              and meta_phone_number_id = '0165-busca'
              and archived_at is null`),
    ).toBe("0");
  });
});

describe("0165 · the index cutout is the same as the query code", () => {
  for (const [column, index] of [
    ["meta_phone_number_id", "channel_sessions_meta_phone_number_id_ativo_unique"],
    ["zernio_account_id", "channel_sessions_zernio_account_id_ativo_unique"],
  ] as const) {
    it(`${index} is UNIQUE and partial in archived_at is null`, () => {
      const def = sql(`select indexdef from pg_indexes
                        where schemaname = 'public' and indexname = '${index}'`);
      expect(def).toContain("CREATE UNIQUE INDEX");
      expect(def).toContain(`(${column})`);
      expect(def).toContain("archived_at IS NULL");
    });
  }
});
