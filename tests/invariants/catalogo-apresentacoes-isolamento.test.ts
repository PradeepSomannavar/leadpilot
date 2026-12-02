import { beforeAll, describe, expect, it } from "vitest";

import { countAs, sql, writeCountAs } from "./gov-helpers";



const ORG = "c0647000-0000-4000-8000-000000000001";
const ORG_B = "c0647000-0000-4000-8000-000000000002";
const MANAGER = "c0647000-1111-4000-8000-000000000001";
const MANAGER_B = "c0647000-1111-4000-8000-000000000002";
const AGENT = "c0647000-1111-4000-8000-000000000003";
const PROD = "c0647000-2222-4000-8000-000000000001";
const PROD_B = "c0647000-2222-4000-8000-000000000002";
const AUDIO = "c0647000-3333-4000-8000-000000000001.ogg";

beforeAll(() => {
  sql(`
    insert into auth.users(id,email) values
      ('${MANAGER}','apresentacao-gestor-a@invariant.test'),
      ('${MANAGER_B}','apresentacao-gestor-b@invariant.test'),
      ('${AGENT}','apresentacao-atendente-a@invariant.test');
    insert into organizations(id,slug,legal_name,display_name) values
      ('${ORG}','apresentacao-0647-a','Apresentação sintética A','Apresentação A'),
      ('${ORG_B}','apresentacao-0647-b','Apresentação sintética B','Apresentação B');
    insert into user_organizations(user_id,organization_id,role,accepted_at) values
      ('${MANAGER}','${ORG}','manager',now()),
      ('${MANAGER_B}','${ORG_B}','manager',now()),
      ('${AGENT}','${ORG}','agent',now());
    insert into catalog_products(id,organization_id,codigo,nome,preco_cents) values
      ('${PROD}','${ORG}','APRES-A','Produto sintético A',100),
      ('${PROD_B}','${ORG_B}','APRES-B','Produto sintético B',200);
    insert into catalog_product_presentations(organization_id,catalog_product_id,text_content) values
      ('${ORG}','${PROD}','Texto sintético A'),
      ('${ORG_B}','${PROD_B}','Texto sintético B');
  `);
});

describe("catalog presentations: isolation and audio path", () => {
  it.each([[MANAGER, ORG, ORG_B], [MANAGER_B, ORG_B, ORG], [AGENT, ORG, ORG_B]])(
    "member %s reads its own presentation and none of the other tenant", (user, own, other) => {
      expect(countAs(user, `select count(*) from catalog_product_presentations where organization_id='${own}'`)).toBe(1);
      expect(countAs(user, `select count(*) from catalog_product_presentations where organization_id='${other}'`)).toBe(0);
    },
  );

  it("agent reads, but only organization manager changes", () => {
    const update = `update catalog_product_presentations set text_content='Texto atualizado' where organization_id='${ORG}' and catalog_product_id='${PROD}'`;
    expect(writeCountAs(AGENT, update)).toBe(0);
    expect(writeCountAs(MANAGER_B, update)).toBe(0);
    expect(writeCountAs(MANAGER, update)).toBe(1);
  });

  it("CHECK accepts .ogg files from the organization and product itself", () => {
    const path = `${ORG}/${PROD}/${AUDIO}`;
    const out = sql(`
      update catalog_product_presentations
         set audio_storage_path='${path}',audio_mime='audio/ogg;codecs=opus',audio_size_bytes=36
       where organization_id='${ORG}' and catalog_product_id='${PROD}';
      select audio_storage_path from catalog_product_presentations where catalog_product_id='${PROD}';
    `);
    expect(out.split("\n").at(-1)).toBe(path);
  });

  it("CHECK refuses path from other organization, even like postgres", () => {
    const out = sql(`do $teste$
      declare nome text;
      begin
        update catalog_product_presentations
           set audio_storage_path='${ORG_B}/${PROD}/${AUDIO}',audio_mime='audio/ogg;codecs=opus',audio_size_bytes=36
         where organization_id='${ORG}' and catalog_product_id='${PROD}';
        raise exception 'caminho de outra organização foi aceito';
      exception when check_violation then
        get stacked diagnostics nome = constraint_name;
        if nome <> 'catalog_product_presentations_audio_owned_check' then raise; end if;
      end $teste$;
      select 'recusado-pelo-check-de-ownership';`);
    expect(out.split("\n").at(-1)).toBe("recusado-pelo-check-de-ownership");
  });
});
