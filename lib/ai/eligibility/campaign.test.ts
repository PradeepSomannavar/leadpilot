import { describe, expect, it } from "vitest";

import {
  matchCampaign,
  readCampaigns,
  normalizeForMatching,
  parseCampaigns,
  type WhatsappCampaign,
} from "./campaign";

const SESSION = "33333333-3333-4333-8333-333333333333";
const OTHER_SESSION = "99999999-9999-4999-8999-999999999999";

const propertyDevelopers: WhatsappCampaign = {
  id: "incorporadoras-meta",
  match: { tipo: "contains", valor: "marketing para incorporadoras" },
  segmento: "imobiliario",
};
const videos: WhatsappCampaign = {
  id: "videos-google",
  match: { tipo: "starts_with", valor: "Quero orçamento para vídeos" },
};

describe("normalizarParaMatch", () => {
  it("lowercase, no accents, collapsed spaces", () => {
    expect(normalizeForMatching("  Quero   ORÇAMENTO  para Vídeos ")).toBe("quero orcamento para videos");
  });
});

describe("casarCampanha", () => {
  it("test 8: campaign message with authorized identifier matches", () => {
    const c = matchCampaign(
      "Olá! Quero saber mais sobre marketing para incorporadoras",
      [propertyDevelopers, videos],
      SESSION,
    );
    expect(c?.id).toBe("incorporadoras-meta");
  });

  it("accents and case do not prevent matching", () => {
    expect(
      matchCampaign("quero saber mais sobre MARKETING PARA INCORPORADORAS", [propertyDevelopers], SESSION)?.id,
    ).toBe("incorporadoras-meta");
  });

  it("test 9: 'Boa noite' matches no campaign", () => {
    expect(matchCampaign("Boa noite", [propertyDevelopers, videos], SESSION)).toBeNull();
  });

  it("empty/null message → null", () => {
    expect(matchCampaign(null, [propertyDevelopers], SESSION)).toBeNull();
    expect(matchCampaign("   ", [propertyDevelopers], SESSION)).toBeNull();
  });

  it("starts_with requires the prefix at the beginning", () => {
    expect(matchCampaign("Quero orçamento para vídeos institucionais", [videos], SESSION)?.id).toBe(
      "videos-google",
    );
    expect(matchCampaign("Antes disso, quero orçamento para vídeos", [videos], SESSION)).toBeNull();
  });

  it("a campaign tied to another channel does not match here", () => {
    const stuck: WhatsappCampaign = { ...propertyDevelopers, channel_session_id: OTHER_SESSION };
    expect(matchCampaign("marketing para incorporadoras", [stuck], SESSION)).toBeNull();
    expect(matchCampaign("marketing para incorporadoras", [stuck], OTHER_SESSION)?.id).toBe(
      "incorporadoras-meta",
    );
  });

  it("first matching campaign wins", () => {
    const a: WhatsappCampaign = { id: "a", match: { tipo: "contains", valor: "orçamento" } };
    const b: WhatsappCampaign = { id: "b", match: { tipo: "contains", valor: "orçamento para vídeos" } };
    expect(matchCampaign("quero orçamento para vídeos", [a, b], SESSION)?.id).toBe("a");
  });
});

describe("lerCampanhas / schema", () => {
  it("reads the organizations.settings list", () => {
    const campaigns = readCampaigns({ campanhas_whatsapp: [propertyDevelopers] });
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0]?.id).toBe("incorporadoras-meta");
  });

  it("absent/malformed settings → empty list, never throws", () => {
    expect(readCampaigns(null)).toEqual([]);
    expect(readCampaigns({})).toEqual([]);
    expect(readCampaigns({ campanhas_whatsapp: "lixo" })).toEqual([]);
  });

  it("discards malformed items without losing valid ones", () => {
    const r = parseCampaigns([{ id: "x" }, propertyDevelopers, { id: "y", match: { tipo: "contains", valor: "ab" } }]);
    expect(r.map((c) => c.id)).toEqual(["incorporadoras-meta"]);
  });
});
