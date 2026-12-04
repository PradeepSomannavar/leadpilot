import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

const PAIRS = [
  {
    fluxo: "recovery",
    action: "app/actions/auth/requestPasswordReset.ts",
    template: "supabase/templates/recovery.html",
  },
  {
    fluxo: "signup",
    action: "app/actions/auth/signUp.ts",
    template: "supabase/templates/confirmation.html",
  },
] as const;

describe("the auth email link has only ONE query", () => {
  for (const { fluxo: flow, action, template } of PAIRS) {
    it(`${flow}: Action OPENS the query with ?type=`, () => {
      const source = read(action);


      expect(source.length, `${action} veio vazio — o teste ficou cego`).toBeGreaterThan(200);
      expect(
        source,
        `${action} precisa anexar ?type=${flow} ao redirect — é o que sobrevive ao hop do GoTrue no formato PKCE`,
      ).toMatch(new RegExp(`/auth/confirm\\?type=${flow}`));
    });

    it(`${flow}: the template CONTINUES the query with &token_hash=`, () => {
      const html = read(template);
      expect(html.length, `${template} veio vazio — o teste ficou cego`).toBeGreaterThan(200);

      const href = /href="(\{\{ \.RedirectTo \}\}[^"]*)"/.exec(html)?.[1];
      expect(href, `${template}: não achei o href do RedirectTo — o teste ficou cego`).toBeTruthy();
      expect(
        href,
        `${template} precisa usar & (a query já foi aberta pelo Action); ? aqui duplica o separador e o browser para de enxergar token_hash`,
      ).toBe("{{ .RedirectTo }}&token_hash={{ .TokenHash }}");
    });
  }
});
