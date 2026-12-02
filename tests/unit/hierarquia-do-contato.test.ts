import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { resolverHierarquiaDoContato } from "@/lib/plataformas-de-anuncio/hierarquia-do-contato";

const { leitura: reading, credencial: credential } = vi.hoisted(() => ({
  leitura: vi.fn(),
  credencial: vi.fn(),
}));

vi.mock("@/lib/plataformas-de-anuncio/meta/hierarquia-do-anuncio", () => ({
  lerHierarquiaDoAnuncio: reading,
}));
vi.mock("@/lib/plataformas-de-anuncio/credenciais-de-leitura", () => ({
  lerCredencialDeLeitura: credential,
}));

const ORG = "org-1";
const AD = "120210000000000";

const AGO_ONE_DAY = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
const AGO_ONE_MONTH = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

const ROW = {
  ad_name: "Criativo 07",
  adset_id: "6123",
  adset_name: "Lookalike 1%",
  campaign_id: "2345",
  campaign_name: "Leads Setembro",
};


function adminFalse(row: Record<string, unknown> | null) {
  const upserts: Record<string, unknown>[] = [];
  const filters: Record<string, unknown> = {};
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: (column: string, value: unknown) => {
      filters[column] = value;
      return chain;
    },
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const admin = {
    from: () => ({
      ...chain,
      upsert: async (rowNew: Record<string, unknown>) => {
        upserts.push(rowNew);
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
  return { admin, upserts, filtros: filters };
}

const withToken = () =>
  credential.mockResolvedValue({ ok: true, credencial: { accessToken: "tok" } });

beforeEach(() => {
  reading.mockReset();
  credential.mockReset();
});

describe("when quota is NOT spent", () => {
  it("fresh line in cache: platform is not even called", async () => {
    withToken();
    const { admin } = adminFalse({ ...ROW, fetched_at: AGO_ONE_DAY });

    const r = await resolverHierarquiaDoContato(admin, ORG, AD);

    expect(reading).not.toHaveBeenCalled();
    expect(r).toEqual({
      adId: AD,
      adName: "Criativo 07",
      adsetId: "6123",
      adsetName: "Lookalike 1%",
      campaignId: "2345",
      campaignName: "Leads Setembro",
    });
  });

  it("without reading connection there is no one to ask", async () => {
    credential.mockResolvedValue({ ok: false, motivo: "sem_conexao" });
    const { admin } = adminFalse(null);

    expect(await resolverHierarquiaDoContato(admin, ORG, AD)).toBeNull();
    expect(reading).not.toHaveBeenCalled();
  });
});

describe("when the line won", () => {
  it("ask again and rewrite, with the new date", async () => {
    withToken();
    reading.mockResolvedValue({
      ok: true,
      dados: {
        adId: AD,
        adName: "Criativo 09",
        adsetId: "6123",
        adsetName: "Lookalike 1%",
        campaignId: "2345",
        campaignName: "Leads Outubro",
      },
    });
    const { admin, upserts } = adminFalse({ ...ROW, fetched_at: AGO_ONE_MONTH });

    const r = await resolverHierarquiaDoContato(admin, ORG, AD);

    expect(r?.campaignName).toBe("Leads Outubro");
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({
      organization_id: ORG,
      platform: "meta_ads",
      ad_id: AD,
      campaign_name: "Leads Outubro",
    });
  });

  it("COTA returns the old name, and NEVER records empty", async () => {


    withToken();
    reading.mockResolvedValue({
      ok: false,
      falha: "limite_de_chamadas",
      detalhe: "rate limit",
    });
    const { admin, upserts } = adminFalse({ ...ROW, fetched_at: AGO_ONE_MONTH });

    const r = await resolverHierarquiaDoContato(admin, ORG, AD);

    expect(r?.campaignName).toBe("Leads Setembro");
    expect(upserts).toHaveLength(0);
  });

  it("invalid token also returns the old one, without deleting anything", async () => {
    withToken();
    reading.mockResolvedValue({ ok: false, falha: "token_invalido", detalhe: "x" });
    const { admin, upserts } = adminFalse({ ...ROW, fetched_at: AGO_ONE_MONTH });

    expect((await resolverHierarquiaDoContato(admin, ORG, AD))?.adName).toBe("Criativo 07");
    expect(upserts).toHaveLength(0);
  });
});

describe("when there is nothing saved", () => {
  it("resolve, record and return", async () => {
    withToken();
    reading.mockResolvedValue({
      ok: true,
      dados: {
        adId: AD,
        adName: "Criativo 07",
        adsetId: "6123",
        adsetName: "Lookalike 1%",
        campaignId: "2345",
        campaignName: "Leads Setembro",
      },
    });
    const { admin, upserts, filtros: filters } = adminFalse(null);

    const r = await resolverHierarquiaDoContato(admin, ORG, AD);

    expect(r?.campaignName).toBe("Leads Setembro");
    expect(upserts).toHaveLength(1);
    expect(filters.organization_id).toBe(ORG);
  });

  it("network failure returns null instead of dropping the token", async () => {
    withToken();
    reading.mockResolvedValue({ ok: false, falha: "transitorio", detalhe: "ECONNRESET" });
    const { admin } = adminFalse(null);

    expect(await resolverHierarquiaDoContato(admin, ORG, AD)).toBeNull();
  });
});
