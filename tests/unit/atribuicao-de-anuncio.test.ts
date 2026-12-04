import { describe, expect, it, vi } from "vitest";

import { extractMetaAttribution } from "@/lib/channels/atribuicao-de-anuncio-oficial";
import { estamparAtribuicaoDoContato } from "@/lib/leads/atribuicao-de-anuncio";
import { extrairAtribuicaoWaha } from "@/lib/waha/atribuicao-de-anuncio";
import { extrairAtribuicaoDoInbound, mapInboundPayload } from "@/lib/webhooks/inbound";

describe("extractAtribuicaoMeta — official webhook referral", () => {
  it("extracts an ad referral in documented form (snake_case)", () => {
    const r = extractMetaAttribution({
      source_type: "ad",
      source_id: "120210000000000",
      source_url: "https://fb.me/anuncio123",
      headline: "Agende sua consulta",
      body: "Clique e fale com a gente",
      thumbnail_url: "https://scontent.example.fbcdn.net/anuncio.jpg",
      ctwa_clid: "AfE...clid",
    });
    expect(r).toEqual({
      plataforma: "meta_ads",
      sourceId: "AfE...clid",
      adId: "120210000000000",
      titulo: "Agende sua consulta",
      corpo: "Clique e fale com a gente",
      sourceUrl: "https://fb.me/anuncio123",
      miniatura: "https://scontent.example.fbcdn.net/anuncio.jpg",
      bruto: expect.objectContaining({ source_type: "ad" }),
    });
  });

  it("accepts camelCase (if the aggregator normalizes)", () => {
    const r = extractMetaAttribution({
      sourceType: "ad",
      ctwaClid: "clid-123",
      sourceUrl: "https://fb.me/x",
    });
    expect(r?.sourceId).toBe("clid-123");
    expect(r?.sourceUrl).toBe("https://fb.me/x");


    expect(r?.adId).toBeNull();
  });

  it("leaves sourceId null when there is no ctwa_clid, preserving adId", () => {
    const r = extractMetaAttribution({ source_type: "ad", source_id: "abc" });
    expect(r?.sourceId).toBeNull();
    expect(r?.adId).toBe("abc");
  });

  it("the click AND ad payload holds BOTH", () => {
    const r = extractMetaAttribution({
      source_type: "ad",
      source_id: "120210000000000",
      ctwa_clid: "AfE...clid",
    });
    expect(r?.sourceId).toBe("AfE...clid");
    expect(r?.adId).toBe("120210000000000");
  });

  it("reject source_type 'post' — organic, not paid ad", () => {
    expect(extractMetaAttribution({ source_type: "post", source_id: "abc" })).toBeNull();
  });

  it("null when there is no field that identifies the ad", () => {
    expect(extractMetaAttribution({ body: "só um corpo, sem id nem título nem url" })).toBeNull();
  });

  it("null for missing/empty/wrong type payload", () => {
    expect(extractMetaAttribution(null)).toBeNull();
    expect(extractMetaAttribution(undefined)).toBeNull();
    expect(extractMetaAttribution("string crua")).toBeNull();
    expect(extractMetaAttribution([])).toBeNull();
  });
});

