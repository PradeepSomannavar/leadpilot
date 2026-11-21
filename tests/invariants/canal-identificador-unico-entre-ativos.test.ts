import { describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

function novaOrg(slug: string): string {
  sql(`
    insert into public.organizations (slug, legal_name, display_name)
    values ('${slug}', 'inv 0165', 'inv 0165');
  `);
  return sql(`select id from public.organizations where slug = '${slug}'`).trim();
}

function insertSession(org: string, cols: Record<string, string>): string {
  const nomes = ["organization_id", "webhook_secret_encrypted", ...Object.keys(cols)];
  const vals = [`'${org}'`, `'\\x00'::bytea`, ...Object.values(cols)];
  return sql(`
    insert into public.channel_sessions (${nomes.join(", ")})
    values (${vals.join(", ")});
    select 'ok';
  `);
}

function erroDe(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const err = e as { stderr?: Buffer | string; message?: string };
    return String(err.stderr ?? "") + String(err.message ?? "");
  }
  throw new Error("o INSERT passou — a trava não existe neste banco");
}

describe("0165 · a colisão de identificador é impossível, não improvável", () => {
  it("duas ORGANIZAÇÕES não podem ter o mesmo meta_phone_number_id ativo", () => {
    const a = novaOrg(`inv-0165-meta-a-${Date.now()}`);
    const b = novaOrg(`inv-0165-meta-b-${Date.now()}`);
    insertSession(a, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-pn'` });

    const erro = erroDe(() =>
      insertSession(b, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-pn'` }),
    );
    expect(erro).toContain("channel_sessions_meta_phone_number_id_ativo_unique");
  });

  it("duas ORGANIZAÇÕES não podem ter o mesmo zernio_account_id ativo", () => {
    const a = novaOrg(`inv-0165-zer-a-${Date.now()}`);
    const b = novaOrg(`inv-0165-zer-b-${Date.now()}`);
    insertSession(a, { provider: `'zernio'`, zernio_account_id: `'0165-acc'` });

    const erro = erroDe(() =>
      insertSession(b, { provider: `'zernio'`, zernio_account_id: `'0165-acc'` }),
    );
    expect(erro).toContain("channel_sessions_zernio_account_id_ativo_unique");
  });

  it("a MESMA organização também não repete o identificador", () => {
    const org = novaOrg(`inv-0165-mesma-${Date.now()}`);
    insertSession(org, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-mesma'` });

    const erro = erroDe(() =>
      insertSession(org, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-mesma'` }),
    );
    expect(erro).toContain("channel_sessions_meta_phone_number_id_ativo_unique");
  });

  it("canal ARQUIVADO libera o identificador — senão excluir e reconectar trava", () => {
    const org = novaOrg(`inv-0165-arq-${Date.now()}`);
    insertSession(org, {
      provider: `'meta_cloud'`,
      meta_phone_number_id: `'0165-arq'`,
      archived_at: `now()`,
    });
    expect(
      lastLine(insertSession(org, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-arq'` })),
    ).toBe("ok");
  });

  it("a busca escopada devolve a linha da organização certa, e só ela", () => {
    const a = novaOrg(`inv-0165-busca-a-${Date.now()}`);
    const b = novaOrg(`inv-0165-busca-b-${Date.now()}`);
    insertSession(a, {
      provider: `'meta_cloud'`,
      meta_phone_number_id: `'0165-busca'`,
      archived_at: `now()`,
    });
    insertSession(b, { provider: `'meta_cloud'`, meta_phone_number_id: `'0165-busca'` });

    const naOrgB = sql(`select organization_id from public.channel_sessions
                         where organization_id = '${b}'
                           and meta_phone_number_id = '0165-busca'
                           and archived_at is null`);
    expect(naOrgB).toBe(b);

    // E a organização A — dona da linha ARQUIVADA — não recebe a linha de B.
    expect(
      sql(`select count(*) from public.channel_sessions
            where organization_id = '${a}'
              and meta_phone_number_id = '0165-busca'
              and archived_at is null`),
    ).toBe("0");
  });
});

describe("0165 · o recorte do índice é o mesmo que o código consulta", () => {
  for (const [coluna, indice] of [
    ["meta_phone_number_id", "channel_sessions_meta_phone_number_id_ativo_unique"],
    ["zernio_account_id", "channel_sessions_zernio_account_id_ativo_unique"],
  ] as const) {
    it(`${indice} é ÚNICO e parcial em archived_at is null`, () => {
      const def = sql(`select indexdef from pg_indexes
                        where schemaname = 'public' and indexname = '${indice}'`);
      expect(def).toContain("CREATE UNIQUE INDEX");
      expect(def).toContain(`(${coluna})`);
      expect(def).toContain("archived_at IS NULL");
    });
  }
});
