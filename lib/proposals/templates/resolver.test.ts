import { describe, expect, it } from "vitest";
import { resolveTemplate } from "./resolver";

function dbFake(row: Record<string, unknown> | null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: row, error: null }),
            }),
          }),
        }),
      }),
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("resolverModelo — cópia of the organizaçãthe vence; without cópia, cai in the código; without the dois, null", () => {
  it("organizaçãthe tem cópia ativa: returns the cópia, origem 'organizacao'", async () => {
    const db = dbFake({
      slug: "institucional",
      version: 3,
      sections: [{ id: "s1", title: "Summary", title_es: null, body: "...", body_es: null, required: true, conditional: false }],
      section_order: ["s1"],
    });
    const template = await resolveTemplate(db, "org-1", "institucional");
    expect(template).toMatchObject({ slug: "institucional", version: 3, origem: "organizacao" });
  });

  it("organizaçãthe without cópia and slug fora of the MODELOS_BASE (vazio hoje): returns null, nãthe lançthe", async () => {
    const db = dbFake(null);
    const template = await resolveTemplate(db, "org-1", "institucional");
    expect(template).toBeNull();
  });

  it.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
    "slug '%s' (propriedade herdada de Object.prototype): devolve null, não um modelo fantasma (achado Important da revisão final da M0)",
    async (slugDangerous) => {
      const db = dbFake(null);
      const template = await resolveTemplate(db, "org-1", slugDangerous);
      expect(template).toBeNull();
    },
  );
});
