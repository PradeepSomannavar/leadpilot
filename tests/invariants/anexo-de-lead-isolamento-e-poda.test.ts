import { beforeEach, describe, expect, it } from "vitest";

import { countAs, lastLine, sql, writeCountAs } from "./gov-helpers";

const ORG = "32290000-0000-4000-8000-00000000000a";
const ORG_B = "32290000-0000-4000-8000-00000000000b";
const USER = "32290000-1111-4000-8000-00000000000a";
const USER_B = "32290000-1111-4000-8000-00000000000b";
const VIEWER = "32290000-1111-4000-8000-0000000000a2";
const PIPELINEA = "32290000-2222-4000-8000-00000000000a";
const PIPELINEB = "32290000-2222-4000-8000-00000000000b";
const STAGEA = "32290000-3333-4000-8000-00000000000a";
const STAGEB = "32290000-3333-4000-8000-00000000000b";
const LEAD = "32290000-4444-4000-8000-00000000000a";
const LEAD_B = "32290000-4444-4000-8000-00000000000b";
const ATTACHMENT = "32290000-5555-4000-8000-00000000000a";
const ATTACHMENT_B = "32290000-5555-4000-8000-00000000000b";

const ALIVE = `${ORG}/leads/${LEAD}/comprovante/${ATTACHMENT}.pdf`;
const DONEIGHBOR = `${ORG_B}/leads/${LEAD_B}/comprovante/${ATTACHMENT_B}.pdf`;
const ORPHAN = `${ORG}/leads/${LEAD}/comprovante/32290000-6666-4000-8000-000000000001.pdf`;

const account = (q: string) => Number(lastLine(sql(q)));
const inQueue = (path: string) =>
  account(`select count(*) from storage_redaction_queue where bucket = 'internal-media' and object_path = '${path}'`);

function object(name: string, ageDays: number): string {
  return `insert into storage.objects (bucket_id, name, metadata, created_at)
          values ('internal-media', '${name}', '{"size": 4}'::jsonb, now() - interval '${ageDays} days');`;
}

function organization(org: string, user: string, pipeline: string, stage: string, lead: string, suffix: string): string {
  return `
    insert into auth.users (id, email) values ('${user}', 'anexo-${suffix}@invariant.test') on conflict do nothing;
    insert into organizations (id, slug, legal_name, display_name)
      values ('${org}', 'anexo-lead-${suffix}', 'Anexo ${suffix} LTDA', 'Anexo ${suffix}') on conflict do nothing;
    insert into user_organizations (user_id, organization_id, role, accepted_at)
      values ('${user}', '${org}', 'agent', now()) on conflict do nothing;
    insert into crm_pipelines (id, organization_id, name, slug)
      values ('${pipeline}', '${org}', 'Funil ${suffix}', 'funil-${suffix}') on conflict do nothing;
    insert into crm_stages (id, organization_id, pipeline_id, name, slug, position)
      values ('${stage}', '${org}', '${pipeline}', 'Novo', 'novo', 1000) on conflict do nothing;
    insert into crm_leads (id, organization_id, pipeline_id, stage_id, title)
      values ('${lead}', '${org}', '${pipeline}', '${stage}', 'Negócio ${suffix}') on conflict do nothing;`;
}

function attachment(id: string, org: string, lead: string, path: string): string {
  return `insert into crm_lead_attachments (id, organization_id, lead_id, field_key, file_name, file_size, mime_type, storage_path)
          values ('${id}', '${org}', '${lead}', 'comprovante', 'voucher.pdf', 4, 'application/pdf', '${path}');`;
}

