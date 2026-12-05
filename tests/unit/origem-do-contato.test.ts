import { describe, expect, it } from "vitest";

import { contactSource } from "@/lib/leads/origem-do-contato";

describe("the four levels of origin", () => {
  it("reads the site path, which writes raw UTM", () => {
    const r = contactSource(
      {
        origem: "site",
        ad_platform: "site",
        utm_source: "instagram",
        utm_campaign: "black-friday",
        utm_adset: "mulheres-25-34",
        utm_ad: "video-depoimento-v3",
        utm_placement: "instagram_stories",
      },
      "whatsapp",
    );
    expect(r.origem).toBe("instagram");
    expect(r.campanha).toBe("black-friday");
    expect(r.conjunto).toBe("mulheres-25-34");
    expect(r.anuncio).toBe("video-depoimento-v3");
    expect(r.posicionamento).toBe("instagram_stories");
    expect(r.semPosicionamentoDeAnuncio).toBe(false);
  });

  it("reads the ad path, which records the name that the platform returned", () => {
    const r = contactSource(
      {
        ad_platform: "meta_ads",
        campaign_name: "Leads Setembro",
        adset_name: "Lookalike 1%",
        ad_name: "Criativo 07",
      },
      "whatsapp",
    );
    expect(r.origem).toBe("meta_ads");
    expect(r.campanha).toBe("Leads Setembro");
    expect(r.conjunto).toBe("Lookalike 1%");
    expect(r.anuncio).toBe("Criativo 07");
  });

  it("UTM beats platform name at the SAME level", () => {


    const r = contactSource(
      { utm_campaign: "promo-junina", campaign_name: "Campanha 8127364" },
      "whatsapp",
    );
    expect(r.campanha).toBe("promo-junina");
  });

  it("`ad_title` covers the ad while the hierarchy is not resolved", () => {
    const r = contactSource({ ad_platform: "meta_ads", ad_title: "Fale agora" }, "whatsapp");
    expect(r.anuncio).toBe("Fale agora");
  });

  it("blank value does not count as value — the form would hide the line", () => {
    const r = contactSource({ utm_campaign: "promo", utm_adset: "   " }, "whatsapp");
    expect(r.campanha).toBe("promo");
    expect(r.conjunto).toBeNull();
  });

  it("without any metadata, the origin falls in the contact column", () => {
    expect(contactSource(null, "whatsapp").origem).toBe("whatsapp");
    expect(contactSource(undefined, "importacao").campanha).toBeNull();
    expect(contactSource({}, "webhook").origem).toBe("webhook");
  });

  it("non-text value in jsonb is ignored, not stamped", () => {
    const r = contactSource({ utm_campaign: 42, utm_adset: null, utm_ad: true }, "whatsapp");
    expect(r.campanha).toBeNull();
    expect(r.conjunto).toBeNull();
    expect(r.anuncio).toBeNull();
  });
});

describe("the positioning that doesn’t exist in click-to-WhatsApp", () => {
  it("ad contact without placement: the form needs to explain", () => {
    const r = contactSource({ ad_platform: "meta_ads", ad_title: "Fale agora" }, "whatsapp");
    expect(r.semPosicionamentoDeAnuncio).toBe(true);
  });

  it("origin of SITE without positioning is not the same case", () => {
    const r = contactSource({ ad_platform: "site", utm_campaign: "promo" }, "whatsapp");
    expect(r.semPosicionamentoDeAnuncio).toBe(false);
  });

  it("contact that did not come from any advertisement does not receive an explanation", () => {
    expect(contactSource({}, "whatsapp").semPosicionamentoDeAnuncio).toBe(false);
  });

  it("ad WITH positioning by URL is not explained", () => {
    const r = contactSource(
      { ad_platform: "meta_ads", utm_placement: "facebook_feed" },
      "whatsapp",
    );
    expect(r.semPosicionamentoDeAnuncio).toBe(false);
  });
});

describe("the origin deduced by the time of the click", () => {
  it("the inference mark reaches the record", () => {
    const r = contactSource(
      { ad_platform: "site", utm_source: "site", origem_inferida_por: "horario" },
      "site",
    );
    expect(r.inferidaPorHorario).toBe(true);
  });

  it("the origin that came in the code is not deduction", () => {
    expect(contactSource({ ad_platform: "site", utm_source: "site" }, "site").inferidaPorHorario).toBe(false);
  });
});
