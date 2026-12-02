import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { countAs, lastLine, sql, writeCountAs } from "./gov-helpers";

const ORG = "3229a000-0000-4000-8000-00000000000a";
const ORG_B = "3229a000-0000-4000-8000-00000000000b";
const USER = "3229a000-1111-4000-8000-00000000000a";
const COLLEAGUE = "3229a000-1111-4000-8000-0000000000a2";
const USER_B = "3229a000-1111-4000-8000-00000000000b";
const PIPELINEA = "3229a000-2222-4000-8000-00000000000a";
const PIPELINEB = "3229a000-2222-4000-8000-00000000000b";
const STAGEA = "3229a000-3333-4000-8000-00000000000a";
const STAGEB = "3229a000-3333-4000-8000-00000000000b";
const LEAD = "3229a000-4444-4000-8000-00000000000a";
const LEAD_OF_COLLEAGUE = "3229a000-4444-4000-8000-0000000000a2";
const LEAD_B = "3229a000-4444-4000-8000-00000000000b";
const ATTACHMENT_OF_COLLEAGUE = "3229a000-5555-4000-8000-0000000000a2";
const ATTACHMENT_B = "3229a000-5555-4000-8000-00000000000b";

const path = (org: string, lead: string, file = "3229a000-6666-4000-8000-000000000001.pdf") =>
  `${org}/leads/${lead}/comprovante/${file}`;

const RESTRICTION = "crm_lead_attachments_storage_path_check";


function errorOf(script: string): string {
  try {
    sql(script);
    return "";
  } catch (err) {
    return (err as { stderr?: string }).stderr ?? String(err);
  }
}

function authenticated(user: string, dml: string): string {
  return `
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
    ${dml};`;
}

