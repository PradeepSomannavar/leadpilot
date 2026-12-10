import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { columnExists, countAs, indexExists, sql } from "./gov-helpers";

const org = randomUUID();
const orgB = randomUUID();
const admin = randomUUID();
const agent = randomUUID();
const viewer = randomUUID();
const adminB = randomUUID();
const contact = randomUUID();
const man = randomUUID();
const manB = randomUUID();
const PROTOCOL = "OUV-20261028-AAAABBBB";
const PROTOCOL_B = "OUV-20261028-AAAABBBB";

beforeAll(() => {
  sql(`select public.fn_ouvidoria_provisionar();`);
  sql(`insert into auth.users (id, email) values
      ('${admin}', 'ouv-admin-a@invariant.test'),
      ('${agent}', 'ouv-agent-a@invariant.test'),
      ('${viewer}', 'ouv-viewer-a@invariant.test'),
      ('${adminB}', 'ouv-admin-b@invariant.test');`);
  sql(`insert into organizations (id, slug, legal_name, display_name) values
      ('${org}', 'ouv-${org}', 'Ouvidoria A', 'Ouv A'),
      ('${orgB}', 'ouv-${orgB}', 'Ouvidoria B', 'Ouv B');
    insert into user_organizations (user_id, organization_id, role, accepted_at) values
      ('${admin}', '${org}', 'admin', now()),
      ('${agent}', '${org}', 'agent', now()),
      ('${viewer}', '${org}', 'viewer', now()),
      ('${adminB}', '${orgB}', 'admin', now());
    insert into contacts (id, organization_id, display_name)
      values ('${contact}', '${org}', 'Quem reclamou');`);


  sql(`insert into ouvidoria_manifestacoes
      (id, organization_id, protocolo, canal, texto, contact_id)
      values
      ('${man}', '${org}', '${PROTOCOL}', 'whatsapp', 'Relato privado da empresa A.', '${contact}'),
      ('${manB}', '${orgB}', '${PROTOCOL_B}', 'telefone', 'Relato privado da empresa B.', null);`);
});

describe("Ouviria_manifestacoes: reading by role and by organization", () => {
  it("admin reads the organization's own statement and NOT the other's", () => {
    expect(countAs(admin, `select count(*) from ouvidoria_manifestacoes where id = '${man}';`)).toBe(1);
    expect(countAs(admin, `select count(*) from ouvidoria_manifestacoes where id = '${manB}';`)).toBe(0);
    expect(countAs(adminB, `select count(*) from ouvidoria_manifestacoes where id = '${man}';`)).toBe(0);
    expect(countAs(adminB, `select count(*) from ouvidoria_manifestacoes where id = '${manB}';`)).toBe(1);
  });

  it("agent and viewer from the SAME organization don't read anything", () => {
    for (const user of [agent, viewer]) {
      expect(countAs(user, `select count(*) from ouvidoria_manifestacoes;`)).toBe(0);
    }
  });

  it("no row escapes without filter: the entire table seen by A's admin is only A's", () => {
    expect(countAs(admin, `select count(*) from ouvidoria_manifestacoes;`)).toBe(1);
  });
});

describe("Ouviria_manifestacoes: written only by service_role", () => {
  it("authenticated does not have insert/update/delete; anon doesn't read; service_role has", () => {
    expect(
      sql(`select has_table_privilege('authenticated','public.ouvidoria_manifestacoes','insert'),
        has_table_privilege('authenticated','public.ouvidoria_manifestacoes','update'),
        has_table_privilege('authenticated','public.ouvidoria_manifestacoes','delete'),
        has_table_privilege('anon','public.ouvidoria_manifestacoes','select'),
        has_table_privilege('service_role','public.ouvidoria_manifestacoes','insert'),
        has_table_privilege('service_role','public.ouvidoria_manifestacoes','update');`),


    ).toBe("f|f|f|f|t|t");
    expect(sql(`select has_table_privilege('authenticated','public.ouvidoria_manifestacoes','select');`)).toBe("t");
  });

  it("the organization admin CANNOT change or delete via PostgREST", () => {
    expect(() =>
      sql(`set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${admin}"}', false);
        update ouvidoria_manifestacoes set texto = 'reescrito' where id = '${man}';`),
    ).toThrow(/permission denied/);
    expect(() =>
      sql(`set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${admin}"}', false);
        delete from ouvidoria_manifestacoes where id = '${man}';`),
    ).toThrow(/permission denied/);

    expect(sql(`select texto from ouvidoria_manifestacoes where id = '${man}';`)).toBe("Relato privado da empresa A.");
  });

  it("service_role writes: is the channel path", () => {
    const newValue = randomUUID();
    sql(`set role service_role;
      insert into ouvidoria_manifestacoes (id, organization_id, protocolo, canal, texto)
        values ('${newValue}', '${org}', 'OUV-20261028-CCCCDDDD', 'web', 'Relato gravado pelo canal.');
      reset role;`);
    expect(sql(`select count(*) from ouvidoria_manifestacoes where id = '${newValue}';`)).toBe("1");
    sql(`delete from ouvidoria_manifestacoes where id = '${newValue}';`);
  });
});

