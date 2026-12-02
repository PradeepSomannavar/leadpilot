import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeAll, describe, expect, it } from "vitest";

import { GOV_AGENT_A, GOV_ORG, GOV_PIPELINE, GOV_STAGE, seedGov, sql } from "./gov-helpers";

const CARD_OF_AGENT = "93890000-0000-4000-8000-000000000001";
const CARD_CLONADO = "93890000-0000-4000-8000-000000000002";
const CARD_NEW = "93890000-0000-4000-8000-000000000003";
const ORIGIN_ALHEIA = "93890000-0000-4000-8000-0000000000ff";


function howAgent(dml: string): string | null {
  return tryValue(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${GOV_AGENT_A}","role":"authenticated"}', false);
    ${dml};
  `);
}

function howServer(dml: string): string | null {
  return tryValue(`set role service_role; ${dml};`);
}

function tryValue(script: string): string | null {
  try {
    sql(script);
    return null;
  } catch (error) {
    return (error as { stderr?: string }).stderr ?? String(error);
  }
}

function metadata(id: string): Record<string, unknown> {
  return JSON.parse(sql(`select source_metadata from public.crm_leads where id = '${id}';`)) as Record<
    string,
    unknown
  >;
}

const BOND = `{"lead_id":"${ORIGIN_ALHEIA}","pipeline_id":"${GOV_PIPELINE}"}`;

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id, owner_kind, source_metadata)
      values ('${CARD_OF_AGENT}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Card do agente', '${GOV_AGENT_A}', 'user', '{"canal":"whatsapp"}'),
             ('${CARD_CLONADO}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Clone legítimo', '${GOV_AGENT_A}', 'user',
              '{"canal":"whatsapp","clonado_de":${BOND}}')
      on conflict (id) do nothing;
  `);
});