function insert(user: string, lead: string, storagePath: string, fieldKey = "comprovante"): string {
  return errorOf(
    authenticated(
      user,
      `insert into crm_lead_attachments (organization_id, lead_id, field_key, file_name, storage_path)
         values ('${ORG}', '${lead}', '${fieldKey}', 'x.pdf', '${storagePath}')`,
    ),
  );
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${USER}', 'anexo-caminho-a@invariant.test'),
      ('${COLLEAGUE}', 'anexo-caminho-a2@invariant.test'),
      ('${USER_B}', 'anexo-caminho-b@invariant.test')
      on conflict do nothing;
    insert into organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG}', 'anexo-caminho-a', 'Anexo Caminho A LTDA', 'Anexo Caminho A', jsonb_build_object('visibility_mode', 'own')),
      ('${ORG_B}', 'anexo-caminho-b', 'Anexo Caminho B LTDA', 'Anexo Caminho B', '{}'::jsonb)
      on conflict do nothing;
    insert into user_organizations (user_id, organization_id, role, accepted_at) values
      ('${USER}', '${ORG}', 'agent', now()),
      ('${COLLEAGUE}', '${ORG}', 'agent', now()),
      ('${USER_B}', '${ORG_B}', 'agent', now())
      on conflict do nothing;
    insert into crm_pipelines (id, organization_id, name, slug) values
      ('${PIPELINEA}', '${ORG}', 'Funil A', 'funil-caminho-a'),
      ('${PIPELINEB}', '${ORG_B}', 'Funil B', 'funil-caminho-b')
      on conflict do nothing;
    insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values
      ('${STAGEA}', '${ORG}', '${PIPELINEA}', 'Novo', 'novo', 1000),
      ('${STAGEB}', '${ORG_B}', '${PIPELINEB}', 'Novo', 'novo', 1000)
      on conflict do nothing;
    insert into crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id) values
      ('${LEAD}', '${ORG}', '${PIPELINEA}', '${STAGEA}', 'Negócio do A', '${USER}'),
      ('${LEAD_OF_COLLEAGUE}', '${ORG}', '${PIPELINEA}', '${STAGEA}', 'Negócio do colega', '${COLLEAGUE}'),
      ('${LEAD_B}', '${ORG_B}', '${PIPELINEB}', '${STAGEB}', 'Negócio do B', null)
      on conflict do nothing;
  `);
});

beforeEach(() => {
  sql(`
    delete from crm_lead_attachments where organization_id in ('${ORG}', '${ORG_B}');
    insert into crm_lead_attachments (id, organization_id, lead_id, field_key, file_name, storage_path) values
      ('${ATTACHMENT_OF_COLLEAGUE}', '${ORG}', '${LEAD_OF_COLLEAGUE}', 'comprovante', 'colega.pdf',
       '${path(ORG, LEAD_OF_COLLEAGUE, `${ATTACHMENT_OF_COLLEAGUE}.pdf`)}'),
      ('${ATTACHMENT_B}', '${ORG_B}', '${LEAD_B}', 'comprovante', 'b.pdf',
       '${path(ORG_B, LEAD_B, `${ATTACHMENT_B}.pdf`)}');
  `);
});

describe("crm_lead_attachments — the path is attached to the line", () => {
  it("positive control: the path of own business records", () => {
    expect(
      writeCountAs(
        USER,
        `insert into crm_lead_attachments (organization_id, lead_id, field_key, file_name, storage_path)
           values ('${ORG}', '${LEAD}', 'comprovante', 'x.pdf', '${path(ORG, LEAD)}')`,
      ),
    ).toBe(1);
  });

  it("path from another organization is refused", () => {
    expect(insert(USER, LEAD, path(ORG_B, LEAD_B, `${ATTACHMENT_B}.pdf`))).toContain(RESTRICTION);
  });

  it("path from another business of the same organization is refused", () => {
    expect(insert(USER, LEAD, path(ORG, LEAD_OF_COLLEAGUE, `${ATTACHMENT_OF_COLLEAGUE}.pdf`))).toContain(RESTRICTION);
  });

  it("path from another field, or that leaves the prefix by segment, is refused", () => {
    expect(insert(USER, LEAD, `${ORG}/leads/${LEAD}/outro/a.pdf`)).toContain(RESTRICTION);
    expect(
      insert(USER, LEAD, `${ORG}/leads/${LEAD}/comprovante/../../../${ORG_B}/leads/${LEAD_B}/comprovante/${ATTACHMENT_B}.pdf`),
    ).toContain(RESTRICTION);
    expect(insert(USER, LEAD, `${ORG}/leads/${LEAD}/comprovante/..`)).toContain(RESTRICTION);
    expect(insert(USER, LEAD, `${ORG}/leads/${LEAD}/x/y/a.pdf`, "x/y")).toContain(RESTRICTION);
  });

  it("the path does not change after it is recorded — not even for those who ignore RLS", () => {
    const other = path(ORG, LEAD_OF_COLLEAGUE, "3229a000-6666-4000-8000-000000000002.pdf");
    expect(errorOf(`update crm_lead_attachments set storage_path = '${other}' where id = '${ATTACHMENT_OF_COLLEAGUE}';`)).toContain(
      "não muda depois de gravado",
    );

    expect(errorOf(`update crm_lead_attachments set file_name = 'renomeado.pdf' where id = '${ATTACHMENT_OF_COLLEAGUE}';`)).toBe("");
  });
});

describe("crm_lead_attachments — parent business scope", () => {
  it("in 'only yours' mode, the agent does not read a colleague's business attachment; the owner reads", () => {
    expect(countAs(USER, `select count(*) from crm_lead_attachments where id = '${ATTACHMENT_OF_COLLEAGUE}';`)).toBe(0);
    expect(countAs(COLLEAGUE, `select count(*) from crm_lead_attachments where id = '${ATTACHMENT_OF_COLLEAGUE}';`)).toBe(1);
  });

  it("neither attaches nor deletes in colleague's business", () => {
    expect(
      writeCountAs(
        USER,
        `insert into crm_lead_attachments (organization_id, lead_id, field_key, file_name, storage_path)
           values ('${ORG}', '${LEAD_OF_COLLEAGUE}', 'comprovante', 'x.pdf', '${path(ORG, LEAD_OF_COLLEAGUE)}')`,
      ),
    ).toBe(0);
    expect(writeCountAs(USER, `delete from crm_lead_attachments where id = '${ATTACHMENT_OF_COLLEAGUE}'`)).toBe(0);
    expect(lastLine(sql(`select count(*) from crm_lead_attachments where id = '${ATTACHMENT_OF_COLLEAGUE}';`))).toBe("1");
  });
});

describe("crm_lead_attachments — reaplicar o baseline", () => {

  it("permissive policies with old names are out; only the current ones remain", () => {
    sql(`
      drop policy if exists tenant_isolation_crm_lead_attachments_all on public.crm_lead_attachments;
      drop policy if exists crm_lead_attachments_tenant_isolate on public.crm_lead_attachments;
      create policy tenant_isolation_crm_lead_attachments_all on public.crm_lead_attachments
        for all to authenticated using (organization_id in (select public.fn_user_org_ids()));
      create policy crm_lead_attachments_tenant_isolate on public.crm_lead_attachments
        for all to authenticated using (organization_id in (select public.fn_user_org_ids()));
    `);

    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const start = baseline.indexOf("-- ---- anexos do campo `file` do negócio (migration 0731");
    expect(start).toBeGreaterThan(-1);
    const end = baseline.indexOf("\n-- ---- ", start + 1);
    sql(baseline.slice(start, end));

    expect(
      sql(
        `select string_agg(policyname, ',' order by policyname) from pg_policies
          where schemaname = 'public' and tablename = 'crm_lead_attachments' and permissive = 'PERMISSIVE';`,
      ),
    ).toBe("tenant_isolation_crm_lead_attachments_select,tenant_isolation_crm_lead_attachments_write");

    expect(insert(USER, LEAD, path(ORG_B, LEAD_B, `${ATTACHMENT_B}.pdf`))).toContain(RESTRICTION);
  });
});