describe("Ouviria_manifestacoes: protocol, form and contact cycle", () => {
  it("the protocol is unique PER ORGANIZATION — the same company does not repeat it, different companies do", () => {

    expect(() =>
      sql(`insert into ouvidoria_manifestacoes (organization_id, protocolo, canal, texto)
        values ('${org}', '${PROTOCOL}', 'web', 'Protocolo repetido na mesma empresa.');`),
    ).toThrow(/ouvidoria_manifestacoes_protocolo_org_idx/);

    expect(sql(`select count(*) from ouvidoria_manifestacoes where protocolo = '${PROTOCOL}';`)).toBe("2");
  });

  it("protocol out of server form is refused by CHECK", () => {
    for (const invented of ["OUV-123", "12345", "OUV-20261028-zzzzzzzz", "' OR 1=1 --"]) {
      expect(() =>
        sql(`insert into ouvidoria_manifestacoes (organization_id, protocolo, canal, texto)
          values ('${org}', $prot$${invented}$prot$, 'web', 'Protocolo digitado à mão.');`),
      ).toThrow(/check constraint/);
    }
  });

  it("channel and status outside the set are rejected; `recebida` is born", () => {
    expect(() =>
      sql(`insert into ouvidoria_manifestacoes (organization_id, protocolo, canal, texto)
        values ('${org}', 'OUV-20261028-EEEEFFFF', 'pombo-correio', 'Canal inventado.');`),
    ).toThrow(/check constraint/);
    expect(() =>
      sql(`insert into ouvidoria_manifestacoes (organization_id, protocolo, canal, texto, status)
        values ('${org}', 'OUV-20261028-EEEEFFFF', 'web', 'Status inventado.', 'arquivada');`),
    ).toThrow(/check constraint/);
    expect(sql(`select status from ouvidoria_manifestacoes where id = '${man}';`)).toBe("recebida");
  });

  it("empty text is rejected (manifestation without a report is not a manifestation)", () => {
    expect(() =>
      sql(`insert into ouvidoria_manifestacoes (organization_id, protocolo, canal, texto)
        values ('${org}', 'OUV-20261028-EEEEFFFF', 'web', '   ');`),
    ).toThrow(/check constraint/);
  });

  it("deleting the contact DOES NOT delete the manifestation: the protocol survives (set null)", () => {
    expect(sql(`select contact_id is not null from ouvidoria_manifestacoes where id = '${man}';`)).toBe("t");
    sql(`delete from contacts where id = '${contact}';`);
    expect(sql(`select contact_id is null from ouvidoria_manifestacoes where id = '${man}';`)).toBe("t");
    expect(sql(`select count(*) from ouvidoria_manifestacoes where id = '${man}';`)).toBe("1");
  });
});

describe("Ouviria_manifestacoes: the shape of the table after the 10/30 cutoff", () => {
  it("RLS on, indexes in place and column comment applied", () => {
    expect(sql(`select relrowsecurity from pg_class where oid = 'public.ouvidoria_manifestacoes'::regclass;`)).toBe("t");
    expect(indexExists("ouvidoria_manifestacoes_protocolo_org_idx")).toBe(true);
    expect(indexExists("ouvidoria_manifestacoes_org_created_idx")).toBe(true);
    expect(columnExists("ouvidoria_manifestacoes", "protocolo")).toBe(true);
    expect(
      sql(`select coalesce(col_description('public.ouvidoria_manifestacoes'::regclass, attnum) <> '', false)
        from pg_attribute
        where attrelid = 'public.ouvidoria_manifestacoes'::regclass and attname = 'protocolo';`),
    ).toBe("t");
  });

  it("no column, FK or trigger takes the manifestation to the funnel", () => {


    expect(
      sql(`select count(*) from information_schema.columns
        where table_schema = 'public' and table_name = 'ouvidoria_manifestacoes'
          and column_name in ('lead_id', 'pipeline_id', 'stage_id');`),
    ).toBe("0");
    expect(
      sql(`select count(*) from pg_constraint
        where conrelid = 'public.ouvidoria_manifestacoes'::regclass and confrelid = 'public.crm_leads'::regclass;`),
    ).toBe("0");
    expect(
      sql(`select count(*) from pg_trigger
        where tgrelid = 'public.ouvidoria_manifestacoes'::regclass and not tgisinternal;`),
    ).toBe("0");
  });
});