describe("extractAttribuicaoWaha — externalAdReply from WAHA and legacy form", () => {
  it("extracts externalAdReply in the form received by WAHA NOWEB", () => {
    const r = extrairAtribuicaoWaha({
      extendedTextMessage: {
        text: "Quero saber mais",
        contextInfo: {
          ctwaPayload: "dados-do-clique",
          externalAdReply: {
            sourceType: "ad",
            sourceId: "ad-exemplo",
            ctwaClid: "clid-exemplo",
            title: "Serviço de exemplo",
            body: "Saiba mais",
            sourceUrl: "https://fb.me/anuncio",
            thumbnailUrl: "https://scontent.example.fbcdn.net/servico.jpg",
          },
        },
      },
      messageContextInfo: { deviceListMetadataVersion: 2 },
    });
    expect(r).toEqual({
      plataforma: "meta_ads",
      sourceId: "clid-exemplo",
      adId: "ad-exemplo",
      titulo: "Serviço de exemplo",
      corpo: "Saiba mais",
      sourceUrl: "https://fb.me/anuncio",
      miniatura: "https://scontent.example.fbcdn.net/servico.jpg",
      bruto: expect.objectContaining({ sourceType: "ad" }),
    });
  });

  it("extracts from extendedTextMessage.contextInfo.externalAdReplyInfo", () => {
    const r = extrairAtribuicaoWaha({
      extendedTextMessage: {
        text: "Olá, vim do anúncio",
        contextInfo: {
          externalAdReplyInfo: {
            title: "Agende sua consulta",
            body: "Clique e fale com a gente",
            sourceId: "ad-999",
            sourceUrl: "https://fb.me/anuncio123",
            ctwaClid: "clid-999",
          },
        },
      },
    });
    expect(r).toEqual({
      plataforma: "meta_ads",
      sourceId: "clid-999",
      adId: "ad-999",
      titulo: "Agende sua consulta",
      corpo: "Clique e fale com a gente",
      sourceUrl: "https://fb.me/anuncio123",
      miniatura: null,
      bruto: expect.objectContaining({ ctwaClid: "clid-999" }),
    });
  });

  it("also looks in imageMessage/videoMessage.contextInfo", () => {
    const r = extrairAtribuicaoWaha({
      imageMessage: {
        contextInfo: { externalAdReplyInfo: { sourceId: "ad-1", title: "X" } },
      },
    });
    expect(r?.sourceId).toBeNull();
    expect(r?.adId).toBe("ad-1");
  });

  it("null when it is a regular message, without ad contextInfo", () => {
    expect(extrairAtribuicaoWaha({ conversation: "oi, tudo bem?" })).toBeNull();
    expect(
      extrairAtribuicaoWaha({ extendedTextMessage: { text: "oi", contextInfo: {} } }),
    ).toBeNull();
  });

  it("ORGANIC post shared is not an ad — the same filter as its official brother", () => {
    expect(
      extrairAtribuicaoWaha({
        extendedTextMessage: {
          text: "oi",
          contextInfo: {
            externalAdReplyInfo: { sourceType: "post", title: "Promo", ctwaClid: "x" },
          },
        },
      }),
    ).toBeNull();

    expect(
      extrairAtribuicaoWaha({
        extendedTextMessage: {
          contextInfo: {
            externalAdReply: { sourceType: "post", title: "Publicação", ctwaClid: "x" },
          },
        },
      }),
    ).toBeNull();

    expect(
      extrairAtribuicaoWaha({
        extendedTextMessage: {
          text: "oi",
          contextInfo: {
            externalAdReplyInfo: { sourceType: "ad", title: "Promo", ctwaClid: "x" },
          },
        },
      }),
    ).toMatchObject({ plataforma: "meta_ads", sourceId: "x", titulo: "Promo" });
  });

  it("null for missing payload/wrong type", () => {
    expect(extrairAtribuicaoWaha(null)).toBeNull();
    expect(extrairAtribuicaoWaha(undefined)).toBeNull();
    expect(extrairAtribuicaoWaha("string crua")).toBeNull();
  });
});

describe("estamparAtribuicaoDoContato", () => {
  it("calls RPC with platform and metadata assembled from the assignment", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const admin = { rpc } as never;

    await estamparAtribuicaoDoContato(admin, "org-1", "contact-1", {
      plataforma: "meta_ads",
      sourceId: "clid-1",
      adId: "120210000000000",
      titulo: "Title",
      corpo: "Corpo",
      sourceUrl: "https://fb.me/x",
      bruto: { fonte: "teste" },
    });

    expect(rpc).toHaveBeenCalledWith(
      "fn_estampar_atribuicao_de_anuncio",
      expect.objectContaining({
        p_org: "org-1",
        p_contact: "contact-1",
        p_platform: "meta_ads",
        p_metadata: expect.objectContaining({
          ad_platform: "meta_ads",
          ad_source_id: "clid-1",
          ad_id: "120210000000000",
          ad_title: "Title",
          ad_body: "Corpo",
          ad_source_url: "https://fb.me/x",
          ad_raw: { fonte: "teste" },
        }),
      }),
    );
  });

  it("doesn't launch when RPC fails — only logs the error", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: { message: "boom" } });
    const admin = { rpc } as never;

    await expect(
      estamparAtribuicaoDoContato(admin, "org-1", "contact-1", {
        plataforma: "meta_ads",
        sourceId: null,
        adId: null,
        titulo: null,
        corpo: null,
        sourceUrl: null,
        bruto: {},
      }),
    ).resolves.toBeUndefined();
  });
});