describe("server-reserved clone keys (9389)", () => {
  it("(a) the session does not write `clonado_de` to its own card — neither in the UPDATE nor in the INSERT", () => {
    const inUpdate = howAgent(
      `update public.crm_leads set source_metadata = source_metadata || '{"clonado_de":${BOND}}'::jsonb
        where id = '${CARD_OF_AGENT}'`,
    );
    expect(inUpdate).toContain("crm_lead_clone_link_reserved");
    expect(metadata(CARD_OF_AGENT)).not.toHaveProperty("clonado_de");

    const inInsert = howAgent(
      `insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id, owner_kind, source_metadata)
         values ('${CARD_NEW}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Card novo', '${GOV_AGENT_A}', 'user',
                 '{"clonado_de":${BOND}}')`,
    );
    expect(inInsert).toContain("crm_lead_clone_link_reserved");
    expect(sql(`select count(*) from public.crm_leads where id = '${CARD_NEW}';`)).toBe("0");
  });

  it("(a) the session does not change or delete the link that the server recorded, and does not record `movido_para`", () => {
    expect(
      howAgent(
        `update public.crm_leads set source_metadata = jsonb_set(source_metadata, '{clonado_de,lead_id}', '"${CARD_OF_AGENT}"')
          where id = '${CARD_CLONADO}'`,
      ),
    ).toContain("crm_lead_clone_link_reserved");
    expect(
      howAgent(`update public.crm_leads set source_metadata = source_metadata - 'clonado_de' where id = '${CARD_CLONADO}'`),
    ).toContain("crm_lead_clone_link_reserved");
    expect(
      howAgent(
        `update public.crm_leads set source_metadata = source_metadata || '{"movido_para":{"lead_id":"${CARD_CLONADO}"}}'::jsonb
          where id = '${CARD_OF_AGENT}'`,
      ),
    ).toContain("crm_lead_clone_link_reserved");
    expect((metadata(CARD_CLONADO).clonado_de as { lead_id: string }).lead_id).toBe(ORIGIN_ALHEIA);
  });

  it("(b) the same session edits the OTHER keys of `source_metadata` — including the card that has the link", () => {
    expect(
      howAgent(
        `update public.crm_leads set source_metadata = source_metadata || '{"utm_campaign":"inverno"}'::jsonb
          where id = '${CARD_OF_AGENT}'`,
      ),
    ).toBeNull();
    expect(metadata(CARD_OF_AGENT).utm_campaign).toBe("inverno");


    expect(
      howAgent(
        `update public.crm_leads set source_metadata = source_metadata || '{"utm_campaign":"verao"}'::jsonb
          where id = '${CARD_CLONADO}'`,
      ),
    ).toBeNull();
    expect(metadata(CARD_CLONADO)).toMatchObject({ utm_campaign: "verao", clonado_de: { lead_id: ORIGIN_ALHEIA } });
  });

  it("(c) the server writes `clonado_de` and `movido_para` — service_role and the owner of the system roles", () => {
    expect(
      howServer(
        `update public.crm_leads set source_metadata = source_metadata || '{"clonado_de":${BOND}}'::jsonb
          where id = '${CARD_OF_AGENT}' and organization_id = '${GOV_ORG}'`,
      ),
    ).toBeNull();
    expect((metadata(CARD_OF_AGENT).clonado_de as { lead_id: string }).lead_id).toBe(ORIGIN_ALHEIA);



    expect(
      tryValue(
        `update public.crm_leads set source_metadata = source_metadata || '{"movido_para":{"lead_id":"${CARD_CLONADO}"}}'::jsonb
          where id = '${CARD_OF_AGENT}'`,
      ),
    ).toBeNull();
    expect(metadata(CARD_OF_AGENT)).toHaveProperty("movido_para");
  });

  it("(e) the INSERT of the clone, without the link, remains decided by the policy: 'only mine' mode rejects the card without an owner, accepts the agent's own", () => {
    const WITHOUT_OWNER = "93890000-0000-4000-8000-000000000004";
    const OF_AGENT = "93890000-0000-4000-8000-000000000005";
    sql(`update public.organizations set settings = coalesce(settings, '{}'::jsonb) || '{"visibility_mode":"own"}'::jsonb
          where id = '${GOV_ORG}';`);
    try {
      const withoutOwner = howAgent(
        `insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, source_metadata)
           values ('${WITHOUT_OWNER}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Clone sem dono', '{"canal":"whatsapp"}')`,
      );
      expect(withoutOwner).toContain("row-level security");
      expect(sql(`select count(*) from public.crm_leads where id = '${WITHOUT_OWNER}';`)).toBe("0");

      expect(
        howAgent(
          `insert into public.crm_leads (id, organization_id, pipeline_id, stage_id, title, owner_user_id, owner_kind, source_metadata)
             values ('${OF_AGENT}', '${GOV_ORG}', '${GOV_PIPELINE}', '${GOV_STAGE}', 'Clone do agente', '${GOV_AGENT_A}', 'user', '{"canal":"whatsapp"}')`,
        ),
      ).toBeNull();

      expect(
        howServer(
          `update public.crm_leads set source_metadata = source_metadata || '{"clonado_de":${BOND}}'::jsonb
            where id = '${OF_AGENT}' and organization_id = '${GOV_ORG}'`,
        ),
      ).toBeNull();
      expect((metadata(OF_AGENT).clonado_de as { lead_id: string }).lead_id).toBe(ORIGIN_ALHEIA);
    } finally {
      sql(`update public.organizations set settings = settings - 'visibility_mode' where id = '${GOV_ORG}';`);
    }
  });

  it("trigger function is not callable by anon or session", () => {
    expect(
      sql(`select has_function_privilege('anon', 'public.fn_guard_vinculo_de_clone_do_lead()', 'execute')::text
              || ':' || has_function_privilege('authenticated', 'public.fn_guard_vinculo_de_clone_do_lead()', 'execute')::text;`),
    ).toBe("false:false");
  });

  it("baseline and migration bring the same block", () => {
    const body = (file: string): string => {
      const text = readFileSync(join(process.cwd(), "supabase", ...file.split("/")), "utf8");
      const start = text.indexOf("create or replace function public.fn_guard_vinculo_de_clone_do_lead");
      const end = text.indexOf("execute function public.fn_guard_vinculo_de_clone_do_lead();", start);
      expect(start, `bloco ausente em ${file}`).toBeGreaterThan(-1);
      expect(end, `gatilho ausente em ${file}`).toBeGreaterThan(start);
      return text.slice(start, end);
    };
    expect(body("baseline.sql")).toBe(
      body("migrations/20261115075848_9389_chaves_de_clone_reservadas_ao_servidor.sql"),
    );
  });
});
