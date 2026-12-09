import { describe, expect, it, vi } from "vitest";
import { readAttribution } from "@/lib/conversions/leitura-da-atribuicao";

import {
  matchClickRef,
  createClickRef,
} from "@/lib/plataformas-de-anuncio/google/captura-de-clique";
import { extractAndStampGoogleAttribution } from "@/lib/plataformas-de-anuncio/google/atribuicao";

const ORG = "11111111-1111-1111-1111-111111111111";
const CONTACT = "33333333-3333-3333-3333-333333333333";

describe("criarClickRef", () => {
  it("writes the token↔gclid pair on the first attempt", async () => {
    const inserts: Record<string, unknown>[] = [];
    const admin = {
      from: () => ({
        insert: async (values: Record<string, unknown>) => {
          inserts.push(values);
          return { error: null };
        },
      }),
    };

    const created = await createClickRef(admin as never, ORG, "gclid-abc", { gclid: "gclid-abc" });

    expect(created).not.toBeNull();
    expect(created?.token).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    expect(inserts).toHaveLength(1);
    expect(inserts[0]?.organization_id).toBe(ORG);
    expect(inserts[0]?.gclid).toBe("gclid-abc");
  });

  it("tries another token when the generated one collides (23505) and gives up on a different error", async () => {
    let calls = 0;
    const admin = {
      from: () => ({
        insert: async () => {
          calls += 1;
          if (calls === 1) return { error: { code: "23505", message: "duplicate" } };
          return { error: null };
        },
      }),
    };

    const created = await createClickRef(admin as never, ORG, "gclid-abc", {});
    expect(created).not.toBeNull();
    expect(calls).toBe(2);
  });

  it("returns null without retrying when the error is not a token collision", async () => {
    let calls = 0;
    const admin = {
      from: () => ({
        insert: async () => {
          calls += 1;
          return { error: { code: "23503", message: "fk violation" } };
        },
      }),
    };

    const created = await createClickRef(admin as never, ORG, "gclid-abc", {});
    expect(created).toBeNull();


    expect(calls).toBe(1);
  });
});

describe("casarClickRef", () => {
  it("matches a never consumed token and returns the gclid", async () => {
    const filters: Record<string, unknown> = {};
    const admin = {
      from: () => {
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
          maybeSingle: async () => ({ data: { gclid: "gclid-xyz" }, error: null }),
        };
        return functionObjectnativecode;
      },
    };

    const casado = await matchClickRef(admin as never, ORG, "ABC123", CONTACT);
    expect(casado).toEqual({ gclid: "gclid-xyz" });


    expect(filters.organization_id).toBe(ORG);
    expect(filters.token).toBe("ABC123");
    expect(filters.matched_at).toBeNull();
  });

  it("returns null when the token has already been consumed (UPDATE does not match any row)", async () => {
    const admin = {
      from: () => {
        const functionObjectnativecode = {
          update: () => functionObjectnativecode,
          eq: () => functionObjectnativecode,
          is: () => functionObjectnativecode,
          select: () => functionObjectnativecode,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return functionObjectnativecode;
      },
    };

    const casado = await matchClickRef(admin as never, ORG, "ABC123", CONTACT);
    expect(casado).toBeNull();
  });
});

describe("extrairEEstamparAtribuicaoGoogle", () => {
  it("ignore message without the pattern [ref:XXXXXX]", async () => {
    const rpc = vi.fn();
    const admin = { from: () => ({}), rpc };

    await extractAndStampGoogleAttribution(admin as never, ORG, CONTACT, "Olá, quero saber mais!");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("ignore null text without trying anything", async () => {
    const rpc = vi.fn();
    const admin = { from: () => ({}), rpc };

    await extractAndStampGoogleAttribution(admin as never, ORG, CONTACT, null);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("finds the token, matches the click and prints the contact with gclid", async () => {
    const rpc = vi.fn(async (fn: string, paramsLocal: Record<string, unknown>) => ({ error: null }));
    const admin = {
      from: (table: string) => {
        if (table !== "google_ads_click_refs") throw new Error(`tabela inesperada: ${table}`);
        const functionObjectnativecode = {
          update: () => functionObjectnativecode,
          eq: () => functionObjectnativecode,
          is: () => functionObjectnativecode,
          select: () => functionObjectnativecode,
          maybeSingle: async () => ({ data: { gclid: "gclid-777" }, error: null }),
        };
        return functionObjectnativecode;
      },
      rpc,
    };

    await extractAndStampGoogleAttribution(
      admin as never,
      ORG,
      CONTACT,
      "Olá! Vim pelo anúncio e quero saber mais. [ref:7K9M2Q]",
    );

    expect(rpc).toHaveBeenCalledTimes(1);
    const [, params] = rpc.mock.calls[0] as [string, Record<string, unknown>];
    expect((params.p_metadata as Record<string, unknown>).ad_platform).toBe("google_ads");
    expect((params.p_metadata as Record<string, unknown>).ad_source_id).toBe("gclid-777");
  });

  it("does not print anything when the token does not match (already consumed or from another organization)", async () => {
    const rpc = vi.fn();
    const admin = {
      from: () => {
        const functionObjectnativecode = {
          update: () => functionObjectnativecode,
          eq: () => functionObjectnativecode,
          is: () => functionObjectnativecode,
          select: () => functionObjectnativecode,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return functionObjectnativecode;
      },
      rpc,
    };

    await extractAndStampGoogleAttribution(
      admin as never,
      ORG,
      CONTACT,
      "texto com [ref:ZZZZZZ] que não existe",
    );
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("preserved WhatsApp identifier when sending", () => {
  it.each(["gbraid", "wbraid"])("keeps %s in contact and conversion reading", async (type) => {
    let metadata: Record<string, unknown> = {};
    const admin = {
      from: (table: string) => {
        const q = {
          update: () => q,
          select: () => q,
          eq: () => q,
          is: () => q,
          maybeSingle: async () => ({
            error: null,
            data:
              table === "google_ads_click_refs"
                ? { gclid: null, gbraid: null, wbraid: null, [type]: "clique-braid" }
                : { phone_number: null, source_metadata: metadata },
          }),
        };
        return q;
      },
      rpc: async (fn: string, params: { p_metadata: Record<string, unknown> }) => {
        metadata = params.p_metadata;
        return { error: null };
      },
    };
    await extractAndStampGoogleAttribution(admin as never, ORG, CONTACT, "Olá [ref:7K9M2Q]");
    expect(await readAttribution(admin as never, ORG, CONTACT)).toEqual({
      temAtribuicao: true,
      atribuicao: {
        plataforma: "google_ads",
        cliqueDeOrigem: "clique-braid",
        telefone: null,
        identificadoresGoogle: { [type]: "clique-braid" },
      },
    });
  });
});
