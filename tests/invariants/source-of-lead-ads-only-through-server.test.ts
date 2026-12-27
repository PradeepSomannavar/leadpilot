import { beforeAll, describe, expect, it } from "vitest";

import { GOV_ADMIN, GOV_MANAGER, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql, writeCountAs } from "./gov-helpers";

const SOURCE = "ffffffff-9320-4000-8000-000000000001";
const SOURCE_PROBE = "ffffffff-9320-4000-8000-000000000002";

function refusal(userId: string, dml: string): string {
  try {
    writeCountAs(userId, dml);
    return "passou";
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? String(err);
    return stderr.includes("webhook_source_meta_server_only") ? "recusada" : stderr;
  }
}

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.webhook_sources (id, organization_id, name, path_token, default_pipeline_id, default_stage_id)
      values ('${SOURCE}', '${GOV_ORG}', 'Anúncios', 'tok-${SOURCE}', '${GOV_PIPELINE}', '${GOV_STAGE}')
      on conflict do nothing;
  `);
});

describe("webhook_sources — the Lead Ads page only changes via the server", () => {
  it("manager does not save the page through the session", () => {
    expect(
      refusal(GOV_MANAGER, `update public.webhook_sources set meta_page_id = '1029384756' where id = '${SOURCE}'`),
    ).toBe("recusada");
  });

  it("neither the admin, nor the token nor the search — the path is the route", () => {
    expect(
      refusal(GOV_ADMIN, `update public.webhook_sources set meta_page_id = '1029384756' where id = '${SOURCE}'`),
    ).toBe("recusada");
    expect(
      refusal(GOV_ADMIN, `update public.webhook_sources set meta_lead_retrieval = true where id = '${SOURCE}'`),
    ).toBe("recusada");
    expect(
      refusal(GOV_ADMIN, `update public.webhook_sources set meta_page_token_encrypted = '\\x00'::bytea where id = '${SOURCE}'`),
    ).toBe("recusada");
  });

  it("new font for the session is not born claiming page", () => {
    expect(
      refusal(
        GOV_MANAGER,
        `insert into public.webhook_sources (id, organization_id, name, path_token, default_pipeline_id, default_stage_id, meta_page_id)
         values ('${SOURCE_PROBE}', '${GOV_ORG}', 'Probe', 'tok-${SOURCE_PROBE}', '${GOV_PIPELINE}', '${GOV_STAGE}', '555')`,
      ),
    ).toBe("recusada");
  });

  it("the rest of the source remains editable by the session", () => {
    expect(writeCountAs(GOV_MANAGER, `update public.webhook_sources set name = 'Anúncios 2' where id = '${SOURCE}'`)).toBe(1);
  });

  it("the server writes the page", () => {
    sql(`update public.webhook_sources set meta_page_id = '1029384756' where id = '${SOURCE}';`);
    const out = sql(`select meta_page_id from public.webhook_sources where id = '${SOURCE}';`);
    expect(out).toContain("1029384756");
    sql(`update public.webhook_sources set meta_page_id = null where id = '${SOURCE}';`);
  });
});
