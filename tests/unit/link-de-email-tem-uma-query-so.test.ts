import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const raiz = process.cwd();
const ler = (p: string) => readFileSync(join(raiz, p), "utf8");

const PARES = [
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

describe("o link do e-mail de auth tem UMA query só", () => {
  for (const { fluxo, action, template } of PARES) {
    it(`${fluxo}: o Action ABRE a query com ?type=`, () => {
      const fonte = ler(action);
      // Guarda de vacuidade: arquivo movido ou vazio faria o `toMatch` abaixo
      // falhar por ausência de dado, e a mensagem não diria isso.
      expect(fonte.length, `${action} veio vazio — o teste ficou cego`).toBeGreaterThan(200);
      expect(
        fonte,
        `${action} precisa anexar ?type=${fluxo} ao redirect — é o que sobrevive ao hop do GoTrue no formato PKCE`,
      ).toMatch(new RegExp(`/auth/confirm\\?type=${fluxo}`));
    });

    it(`${fluxo}: o template CONTINUA a query com &token_hash=`, () => {
      const html = ler(template);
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
