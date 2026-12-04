import { describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

describe("0711: campaign with fast shipping", () => {
  it("speed is born `gradual` for every campaign that already existed", () => {
    const def = sql(
      `select column_default || '|' || is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'campaigns' and column_name = 'velocidade';`,
    );
    expect(def).toBe("'gradual'::text|NO");
  });

  it("speed outside the vocabulary is refused by CHECK", () => {
    seedGov();
    expect(() =>


      sql(`insert into public.campaigns
             (organization_id, name, channel_session_id, base_legal, message_mode,
              provider_template_name, provider_template_language, velocidade)
             values ('${GOV_ORG}', 'velocidade inventada', '${GOV_SESSION}', 'consent', 'template',
                     'oferta', 'pt_BR', 'turbo');`),
    ).toThrow(/campaigns_velocidade_check/);
  });

  it("quick with free text (number per QR) is refused — burst via QR is banned", () => {
    seedGov();
    expect(() =>
      sql(`insert into public.campaigns (organization_id, name, channel_session_id, base_legal, message_mode, velocidade)
             values ('${GOV_ORG}', 'rajada por QR', '${GOV_SESSION}', 'consent', 'text', 'rapida');`),
    ).toThrow(/campaigns_rapida_so_com_modelo/);
  });

  it("quickly with approved model passes", () => {
    seedGov();
    sql(`insert into public.campaigns
           (organization_id, name, channel_session_id, base_legal, message_mode,
            provider_template_name, provider_template_language, velocidade)
           values ('${GOV_ORG}', 'rajada oficial', '${GOV_SESSION}', 'consent', 'template',
                   'oferta', 'pt_BR', 'rapida');`);
    expect(sql(`select velocidade from public.campaigns where name = 'rajada oficial';`)).toBe("rapida");
  });
});
