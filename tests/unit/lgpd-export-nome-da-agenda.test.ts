import { describe, expect, it, vi } from "vitest";

const ROW = {
  id: "c1",
  name: null,
  display_name: null,
  address_book_name: "Maria caloteira",
  email: null,
  phone_number: "+5511999998888",
  created_at: "2026-01-02T03:04:05.000Z",
};

vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.test" } }));
vi.mock("@/lib/installation/config", () => ({ installationValue: async () => ({ valor: "" }) }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    const org = { legal_name: "Bem Viver LTDA", display_name: "Bem Viver", country: null, timezone: "America/Sao_Paulo" };
    const query = (table: string): unknown => {
      let columns: string[] | null = null;
      const row = (): Record<string, unknown> | null => {
        if (table === "organizations") return org;
        if (table !== "contacts" || columns === null) return null;
        const requests = columns;
        return Object.fromEntries(Object.entries(ROW).filter(([k]) => requests.includes(k)));
      };
      const q: unknown = new Proxy(
        {},
        {
          get(_, prop) {
            if (prop === "then")
              return (ok: (v: unknown) => unknown, error: (e: unknown) => unknown) =>
                Promise.resolve({ data: table === "organizations" ? [org] : [], error: null, count: 0 }).then(ok, error);
            if (prop === "maybeSingle" || prop === "single") return async () => ({ data: row(), error: null });
            if (prop === "select")
              return (sel?: string) => {
                if (typeof sel === "string") columns = sel.split(",").map((c) => c.trim());
                return q;
              };
            return () => q;
          },
        },
      );
      return q;
    };
    return { from: query, rpc: async () => ({ data: null, error: null }) };
  },
}));

import { collectExportData } from "@/lib/lgpd/export-collector";

describe("export LGPD: the name of the phone's phonebook", () => {
  it("comes out in the data.json contact, in the proper field", async () => {
    const p = await collectExportData({
      organizationId: "org-1",
      requestId: "r1",
      contactId: "c1",
      externalCustomerId: null,
    });

    expect(p.contact?.phone_number).toBe("+5511999998888");
    expect(p.contact?.address_book_name).toBe("Maria caloteira");
  });
});