beforeEach(() => {
  sql(`
    insert into storage.buckets (id, name, public) values ('internal-media', 'internal-media', false)
      on conflict (id) do nothing;
    delete from storage_redaction_queue where organization_id in ('${ORG}', '${ORG_B}');
    delete from storage.objects where name like '${ORG}/%' or name like '${ORG_B}/%';
    delete from crm_lead_attachments where organization_id in ('${ORG}', '${ORG_B}');
    ${organization(ORG, USER, PIPELINEA, STAGEA, LEAD, "a")}
    ${organization(ORG_B, USER_B, PIPELINEB, STAGEB, LEAD_B, "b")}
    insert into auth.users (id, email) values ('${VIEWER}', 'anexo-viewer-a@invariant.test') on conflict do nothing;
    insert into user_organizations (user_id, organization_id, role, accepted_at)
      values ('${VIEWER}', '${ORG}', 'viewer', now()) on conflict do nothing;
    ${attachment(ATTACHMENT, ORG, LEAD, ALIVE)}
    ${attachment(ATTACHMENT_B, ORG_B, LEAD_B, DONEIGHBOR)}
  `);
});

describe("crm_lead_attachments — isolation between organizations", () => {
  it("the member reads the attachment from his own organization and zero from his neighbor", () => {
    expect(countAs(USER, "select count(*) from crm_lead_attachments;")).toBe(1);
    expect(countAs(USER, `select count(*) from crm_lead_attachments where organization_id = '${ORG_B}';`)).toBe(0);
    expect(countAs(USER_B, `select count(*) from crm_lead_attachments where organization_id = '${ORG}';`)).toBe(0);
  });

  it("the member does not record, change or delete the neighbor's line", () => {
    expect(
      writeCountAs(
        USER,
        `insert into crm_lead_attachments (organization_id, lead_id, field_key, file_name, storage_path)
           values ('${ORG_B}', '${LEAD_B}', 'comprovante', 'intruso.pdf', '${ORG_B}/leads/${LEAD_B}/x/y.pdf')`,
      ),
    ).toBe(0);
    expect(writeCountAs(USER, `update crm_lead_attachments set file_name = 'trocado' where id = '${ATTACHMENT_B}'`)).toBe(0);
    expect(writeCountAs(USER, `delete from crm_lead_attachments where id = '${ATTACHMENT_B}'`)).toBe(0);
    expect(lastLine(sql(`select file_name from crm_lead_attachments where id = '${ATTACHMENT_B}';`))).toBe("voucher.pdf");
  });

  it("the viewer reads, but does not attach or delete in the organization itself", () => {
    expect(countAs(VIEWER, "select count(*) from crm_lead_attachments;")).toBe(1);
    expect(
      writeCountAs(
        VIEWER,
        `insert into crm_lead_attachments (organization_id, lead_id, field_key, file_name, storage_path)
           values ('${ORG}', '${LEAD}', 'comprovante', 'viewer.pdf', '${ORG}/leads/${LEAD}/x/v.pdf')`,
      ),
    ).toBe(0);
    expect(writeCountAs(VIEWER, `delete from crm_lead_attachments where id = '${ATTACHMENT}'`)).toBe(0);

    expect(writeCountAs(USER, `delete from crm_lead_attachments where id = '${ATTACHMENT}'`)).toBe(1);
  });

  it("anon does not have read privileges on the table", () => {
    expect(lastLine(sql(`select has_table_privilege('anon', 'public.crm_lead_attachments', 'select');`))).toBe("f");
  });
});

describe("crm_lead_attachments — media pruning (step 2b)", () => {
  it("the living attachment remains; business prefix orphan enters internal-media queue", () => {
    sql(`${object(ALIVE, 5)}${object(ORPHAN, 5)}`);
    sql(`select public.fn_enfileirar_midia_vencida(500);`);

    expect(inQueue(ORPHAN)).toBe(1);
    expect(inQueue(ALIVE)).toBe(0);
  });

  it("the deleted business cascades the line and the file becomes an orphan", () => {
    sql(`${object(ALIVE, 5)}`);
    sql(`delete from crm_leads where id = '${LEAD}';`);
    expect(account(`select count(*) from crm_lead_attachments where id = '${ATTACHMENT}'`)).toBe(0);

    sql(`select public.fn_enfileirar_midia_vencida(500);`);
    expect(inQueue(ALIVE)).toBe(1);
  });
});
