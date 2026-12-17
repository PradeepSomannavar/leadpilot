// @vitest-environment node
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const ADDRESS = {
  zip_code: "80000-000",
  street: "Rua XV de Novembro",
  number: "120",
  complement: "apto 42",
  district: "Centro",
  city: "Curitiba",
  state: "PR",
};

const ROW = {
  id: "c1",
  name: "Lia",
  display_name: null,
  email: null,
  phone_number: "+5541999998888",
  created_at: "2026-01-02T03:04:05.000Z",
  ...ADDRESS,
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
import { renderLgpdPdf } from "@/lib/lgpd/pdf-renderer";

async function textDoPdf(bytes: Uint8Array | Buffer): Promise<string> {
  const fonts =
    join(dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json")), "standard_fonts")
      .replaceAll("\\", "/") + "/";
  const task = getDocument({ data: new Uint8Array(bytes), standardFontDataUrl: fonts });
  const document = await task.promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= document.numPages; n++) {
      const content = await (await document.getPage(n)).getTextContent();
      pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
    }
    return pages.join("\n").replace(/\s+/g, " ");
  } finally {
    await task.destroy();
  }
}

describe("export LGPD: the address of the individual", () => {
  it("comes out in the data.json contact and in the PDF", async () => {
    const p = await collectExportData({
      organizationId: "org-1",
      requestId: "r1",
      contactId: "c1",
      externalCustomerId: null,
    });

    expect(p.contact?.phone_number).toBe("+5541999998888");
    expect(p.contact).toMatchObject(ADDRESS);

    const text = await textDoPdf(await renderLgpdPdf(p));
    expect(text).toContain("Rua XV de Novembro, 120, apto 42, Centro, Curitiba, PR, 80000-000");
  });
});
