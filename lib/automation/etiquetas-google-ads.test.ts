import { describe, expect, it } from "vitest";
import { etiquetasGoogleAds, CAMPOS_DE_ETIQUETA_GOOGLE_ADS } from "./etiquetas-google-ads";
import { actionSchema } from "@/lib/schemas/webhooks";

const metadata = {
  ad_platform: "google_ads",
  utm_campaign: "Consultas", utm_adset: "Zona sul", utm_ad: "Avaliação",
  utm_term: "consulta perto", utm_content: "Não é anúncio",
  google_campaign_id: "123", google_adgroup_id: "456", google_ad_id: "789",
  google_customer_id: "9876543210", gclid: "clique-que-nao-e-etiqueta",
};
const context = (source_metadata: unknown = metadata, source = "google_ads") => ({ lead: { source, source_metadata } });

describe("automatic Google Ads tags", () => {
  it("selects only checked dimensions and distinguishes names, IDs and dimensions", () => {
    expect(etiquetasGoogleAds(context(), CAMPOS_DE_ETIQUETA_GOOGLE_ADS)).toEqual([
      "Google Ads · campanha: Consultas [123]",
      "Google Ads · grupo: Zona sul [456]",
      "Google Ads · anúncio: Avaliação [789]",
      "Google Ads · palavra-chave: consulta perto",
      "Google Ads · conta: 9876543210",
    ]);
    expect(etiquetasGoogleAds(context(), ["ad", "ad", "utm_content", "gclid"])).toEqual([
      "Google Ads · anúncio: Avaliação [789]",
    ]);
  });

  it("does nothing without explicit selection or real Google Ads origin, even with Google UTM", () => {
    expect(etiquetasGoogleAds(context(), undefined)).toEqual([]);
    expect(etiquetasGoogleAds(context({ ...metadata, ad_platform: "meta_ads", utm_source: "google" }, "meta_ads"), ["campaign"])).toEqual([]);
    expect(etiquetasGoogleAds(context({ utm_source: "google", utm_campaign: "Campaign" }, "website"), ["campaign"])).toEqual([]);
    expect(etiquetasGoogleAds({ contact: { source: "google_ads", source_metadata: metadata } }, ["campaign"])).toEqual([]);
    expect(etiquetasGoogleAds(context(null), ["campaign"])).toEqual([]);
  });

  it("reads platform provenance with form source and uses IDs without names", () => {
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", google_campaign_id: "123" }, "webhook"), ["campaign"])).toEqual(["Google Ads · campanha: 123"]);
    expect(etiquetasGoogleAds(context({ google_campaign_id: "123" }), ["campaign"])).toEqual(["Google Ads · campanha: 123"]);
  });

  it("ads use utm_content as fallback, preserving the ID rather than inferring it from labels", () => {
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", utm_content: "Oferta local", google_ad_id: "789" }), ["ad"])).toEqual(["Google Ads · anúncio: Oferta local [789]"]);
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", utm_content: "789" }), ["ad"])).toEqual(["Google Ads · anúncio: 789"]);
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", utm_ad: "Primary", utm_content: "Reserva" }), ["ad"])).toEqual(["Google Ads · anúncio: Primary"]);
  });

  it("accounts use normalized customer IDs without confusing clicks with accounts", () => {
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", google_customer_id: "123-456-7890" }), ["account"])).toEqual(["Google Ads · conta: 1234567890"]);
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", google_customer_id: "123", gclid: "1234567890" }), ["account"])).toEqual([]);
  });

  it("IDs distinguish identically named campaigns and survive overlong names", () => {
    const tags = ["123", "124"].map((google_campaign_id) => etiquetasGoogleAds(context({ ...metadata, google_campaign_id }), ["campaign"])[0]);
    expect(new Set(tags).size).toBe(2);
    expect(etiquetasGoogleAds(context({ ...metadata, utm_campaign: "c".repeat(100) }), ["campaign"])).toEqual(["Google Ads · campanha: 123"]);
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", utm_term: "p".repeat(100) }), ["keyword"])).toEqual([]);
    expect(etiquetasGoogleAds(context(), CAMPOS_DE_ETIQUETA_GOOGLE_ADS).every((tag) => tag.length <= 60)).toBe(true);
  });

  it.each(["", "   ", null, [], {}, 123, "{campaignid}", "{{lead.title}}", "<b>nome</b>", "https://site.test/campanha", "ftp://site.test/campanha", "mailto:ads@site.test", "nome\nquebrado"])("ignores malformed name %j without inventing a tag", (utm_campaign) => {
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", utm_campaign }), ["campaign"])).toEqual([]);
  });

  it("does not treat click IDs or generic aliases as campaign identifiers", () => {
    expect(etiquetasGoogleAds(context({ ad_platform: "google_ads", gclid: "123", campaign_id: "456", campaignid: "789", google_campaign_id: "1e3" }), ["campaign", "account"])).toEqual([]);
  });
});

describe("add_tag schema with Google Ads origin", () => {
  it("preserves literal rules and contact-target selection", () => {
    const old = { type: "add_tag", config: { tags: ["literal {{nao_interpola}}"] } };
    expect(actionSchema.parse(old)).toEqual(old);
    const automatic = { type: "add_tag", config: { tags: [], destino: "contato", google_ads_fields: ["campaign", "account"] } };
    expect(actionSchema.parse(automatic)).toEqual(automatic);
  });

  it("requires a tag and limits closed choices within the ten-tag limit", () => {
    const valid = (config: unknown) => actionSchema.safeParse({ type: "add_tag", config }).success;
    expect(valid({ tags: [] })).toBe(false);
    expect(valid({ tags: [], google_ads_fields: [] })).toBe(false);
    expect(valid({ tags: [], google_ads_fields: ["lead.title"] })).toBe(false);
    expect(valid({ tags: [], google_ads_fields: ["campaign", "campaign"] })).toBe(false);
    expect(valid({ tags: Array(9).fill("tag"), google_ads_fields: ["campaign"] })).toBe(true);
    expect(valid({ tags: Array(10).fill("tag"), google_ads_fields: ["campaign"] })).toBe(false);
  });
});
