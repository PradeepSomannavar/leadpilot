import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";


const ORG = "30300000-0000-4000-8000-00000000000a";
const ORG_B = "30300000-0000-4000-8000-00000000000b";
const CAMPAIGN = "30300000-1111-4000-8000-00000000000a";
const CAMPAIGN_B = "30300000-1111-4000-8000-00000000000b";
const PHONE_SHARED = "+5511999990001";
const PHONE_ANONIMIZADO = "+5511988880002";
const PHONE_NEW = "+5511977770003";

function value(query: string): string {
  return sql(query).split("\n").at(-1) ?? "";
}


function insertSpreadsheet(org: string, campaign: string, placeId: string, phone: string): number {
  return Number(
    value(`
      with ins as (
        insert into public.prospecting_candidates(organization_id,campaign_id,place_id,phone,data)
        values ('${org}','${campaign}','${placeId}','${phone}',
          jsonb_build_object('key','${placeId}','name','Empresa da planilha','phone','${phone}'))
        on conflict do nothing
        returning 1
      )
      select count(*) from ins;
    `),
  );
}

function candidatesOfPhone(org: string, phone: string): number {
  return Number(
    value(
      `select count(*) from public.prospecting_candidates where organization_id = '${org}' and phone = '${phone}';`,
    ),
  );
}

beforeAll(() => {
  sql(`
    set search_path = public, extensions, pg_temp;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'planilha-a-0303', 'Planilha A', 'Planilha A'),
      ('${ORG_B}', 'planilha-b-0303', 'Planilha B', 'Planilha B')
      on conflict do nothing;

    insert into public.prospecting_campaigns (id, organization_id, request_id, name, search, search_status) values
      ('${CAMPAIGN}', '${ORG}', gen_random_uuid(), 'Planilha A', '{"origem":"importacao"}'::jsonb, 'succeeded'),
      ('${CAMPAIGN_B}', '${ORG_B}', gen_random_uuid(), 'Planilha B', '{"origem":"importacao"}'::jsonb, 'succeeded')
      on conflict (id) do nothing;

    delete from public.prospecting_candidates where organization_id in ('${ORG}', '${ORG_B}');

    -- A empresa que a organização B já tem na lista dela.
    insert into public.prospecting_candidates (organization_id, campaign_id, place_id, phone, data)
      values ('${ORG_B}', '${CAMPAIGN_B}', 'planilha:${PHONE_SHARED}', '${PHONE_SHARED}',
        jsonb_build_object('key','planilha:${PHONE_SHARED}','name','Empresa da B'));

    -- Quem foi anonimizado na A: o que a função de anonimização deixa (sal + HMACs; o
    -- telefone e o place_id originais somem).
    insert into public.prospecting_candidates (id, organization_id, campaign_id, place_id, phone, data)
      values ('30300000-3333-4000-8000-000000000001', '${ORG}', '${CAMPAIGN}',
        'planilha:${PHONE_ANONIMIZADO}', '${PHONE_ANONIMIZADO}',
        jsonb_build_object('key','planilha:${PHONE_ANONIMIZADO}','name','Quem pediu exclusão'));
    update public.prospecting_candidates
       set suppression_salt = gen_random_bytes(32)
     where id = '30300000-3333-4000-8000-000000000001';
    update public.prospecting_candidates
       set suppression_place = hmac(convert_to(place_id, 'UTF8'), suppression_salt, 'sha256'),
           suppression_phone = hmac(convert_to(phone, 'UTF8'), suppression_salt, 'sha256'),
           place_id = 'redacted:' || id,
           phone = null,
           data = '{}'::jsonb
     where id = '30300000-3333-4000-8000-000000000001';
  `);
});

describe("prospecting spreadsheet — isolation between organizations", () => {
  it("the precondition exists: B has the phone and A does not yet", () => {
    expect(candidatesOfPhone(ORG_B, PHONE_SHARED)).toBe(1);
    expect(candidatesOfPhone(ORG, PHONE_SHARED)).toBe(0);
  });

  it("the phone that is already a candidate at B ENTERS A, and B continues with just one line", () => {
    expect(insertSpreadsheet(ORG, CAMPAIGN, `planilha:${PHONE_SHARED}`, PHONE_SHARED)).toBe(1);
    expect(candidatesOfPhone(ORG, PHONE_SHARED)).toBe(1);
    expect(candidatesOfPhone(ORG_B, PHONE_SHARED)).toBe(1);
  });

  it("resending the same spreadsheet in A does not duplicate: the second insert writes 0 rows", () => {
    expect(insertSpreadsheet(ORG, CAMPAIGN, `planilha:${PHONE_SHARED}`, PHONE_SHARED)).toBe(0);
    expect(candidatesOfPhone(ORG, PHONE_SHARED)).toBe(1);
  });
});

describe("prospecting spreadsheet — anyone who was excluded at the request of the holder does not return", () => {
  it("control: any phone still enters the same organization (the 0 below is not a defect in the scenario)", () => {
    expect(insertSpreadsheet(ORG, CAMPAIGN, `planilha:${PHONE_NEW}`, PHONE_NEW)).toBe(1);
  });

  it("the seed is anonymized: without readable telephone number and with foot suppression", () => {
    expect(
      value(
        `select (phone is null and suppression_salt is not null and suppression_phone is not null)::text from public.prospecting_candidates where id = '30300000-3333-4000-8000-000000000001';`,
      ),
    ).toBe("true");
  });

  it("the same phone, with ANOTHER sheet: place_id, is rejected by the trigger (0 lines)", () => {
    expect(insertSpreadsheet(ORG, CAMPAIGN, "planilha:outra-grafia", PHONE_ANONIMIZADO)).toBe(0);
    expect(candidatesOfPhone(ORG, PHONE_ANONIMIZADO)).toBe(0);
  });

  it("the suppression belongs to the organization: in B the same phone still comes in", () => {
    expect(insertSpreadsheet(ORG_B, CAMPAIGN_B, `planilha:${PHONE_ANONIMIZADO}`, PHONE_ANONIMIZADO)).toBe(1);
  });
});
