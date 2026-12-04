import { describe, expect, it } from "vitest";

import { PUBLIC_PATHS } from "@/lib/auth/public-paths";
import type { OutputBranding } from "@/lib/branding/saida";
import {
  MODELOS_DE_ACESSO,
  assuntoDoModelo,
  montarTemplateDeAcesso,
} from "@/lib/email/templates/acesso-gotrue";

const BRAND: OutputBranding = {
  nome: 'Acme "Test" & Cia',
  logoUrl: "https://exemplo.test/logo.png",
  accent: "#506d48",
  accentFg: "#ffffff",
  origens: { nome: "instalacao", cor: "instalacao" },
};

describe("GoTrue access templates", () => {
  for (const template of MODELOS_DE_ACESSO) {
    describe(template, () => {
      const html = montarTemplateDeAcesso(template, BRAND);

      it("Links through token_hash without depending on cookies", () => {
        expect(html).toContain("{{ .TokenHash }}");
        expect(html).not.toContain("{{ .ConfirmationURL }}");
      });

      it("Uses `&`, never `?`, because `.RedirectTo` already contains `?type=`", () => {
        expect(html).toContain("{{ .RedirectTo }}&token_hash={{ .TokenHash }}");
        expect(html).not.toContain("{{ .RedirectTo }}?token_hash");
      });

      it("No script-rendering placeholder remains", () => {
        expect(html).not.toMatch(/__[A-Z_]+__/);
      });

      it("Escapes branding because it comes from free database text", () => {
        expect(html).toContain("Acme &quot;Test&quot; &amp; Cia");
        expect(html).not.toContain('Acme "Test" & Cia');
      });

      it("The subject includes branding instead of default GoTrue English", () => {
        expect(assuntoDoModelo(template, BRAND)).toContain(BRAND.nome);
      });
    });
  }

  it("Without a configured logo, nothing is rendered in its place", () => {
    const html = montarTemplateDeAcesso("confirmation", { ...BRAND, logoUrl: null });
    expect(html).not.toContain("<img");
  });

  it("The template route is PUBLIC so GoTrue does not receive a login screen", () => {
    const publicValue = (p: string) => PUBLIC_PATHS.some((re) => re.test(p));
    for (const templateLocal of MODELOS_DE_ACESSO) {
      expect(publicValue(`/email-templates/${templateLocal}`)).toBe(true);
    }
    expect(publicValue("/email-templates/qualquer-outra")).toBe(false);
    expect(publicValue("/email-templates/confirmation/x")).toBe(false);
  });
});
