import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN, GOV_ORG, seedGov, sql } from "./gov-helpers";
import { motivoDoErro } from "./psql-transporte";

const REFUSAL = "canal_ligacao_ao_provedor_e_do_servidor";

const OTHER_ORG = "cccccccc-9093-4000-8000-0000000000aa";
const CHANNEL = "cccccccc-9093-4000-8000-000000000001";
const ACCOUNT = "9093".repeat(6);


function rowOfServer(byInstallation = true): string {
  return `
    insert into public.channel_sessions
      (id, organization_id, provider, zernio_account_id, zernio_credencial_da_instalacao,
       zernio_profile_id, zernio_webhook_id, phone_number, webhook_path_token,
       webhook_secret_encrypted, display_name, archived_at)
    values ('${CHANNEL}', '${GOV_ORG}', 'zernio', '${ACCOUNT}', ${byInstallation},
       ${byInstallation ? "'perfil-9093'" : "null"}, 'webhook-9093', '+5511990909093', 'tok-9093-inv',
       '\\x00'::bytea, 'Canal 9093', now());`;
}

const OTHERORGSQL = `
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${OTHER_ORG}', 'inv-9093-outra', 'Inv 9093 Outra', 'Inv 9093 Outra')
      on conflict do nothing;`;

function admin(dml: string, byInstallation = true): string {
  return sql(`
    begin;
    ${OTHERORGSQL}
    ${rowOfServer(byInstallation)}
    set local role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${GOV_ADMIN}","role":"authenticated"}', true) is not null;
    with w as (${dml} returning 1) select 'LINHAS:' || count(*) from w;
    rollback;`);
}

function server(dml: string): string {
  return sql(`
    begin;
    ${OTHERORGSQL}
    ${rowOfServer()}
    set local role service_role;
    with w as (${dml} returning 1) select 'LINHAS:' || count(*) from w;
    rollback;`);
}

function errorOf(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (err) {
    return motivoDoErro(err);
  }
}

beforeAll(() => {
  seedGov();
});

