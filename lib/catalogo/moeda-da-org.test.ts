import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_CURRENCY } from "@/lib/money";

import { organizationCurrency } from "./moeda-da-org";

function supabaseWith(data: unknown, error: unknown = null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data, error }),
        }),
      }),
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("moedaDaOrganizacao", () => {
  it("returns the declared currency", async () => {
    const currency = await organizationCurrency(supabaseWith({ currency: "MXN" }), "org-1");
    expect(currency).toBe("MXN");
  });

  it("missing row uses the default with an observable fallback", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const currency = await organizationCurrency(supabaseWith(null), "org-1");

    expect(currency).toBe(DEFAULT_CURRENCY);
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0]![0]).toContain("moeda-da-org");
  });

  it("query errors use the default with an observable fallback", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const currency = await organizationCurrency(
      supabaseWith(null, { message: "permission denied" }),
      "org-1",
    );

    expect(currency).toBe(DEFAULT_CURRENCY);
    expect(spy).toHaveBeenCalledOnce();
  });
});
