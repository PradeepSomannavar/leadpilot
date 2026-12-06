import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  organizacao: { id: "org-a" } as { id: string } | null,
  config: {
    whatsapp_e164: "+5511999999999",
    message_template: "Hi! I came from the website. [ref:{token}]",
    enabled: true,
  } as { whatsapp_e164: string; message_template: string; enabled: boolean } | null,
  erroDoInsert: null as { code: string; message: string } | null,
  inserts: [] as Record<string, unknown>[],
  permitido: true,
}));

vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: state.permitido }),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (table === "meta_ads_click_refs") {
        return {
          insert: async (values: Record<string, unknown>) => {
            state.inserts.push(values);
            return { error: state.erroDoInsert };
          },
        };
      }
      const queryLocal: Record<string, unknown> = {};
      queryLocal.select = () => queryLocal;
      queryLocal.eq = () => queryLocal;
      queryLocal.maybeSingle = async () => ({
        data: table === "organizations" ? state.organizacao : state.config,
        error: null,
      });
      return queryLocal;
    },
  }),
}));

import { GET } from "@/app/api/v1/anuncios/meta/[org]/route";
import { matchClickRef } from "@/lib/plataformas-de-anuncio/meta/captura-de-clique";
import { textWithoutRef as textoSemRef } from "@/lib/plataformas-de-anuncio/pagina-de-captura";

const call = (query: string) =>
  GET(
    new NextRequest(`https://crm.example/api/v1/anuncios/meta/acme${query}`, {
      headers: { "x-forwarded-for": "203.0.113.7" },
    }),
    { params: Promise.resolve({ org: "acme" }) },
  );

const UTM_COMPLETE =
  "?utm_source=meta&utm_campaign=black-friday&utm_adset=mulheres-25-34&utm_ad=video-depoimento-v3";

beforeEach(() => {
  state.organizacao = { id: "org-a" };
  state.config = {
    whatsapp_e164: "+5511999999999",
    message_template: "Hi! I came from the website. [ref:{token}]",
    enabled: true,
  };
  state.erroDoInsert = null;
  state.inserts = [];
  state.permitido = true;
});

describe("GET /api/v1/anuncios/meta/[org]", () => {
  it("save the UTMs and send them to WhatsApp with the ref in the text", async () => {
    const answer = await call(UTM_COMPLETE);

    expect(answer.status).toBe(302);
    const destination = decodeURIComponent(answer.headers.get("location") ?? "");
    expect(destination).toContain("https://wa.me/5511999999999");
    expect(destination).toMatch(/\[ref:[2-9A-HJ-NP-Z]{6}\]/);

    expect(state.inserts).toHaveLength(1);
    const row = state.inserts[0]!;
    expect(row.organization_id).toBe("org-a");
    expect(row.utm).toEqual({
      utm_source: "meta",
      utm_campaign: "black-friday",
      utm_adset: "mulheres-25-34",
      utm_ad: "video-depoimento-v3",
    });
  });

  it("what is not a campaign key does not cross — neither to the ref nor to the table", async () => {
    await call("?utm_campaign=black-friday&nome=Fulano&telefone=5511999999999");

    expect(state.inserts[0]?.utm).toEqual({ utm_campaign: "black-friday" });


    expect(state.inserts[0]?.query_raw).toEqual({ utm_campaign: "black-friday" });
  });

  it("hit without any UTM: goes to WhatsApp without a ref, and doesn't record a line", async () => {
    const answer = await call("");

    expect(answer.status).toBe(302);
    const destination = decodeURIComponent(answer.headers.get("location") ?? "");
    expect(destination).toContain("https://wa.me/5511999999999");
    expect(destination).not.toContain("[ref:");
    expect(state.inserts).toHaveLength(0);
  });

  it("failure to record the ref: the person still arrives on WhatsApp, just without attribution", async () => {
    state.erroDoInsert = { code: "23503", message: "fk violation" };

    const answer = await call(UTM_COMPLETE);

    expect(answer.status).toBe(302);
    expect(decodeURIComponent(answer.headers.get("location") ?? "")).not.toContain("[ref:");
  });

  it("non-existent organization: neutral page, never 500 nor 'this organization does not exist'", async () => {
    state.organizacao = null;

    const answer = await call(UTM_COMPLETE);



    expect(answer.status).toBe(404);
    expect(await answer.text()).not.toContain("acme");
  });

  it("capture off: same ruler as non-existent organization", async () => {
    state.config = {
      whatsapp_e164: "+5511999999999",
      message_template: "Hi! I came from the website. [ref:{token}]",
      enabled: false,
    };

    const answer = await call(UTM_COMPLETE);
    expect(answer.status).toBe(404);
    expect(state.inserts).toHaveLength(0);
  });

  it("exceeded rate limit returns 429 without touching the bank", async () => {
    state.permitido = false;

    const answer = await call(UTM_COMPLETE);

    expect(answer.status).toBe(429);
    expect(answer.headers.get("Retry-After")).toBe("60");
    expect(state.inserts).toHaveLength(0);
  });
});

describe("textoSemRef", () => {
  it("remove the ENTIRE marker, not just the placeholder", () => {


    expect(textoSemRef("Hi! I came from the website. [ref:{token}]")).toBe("Hi! I came from the website.");
  });

  it("template that writes the placeholder outside of square brackets also comes out clean", () => {
    expect(textoSemRef("Vim pelo site {token}")).toBe("Vim pelo site");
  });
});

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTACT = "33333333-3333-3333-3333-333333333333";

describe("casarClickRef (Meta)", () => {

  function adminThatReturns(data: unknown, filters: Record<string, unknown> = {}) {
    const functionObjectnativecode = {
      update: () => functionObjectnativecode,
      eq: (field: string, value: unknown) => {
        filters[field] = value;
        return functionObjectnativecode;
      },
      is: (field: string, value: unknown) => {
        filters[field] = value;
        return functionObjectnativecode;
      },
      select: () => functionObjectnativecode,
      maybeSingle: async () => ({ data, error: null }),
    };
    return { from: () => functionObjectnativecode };
  }

  it("consumes the ref and returns the UTMs saved on click", async () => {
    const filters: Record<string, unknown> = {};
    const admin = adminThatReturns({ utm: { utm_campaign: "black-friday" } }, filters);

    const casado = await matchClickRef(admin as never, ORG, "K7M2P9", CONTACT);

    expect(casado).toEqual({ utm: { utm_campaign: "black-friday" } });


    expect(filters.organization_id).toBe(ORG);
    expect(filters.token).toBe("K7M2P9");
    expect(filters.matched_at).toBeNull();
  });

  it("ref already consumed does not match (UPDATE does not find line)", async () => {
    const casado = await matchClickRef(adminThatReturns(null) as never, ORG, "K7M2P9", CONTACT);
    expect(casado).toBeNull();
  });

  it("line without UTM does not become an attribution", async () => {
    const casado = await matchClickRef(adminThatReturns({ utm: {} }) as never, ORG, "K7M2P9", CONTACT);
    expect(casado).toBeNull();
  });
});

describe("the capture route is reachable by whoever clicked", () => {
  it("the proxy does not require a session from anyone arriving from the landing button", async () => {
    const { isPublicPath } = await import("@/lib/auth/public-paths");
    expect(isPublicPath("/api/v1/anuncios/meta/loja")).toBe(true);

    expect(isPublicPath("/api/v1/anuncios/meta/loja/admin")).toBe(false);
    expect(isPublicPath("/api/v1/anuncios/meta")).toBe(false);
  });
});
