import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { countAs, sql } from "./gov-helpers";

const orgLocal = randomUUID(), orgB = randomUUID();
const sessLocal = randomUUID(), sessB = randomUUID();
const memberLocal = randomUUID(), memberB = randomUUID();
const impLocal = randomUUID(), impB = randomUUID();

beforeAll(() => {
  sql(`insert into auth.users (id, email) values ('${memberLocal}', 'imp-a@invariant.test'), ('${memberB}', 'imp-b@invariant.test');`);
  for (const [org, sess, member, imp] of [
    [orgLocal, sessLocal, memberLocal, impLocal],
    [orgB, sessB, memberB, impB],
  ] as const) {
    sql(`insert into organizations (id, slug, legal_name, display_name) values ('${org}', '${org}', 'Imp', 'Imp');
      insert into user_organizations (user_id, organization_id, role, accepted_at) values ('${member}', '${org}', 'admin', now());
      insert into channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted) values ('${sess}', '${org}', '${sess}', '\\x00');
      insert into importacoes_de_historico (id, organization_id, channel_session_id, status, dias) values ('${imp}', '${org}', '${sess}', 'rodando', 30);`);
  }
});

describe("historical_imports: RLS and uniqueness", () => {
  it("member reads his own organization's import and not another's", () => {
    expect(countAs(memberLocal, `select count(*) from importacoes_de_historico where id = '${impLocal}';`)).toBe(1);
    expect(countAs(memberLocal, `select count(*) from importacoes_de_historico where id = '${impB}';`)).toBe(0);
    expect(countAs(memberB, `select count(*) from importacoes_de_historico where id = '${impLocal}';`)).toBe(0);
    expect(countAs(memberB, `select count(*) from importacoes_de_historico where id = '${impB}';`)).toBe(1);
  });

  it("written only by service_role: authenticated and anon do not insert, update or delete", () => {
    expect(
      sql(`select has_table_privilege('authenticated','public.importacoes_de_historico','insert'),
        has_table_privilege('authenticated','public.importacoes_de_historico','update'),
        has_table_privilege('authenticated','public.importacoes_de_historico','delete'),
        has_table_privilege('anon','public.importacoes_de_historico','select'),
        has_table_privilege('service_role','public.importacoes_de_historico','insert'),
        has_table_privilege('service_role','public.importacoes_de_historico','update');`),
    ).toBe("f|f|f|f|t|t");
    expect(() =>
      sql(`set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${memberLocal}"}', false);
        update importacoes_de_historico set status = 'cancelada' where id = '${impLocal}';`),
    ).toThrow(/permission denied/);
  });

  it("a single import running per number; closed ones don't count", () => {
    expect(() =>
      sql(`insert into importacoes_de_historico (organization_id, channel_session_id, status, dias) values ('${orgLocal}', '${sessLocal}', 'rodando', 90);`),
    ).toThrow(/importacoes_de_historico_uma_rodando_idx/);
    expect(
      sql(`begin;
        insert into importacoes_de_historico (organization_id, channel_session_id, status, dias) values ('${orgLocal}', '${sessLocal}', 'concluida', 90), ('${orgLocal}', '${sessLocal}', 'erro', 365);
        select count(*) from importacoes_de_historico where channel_session_id = '${sessLocal}';
        rollback;`).split("\n"),
    ).toContain("3");
  });

  it("all four screen periods are accepted, 180 inclusive (0725)", () => {
    expect(
      sql(`begin;
        insert into importacoes_de_historico (organization_id, channel_session_id, status, dias)
          values ('${orgLocal}', '${sessLocal}', 'previa', 30), ('${orgLocal}', '${sessLocal}', 'previa', 90),
                 ('${orgLocal}', '${sessLocal}', 'previa', 180), ('${orgLocal}', '${sessLocal}', 'previa', 365);
        select count(*) from importacoes_de_historico where channel_session_id = '${sessLocal}' and status = 'previa';
        rollback;`).split("\n"),
    ).toContain("4");
  });

  it("days and status outside of the agreement are refused", () => {
    expect(() =>
      sql(`insert into importacoes_de_historico (organization_id, channel_session_id, status, dias) values ('${orgLocal}', '${sessLocal}', 'previa', 60);`),
    ).toThrow(/check constraint/);
    expect(() =>
      sql(`insert into importacoes_de_historico (organization_id, channel_session_id, status, dias) values ('${orgLocal}', '${sessLocal}', 'pausada', 30);`),
    ).toThrow(/check constraint/);
  });
});
