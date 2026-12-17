import { describe, expect, it } from "vitest";

import { GOV_ORG, GOV_SESSION, seedGov, sql } from "./gov-helpers";

const WITH_TEMPLATE = `organization_id, name, channel_session_id, base_legal, message_mode,
  provider_template_name, provider_template_language, velocidade`;

describe("0712: provider broadcast campaign", () => {
  it("transmission with approved model pass", () => {
    seedGov();
    sql(`insert into public.campaigns (${WITH_TEMPLATE})
           values ('${GOV_ORG}', 'broadcast oficial', '${GOV_SESSION}', 'consent', 'template', 'oferta', 'pt_BR', 'transmissao');`);
    expect(sql(`select velocidade from public.campaigns where name = 'broadcast oficial';`)).toBe("transmissao");
  });

  it("transmission with free text (QR number) is refused by CHECK on 0711", () => {
    seedGov();
    expect(() =>
      sql(`insert into public.campaigns (organization_id, name, channel_session_id, base_legal, message_mode, velocidade)
             values ('${GOV_ORG}', 'broadcast por QR', '${GOV_SESSION}', 'consent', 'text', 'transmissao');`),
    ).toThrow(/campaigns_rapida_so_com_modelo/);
  });

  it("the transmission id is born empty and is unique per organization", () => {
    seedGov();
    sql(`insert into public.campaigns (${WITH_TEMPLATE}, provider_broadcast_id)
           values ('${GOV_ORG}', 'broadcast A', '${GOV_SESSION}', 'consent', 'template', 'oferta', 'pt_BR', 'transmissao', 'bc-unico');`);
    sql(`insert into public.campaigns (${WITH_TEMPLATE})
           values ('${GOV_ORG}', 'broadcast B', '${GOV_SESSION}', 'consent', 'template', 'oferta', 'pt_BR', 'transmissao');`);
    expect(sql(`select coalesce(provider_broadcast_id, 'vazio') from public.campaigns where name = 'broadcast B';`)).toBe(
      "vazio",
    );
    expect(() =>
      sql(`update public.campaigns set provider_broadcast_id = 'bc-unico' where name = 'broadcast B';`),
    ).toThrow(/campaigns_provider_broadcast_id_uidx/);
  });
});
