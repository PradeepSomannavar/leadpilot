import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/v1/anuncios/google/[org]/route";
import {
  lerIdentificadoresGoogle,
  identificadorParaUpload,
} from "@/lib/plataformas-de-anuncio/google/identificadores";
import { montarEvento } from "@/lib/plataformas-de-anuncio/google/data-manager";
import type { ConversaoOffline, CredencialDeConversao } from "@/lib/plataformas-de-anuncio/types";

const mock = vi.hoisted(() => ({ criar: vi.fn(), rate: vi.fn() }));
vi.mock("@/lib/plataformas-de-anuncio/google/captura-de-clique", () => ({
  criarClickRef: mock.criar,
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: mock.rate }));
vi.mock("@/lib/plataformas-de-anuncio/landing-config", () => ({
  lerConfigDaLanding: async () => ({
    whatsappE164: "+5511999999999",
    messageTemplate: "Olá [ref:{token}]",
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const q = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({ data: { id: "org" }, error: null }),
      };
      return q;
    },
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mock.criar.mockResolvedValue({ token: "2ABCDE" });
  mock.rate.mockResolvedValue({ allowed: true });
});
const open = (query: string) =>
  GET(new NextRequest(`https://example.test/api/v1/anuncios/google/loja?${query}`), {
    params: Promise.resolve({ org: "loja" }),
  });

describe("capture of Google identifiers", () => {
  it("captures separate explicit labels and IDs, without accepting private parameters or macros", async () => {
    await open(new URLSearchParams({
      gclid: "clique",
      utm_campaign: "Campanha Rio",
      utm_adset: "Grupo Barra",
      utm_ad: "Anúncio A",
      utm_term: "consulta",
      utm_content: "texto",
      campaignid: "90071992547409930001",
      adgroupid: "456",
      creative: "789",
      google_customer_id: "1234567890",
      email: "privado",
      utm_medium: "{network}",
    }).toString());
    expect(mock.criar).toHaveBeenCalledWith(expect.anything(), "org", { gclid: "clique" }, {
      utm_campaign: "Campanha Rio",
      utm_adset: "Grupo Barra",
      utm_ad: "Anúncio A",
      utm_term: "consulta",
      utm_content: "texto",
      google_campaign_id: "90071992547409930001",
      google_adgroup_id: "456",
      google_ad_id: "789",
      google_customer_id: "1234567890",
    });
  });
  it.each(["gclid", "gbraid", "wbraid"])(
    "takes %s from click to capture without renaming",
    async (type) => {
      const response = await open(`${type}=click-1&utm_campaign=teste&email=nao-persistir`);
      expect(response.status).toBe(302);
      expect(mock.criar).toHaveBeenCalledWith(
        expect.anything(),
        "org",
        { [type]: "click-1" },
        { utm_campaign: "teste" },
      );
      expect(decodeURIComponent(response.headers.get("location") ?? "")).toContain("[ref:2ABCDE]");
    },
  );
  it.each(["", "gclid=%7Bgclid%7D", "wbraid=%3Cscript%3E", `gclid=${"a".repeat(513)}`])(
    "preserves access to WhatsApp without fabricating invalid origin (%s)",
    async (query) => {
      const response = await open(query);
      expect(response.status).toBe(302);
      const body = decodeURIComponent(response.headers.get("location") ?? "");
      expect(body).toContain("wa.me");
      expect(body).not.toContain("2ABCDE");
      expect(mock.criar).not.toHaveBeenCalled();
    },
  );
  it("reject object without identity and choose legacy identifier with explicit precedence", () => {
    expect(lerIdentificadoresGoogle({ token: "nao-e-clique" })).toBeNull();
    expect(identificadorParaUpload({ gclid: "g", gbraid: "b" })).toEqual({ gclid: "g" });
    expect(identificadorParaUpload({ wbraid: "w" })).toEqual({ wbraid: "w" });
  });
  it("Data Manager preserves wbraid and omits value in qualification", () => {
    const credential = {
      google: { customerId: "1234567890", conversionActionId: "42" },
    } as CredencialDeConversao;
    const conversion = {
      eventoId: "lead:QualifiedLead",
      ocorridoEm: new Date("2026-09-24T01:00:00Z"),
      cliqueDeOrigem: "w",
      identificadoresGoogle: { wbraid: "w" },
      valorCentavos: null,
      moeda: "BRL",
    } as ConversaoOffline;
    const event = montarEvento(credential, conversion).events[0];
    expect(event?.adIdentifiers).toEqual({ wbraid: "w" });
    expect(event).not.toHaveProperty("conversionValue");
    expect(event).not.toHaveProperty("currency");
  });
});
