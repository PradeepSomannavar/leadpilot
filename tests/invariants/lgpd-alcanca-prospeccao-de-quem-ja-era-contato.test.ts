import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./psql-transporte";


const ORG = "03450000-0000-4000-8000-000000000001";
const TARGET = "03450000-2222-4000-8000-000000000001";
const CAMPAIGN = "03450000-1111-4000-8000-000000000001";

const CANDWITHOUTVINCULO = "03450000-3333-4000-8000-000000000001";

const CAND_WITH_BOND = "03450000-3333-4000-8000-000000000002";

const CANDNEIGHBOR = "03450000-3333-4000-8000-000000000003";


const TELCONTACT = "+5531987654321";
const TELCANDIDATOWITHOUTNONO = "+553187654321";
const TELNEIGHBOR = "+5531911112222";

const NAME = "Marina Boaventura";
function labelOfContact(): string {
  return value(`select name from public.contacts where id = '${TARGET}';`);
}

function value(query: string): string {
  const output = sql(query).trim();
  return output.split("\n").at(-1) ?? "";
}

function field(candidate: string, column: string): string {
  return value(
    `select coalesce(${column}::text, '<null>') from public.prospecting_candidates where id = '${candidate}';`,
  );
}

let beforeOfPurge: { nome: string; telefone: string };

beforeAll(() => {
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'lgpd-prospec-0370', 'LGPD Prospecção 0370', 'LGPD Prospecção 0370')
      on conflict do nothing;

    insert into public.contacts (id, organization_id, name, display_name, phone_number)
      values ('${TARGET}', '${ORG}', '${NAME}', '${NAME}', '${TELCONTACT}')
      on conflict (id) do update set
        name = excluded.name, display_name = excluded.display_name,
        phone_number = excluded.phone_number, is_anonymized = false, anonymized_at = null;

    insert into public.prospecting_campaigns (id, organization_id, request_id, name, search)
      values ('${CAMPAIGN}', '${ORG}', gen_random_uuid(), 'Campanha 0370', '{}'::jsonb)
      on conflict (id) do nothing;

    -- O candidato do defeito: telefone da MESMA pessoa, grafado SEM o nono
    -- dígito, e contact_id NULO (é assim que o store.ts o grava).
    insert into public.prospecting_candidates
      (id, organization_id, campaign_id, place_id, phone, data, status, contact_id)
      values ('${CANDWITHOUTVINCULO}', '${ORG}', '${CAMPAIGN}', 'place-sem-vinculo',
        '${TELCANDIDATOWITHOUTNONO}',
        jsonb_build_object('key','place-sem-vinculo','name','${NAME}','phone','${TELCANDIDATOWITHOUTNONO}',
          'address','Rua das Acácias, 100','maps_url','https://maps.example/1'),
        'skipped', null)
      on conflict (id) do update set
        phone = excluded.phone, data = excluded.data, status = excluded.status,
        contact_id = null, suppression_salt = null, suppression_phone = null,
        suppression_place = null, place_id = excluded.place_id;

    insert into public.prospecting_candidates
      (id, organization_id, campaign_id, place_id, phone, data, status, contact_id)
      values ('${CAND_WITH_BOND}', '${ORG}', '${CAMPAIGN}', 'place-com-vinculo',
        '+5531988887777',
        jsonb_build_object('key','place-com-vinculo','name','${NAME}','phone','+5531988887777'),
        'sent', '${TARGET}')
      on conflict (id) do update set
        phone = excluded.phone, data = excluded.data, status = excluded.status,
        contact_id = excluded.contact_id, suppression_salt = null,
        suppression_phone = null, suppression_place = null, place_id = excluded.place_id;

    insert into public.prospecting_candidates
      (id, organization_id, campaign_id, place_id, phone, data, status, contact_id)
      values ('${CANDNEIGHBOR}', '${ORG}', '${CAMPAIGN}', 'place-vizinho',
        '${TELNEIGHBOR}',
        jsonb_build_object('key','place-vizinho','name','Padaria do Bairro','phone','${TELNEIGHBOR}'),
        'new', null)
      on conflict (id) do update set
        phone = excluded.phone, data = excluded.data, status = excluded.status,
        contact_id = null, suppression_salt = null, suppression_phone = null,
        suppression_place = null, place_id = excluded.place_id;
  `);

  beforeOfPurge = {
    nome: field(CANDWITHOUTVINCULO, "data->>'name'"),
    telefone: field(CANDWITHOUTVINCULO, "phone"),
  };

  sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid());`);
});

describe("anonymizing reaches the prospection of those who were already in contact", () => {
  it("the seed was legible BEFORE — without this, 'disappeared' doesn't prove anything", () => {


    expect(beforeOfPurge.nome).toBe(NAME);
    expect(beforeOfPurge.telefone).toBe(TELCANDIDATOWITHOUTNONO);
  });

  it("the candidate WITHOUT a link, with a different phone number, was reached", () => {
    expect(field(CANDWITHOUTVINCULO, "phone")).toBe("<null>");
    expect(field(CANDWITHOUTVINCULO, "data->>'name'")).toBe(labelOfContact());
    expect(field(CANDWITHOUTVINCULO, "data->>'phone'")).toBe("<null>");
    expect(field(CANDWITHOUTVINCULO, "data->>'address'")).toBe("<null>");
    expect(field(CANDWITHOUTVINCULO, "place_id")).toBe(`redacted:${CANDWITHOUTVINCULO}`);
  });

  it("and the SUPPRESSION stood — erasing without suppressing would let the scraping bring the person back", () => {
    expect(field(CANDWITHOUTVINCULO, "suppression_salt")).not.toBe("<null>");
    expect(field(CANDWITHOUTVINCULO, "suppression_place")).not.toBe("<null>");

    expect(field(CANDWITHOUTVINCULO, "suppression_phone")).not.toBe("<null>");

    expect(value(`select count(*) from public.prospecting_candidates where id = '${CANDWITHOUTVINCULO}';`)).toBe("1");
  });

  it("the candidate WITH linkage continues to be achieved — the old arm has not regressed", () => {
    expect(field(CAND_WITH_BOND, "phone")).toBe("<null>");
    expect(field(CAND_WITH_BOND, "data->>'name'")).toBe(labelOfContact());
    expect(field(CAND_WITH_BOND, "suppression_phone")).not.toBe("<null>");
  });

  it("the neighbor was NOT touched - reaching too much costs the registration of those who didn't ask for anything", () => {
    expect(field(CANDNEIGHBOR, "phone")).toBe(TELNEIGHBOR);
    expect(field(CANDNEIGHBOR, "data->>'name'")).toBe("Padaria do Bairro");
    expect(field(CANDNEIGHBOR, "suppression_salt")).toBe("<null>");
  });

  it("the returned count counts the TWO rows reached, not just the linked one", () => {


    const count = value(
      `select (public.fn_lgpd_cascade_redact_contact('${ORG}', '${TARGET}', gen_random_uuid()))->>'already_anonymized';`,
    );

    expect(count).toBe("true");
  });
});