describe("9093: the organization admin does not record the channel connection with the provider", () => {
  it.each([
    ["zernio_account_id", `'${"f".repeat(24)}'`],
    ["zernio_profile_id", `'perfil-de-outra-organizacao'`],
    ["zernio_webhook_id", `'webhook-de-outro-sistema'`],
    ["zernio_credencial_da_instalacao", "false"],
    ["phone_number", `'+5511980000000'`],
  ])("UPDATE of %s on its own line: 42501", (column, value) => {
    const error = errorOf(() =>
      admin(`update public.channel_sessions set ${column} = ${value} where id = '${CHANNEL}'`),
    );
    expect(error, `o admin alterou ${column} SEM erro`).not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it.each([
    ["desarquivar (archived_at = null)", "archived_at = null"],
    ["mudar o arquivamento", "archived_at = now() - interval '1 day'"],
    ["trocar o provedor", "provider = 'zernio_social'"],
    ["trocar a organização", `organization_id = '${OTHER_ORG}'`],
  ])("installation line: %s by bank API: 42501", (label, assignment) => {
    const error = errorOf(() =>
      admin(`update public.channel_sessions set ${assignment} where id = '${CHANNEL}'`),
    );
    expect(error, `o admin conseguiu ${label} SEM erro`).not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it("installation line: DELETE via bank API: 42501", () => {
    const error = errorOf(() => admin(`delete from public.channel_sessions where id = '${CHANNEL}'`));
    expect(error, "o admin apagou a linha da instalação SEM erro").not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it("CONTROL: outside the installation lines, the admin deletes his own line", () => {
    expect(admin(`delete from public.channel_sessions where id = '${CHANNEL}'`, false)).toContain(
      "LINHAS:1",
    );
  });

  it("INSERT of a line pointing to the installation key (archived, outside the unique index): 42501", () => {
    const error = errorOf(() =>
      sql(`
        begin;
        set local role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GOV_ADMIN}","role":"authenticated"}', true) is not null;
        insert into public.channel_sessions
          (organization_id, provider, zernio_account_id, zernio_credencial_da_instalacao,
           zernio_webhook_id, webhook_path_token, webhook_secret_encrypted, archived_at)
        values ('${GOV_ORG}', 'zernio', '${"e".repeat(24)}', true, 'w', 'tok-9093-forjado', '\\x00'::bytea, now());
        rollback;`),
    );
    expect(error, "o admin inseriu a linha SEM erro").not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it("INSERT with just the account, without the pointer: 42501", () => {
    const error = errorOf(() =>
      sql(`
        begin;
        set local role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${GOV_ADMIN}","role":"authenticated"}', true) is not null;
        insert into public.channel_sessions
          (organization_id, provider, zernio_account_id, webhook_path_token, webhook_secret_encrypted, archived_at)
        values ('${GOV_ORG}', 'zernio', '${"e".repeat(24)}', 'tok-9093-forjado-2', '\\x00'::bytea, now());
        rollback;`),
    );
    expect(error, "o admin inseriu a conta SEM erro").not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it("CONTROL: SAME admin renames SAME line", () => {
    expect(
      admin(`update public.channel_sessions set display_name = 'Renomeado' where id = '${CHANNEL}'`),
    ).toContain("LINHAS:1");
  });

  it("CONTROL: outside the installation lines, the telephone number remains editable by the admin", () => {
    expect(
      admin(
        `update public.channel_sessions set phone_number = '+5511980000000' where id = '${CHANNEL}'`,
        false,
      ),
    ).toContain("LINHAS:1");
  });
});

describe("9093: the server (service role) records the connection", () => {
  it("UPDATE of locked columns", () => {
    expect(
      server(`
        update public.channel_sessions
           set zernio_account_id = '${"f".repeat(24)}', zernio_profile_id = 'perfil-novo',
               zernio_webhook_id = 'webhook-novo', phone_number = '+5511980000000'
         where id = '${CHANNEL}'`),
    ).toContain("LINHAS:1");
  });

  it.each([
    ["mudar o arquivamento", "archived_at = now() - interval '1 day'"],
    ["trocar o provedor", "provider = 'zernio_social'"],
    ["trocar a organização", `organization_id = '${OTHER_ORG}'`],
  ])("installation line: %s", (label, assignment) => {
    expect(
      server(`update public.channel_sessions set ${assignment} where id = '${CHANNEL}'`),
    ).toContain("LINHAS:1");
  });

  it("DELETE from the installation line — without `coalesce(new, old)` the deletion would be canceled silently", () => {
    expect(server(`delete from public.channel_sessions where id = '${CHANNEL}'`)).toContain(
      "LINHAS:1",
    );
  });

  it("INSERT of a line by installation", () => {
    expect(
      server(`
        insert into public.channel_sessions
          (organization_id, provider, zernio_account_id, zernio_credencial_da_instalacao,
           zernio_profile_id, zernio_webhook_id, webhook_path_token, webhook_secret_encrypted, archived_at)
        values ('${GOV_ORG}', 'zernio', '${"d".repeat(24)}', true, 'p', 'w', 'tok-9093-servidor',
          '\\x00'::bytea, now())`),
    ).toContain("LINHAS:1");
  });
});

const CHANNEL_OFFICIAL = "cccccccc-9104-4000-8000-000000000001";

const ROWOFICIAL = `
    insert into public.channel_sessions
      (id, organization_id, provider, meta_phone_number_id, meta_waba_id, meta_token_encrypted,
       webhook_path_token, webhook_secret_encrypted, display_name, archived_at)
    values ('${CHANNEL_OFFICIAL}', '${GOV_ORG}', 'meta_cloud', '9104-pn', '9104-conta', '\\x01'::bytea,
       'tok-9104-inv', '\\x00'::bytea, 'Oficial 9104', now());`;

function adminInOfficial(dml: string): string {
  return sql(`
    begin;
    ${ROWOFICIAL}
    set local role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${GOV_ADMIN}","role":"authenticated"}', true) is not null;
    with w as (${dml} returning 1) select 'LINHAS:' || count(*) from w;
    rollback;`);
}

function serverInOfficial(dml: string): string {
  return sql(`
    begin;
    ${ROWOFICIAL}
    set local role service_role;
    with w as (${dml} returning 1) select 'LINHAS:' || count(*) from w;
    rollback;`);
}


function insertionOfficial(column: string | null, value = "null"): string {
  const extra = column ? `, ${column}` : "";
  const v = column ? `, ${value}` : "";
  const provider = column === "meta_phone_number_id" ? "'meta_cloud'" : "'waha'";
  const session = column === "meta_phone_number_id" ? "null" : "'inv-9104-insert'";
  return `insert into public.channel_sessions
      (organization_id, provider, waha_session_name, webhook_path_token, webhook_secret_encrypted, archived_at${extra})
    values ('${GOV_ORG}', ${provider}, ${session}, 'tok-9104-insert', '\\x00'::bytea, now()${v})`;
}

const COLUMNS_OFFICIAL: Array<[string, string]> = [
  ["meta_token_encrypted", "'\\x02'::bytea"],
  ["meta_phone_number_id", "'9104-pn-de-outro'"],
  ["meta_waba_id", "'9104-conta-de-outro'"],
];

describe("9104: Organization admin does not record official number credential", () => {
  it.each(COLUMNS_OFFICIAL)("UPDATE of %s on its own line: 42501", (column, value) => {
    const error = errorOf(() =>
      adminInOfficial(`update public.channel_sessions set ${column} = ${value} where id = '${CHANNEL_OFFICIAL}'`),
    );
    expect(error, `o admin alterou ${column} SEM erro`).not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it("UPDATE that resets the token: 42501 (deleting the channel resets it via the service role)", () => {
    const error = errorOf(() =>
      adminInOfficial(`update public.channel_sessions set meta_token_encrypted = null where id = '${CHANNEL_OFFICIAL}'`),
    );
    expect(error, "o admin zerou o token SEM erro").not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it.each(COLUMNS_OFFICIAL)("INSERT with %s: 42501", (column, value) => {
    const error = errorOf(() => adminInOfficial(insertionOfficial(column, value)));
    expect(error, `o admin inseriu ${column} SEM erro`).not.toBeNull();
    expect(error).toContain(REFUSAL);
  });

  it("CONTROL: SAME admin renames SAME line", () => {
    expect(
      adminInOfficial(`update public.channel_sessions set display_name = 'Renomeado 9104' where id = '${CHANNEL_OFFICIAL}'`),
    ).toContain("LINHAS:1");
  });

  it("CONTROL: rewriting the SAME value is not a change", () => {
    expect(
      adminInOfficial(`
        update public.channel_sessions
           set meta_token_encrypted = meta_token_encrypted, meta_phone_number_id = meta_phone_number_id,
               meta_waba_id = meta_waba_id
         where id = '${CHANNEL_OFFICIAL}'`),
    ).toContain("LINHAS:1");
  });

  it("CONTROL: the SAME admin inserts a row without meta_* columns", () => {
    expect(adminInOfficial(insertionOfficial(null))).toContain("LINHAS:1");
  });
});

describe("9104: the server (service role) writes the official number credential", () => {
  it("UPDATE of the three columns", () => {
    expect(
      serverInOfficial(`
        update public.channel_sessions
           set meta_token_encrypted = '\\x02'::bytea, meta_phone_number_id = '9104-pn-novo',
               meta_waba_id = '9104-conta-nova'
         where id = '${CHANNEL_OFFICIAL}'`),
    ).toContain("LINHAS:1");
  });

  it("UPDATE that resets the token (what deleting the channel does)", () => {
    expect(
      serverInOfficial(`update public.channel_sessions set meta_token_encrypted = null where id = '${CHANNEL_OFFICIAL}'`),
    ).toContain("LINHAS:1");
  });

  it.each(COLUMNS_OFFICIAL)("INSERT with %s", (column, value) => {
    expect(serverInOfficial(insertionOfficial(column, value))).toContain("LINHAS:1");
  });
});