describe("inbound webhook ad attribution (form)", () => {
  const FORM = {
    name: "Ana",
    phone: "11998765432",
    email: "ana@example.com",
    mensagem: "quero um orçamento",
    fbclid: "IwAR-fbclid-do-clique",
    fbc: "fb.1.1770000000000.IwAR-fbclid-do-clique",
    fbp: "fb.1.1770000000000.987654321",
    gclid: "Cj0KCQjw-gclid-do-clique",
    ad_id: "120210000000000",
    adset_id: "120210000000111",
    campaign_id: "120210000000222",
  };

  it("ad keys are RESERVED: they go to source_metadata, not the card", () => {
    const m = mapInboundPayload(FORM);


    expect(m.custom_fields).toEqual({ mensagem: "quero um orçamento" });
    expect(m.source_metadata).toEqual({
      fbclid: "IwAR-fbclid-do-clique",
      fbc: "fb.1.1770000000000.IwAR-fbclid-do-clique",
      fbp: "fb.1.1770000000000.987654321",
      gclid: "Cj0KCQjw-gclid-do-clique",
      ad_id: "120210000000000",
      adset_id: "120210000000111",
      campaign_id: "120210000000222",
    });
  });

  it("form payload writes attribution to contact via first touch rule", async () => {
    const rpc = vi.fn().mockResolvedValue({ error: null });
    const admin = { rpc } as never;

    const assignment = extrairAtribuicaoDoInbound(FORM);
    expect(assignment).not.toBeNull();


    await estamparAtribuicaoDoContato(admin, "org-1", "contact-1", assignment!);

    expect(rpc).toHaveBeenCalledWith(
      "fn_estampar_atribuicao_de_anuncio",
      expect.objectContaining({
        p_org: "org-1",
        p_contact: "contact-1",
        p_platform: "meta_ads",
        p_metadata: expect.objectContaining({
          ad_platform: "meta_ads",
          ad_click_source: "site",


          ad_source_id: "IwAR-fbclid-do-clique",
          ad_id: "120210000000000",
          ad_raw: expect.objectContaining({
            fbclid: "IwAR-fbclid-do-clique",
            fbc: "fb.1.1770000000000.IwAR-fbclid-do-clique",
            fbp: "fb.1.1770000000000.987654321",
            gclid: "Cj0KCQjw-gclid-do-clique",
            ad_id: "120210000000000",
            adset_id: "120210000000111",
            campaign_id: "120210000000222",
          }),
        }),
      }),
    );
  });

  it("the click IDENTIFIES the platform: only gclid (Google) records google_ads", () => {
    const r = extrairAtribuicaoDoInbound({
      gclid: "Cj0KCQjw-gclid",
      ad_id: "ads-google",
      campaign_id: "camp-google",
    });
    expect(r).toMatchObject({
      plataforma: "google_ads",
      sourceId: "Cj0KCQjw-gclid",
      adId: "ads-google",
      bruto: expect.objectContaining({ campaign_id: "camp-google" }),
    });
  });

  it("without a click there is no attribution — ad_id alone does not say which network", () => {
    expect(extrairAtribuicaoDoInbound({ ad_id: "x", campaign_id: "y" })).toBeNull();
    expect(extrairAtribuicaoDoInbound({ mensagem: "oi" })).toBeNull();
    expect(extrairAtribuicaoDoInbound({ fbclid: "   " })).toBeNull();
  });
});
