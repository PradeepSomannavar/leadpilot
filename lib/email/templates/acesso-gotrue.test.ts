import { describe, expect, it } from "vitest";

import { PUBLIC_PATHS } from "@/lib/auth/public-paths";
import type { MarcaDeSaida } from "@/lib/branding/saida";
import {
  MODELOS_DE_ACESSO,
  assuntoDoModelo,
  montarTemplateDeAcesso,
} from "@/lib/email/templates/acesso-gotrue";

const MARCA: MarcaDeSaida = {
  nome: 'Acme "Test" & Cia',
  logoUrl: "https://exemplo.test/logo.png",
  accent: "#506d48",
  accentFg: "#ffffff",
  origens: { nome: "instalacao", cor: "instalacao" },
};

describe("moldes de acesso do GoTrue", () => {
  for (const modelo of MODELOS_DE_ACESSO) {
    describe(modelo, () => {
      const html = montarTemplateDeAcesso(modelo, MARCA);

      it("linka com token_hash — o formato que NÃO depende de cookie", () => {
        expect(html).toContain("{{ .TokenHash }}");
        expect(html).not.toContain("{{ .ConfirmationURL }}");
      });

      it("usa `&`, nunca `?` — `.RedirectTo` já traz `?type=`", () => {
        // Com `?` o separador duplica (`...?type=signup?token_hash=...`) e o
        // parser de URL do browser para de reconhecer `token_hash`.
        expect(html).toContain("{{ .RedirectTo }}&token_hash={{ .TokenHash }}");
        expect(html).not.toContain("{{ .RedirectTo }}?token_hash");
      });

      it("não sobrou placeholder de renderização por script", () => {
        expect(html).not.toMatch(/__[A-Z_]+__/);
      });

      it("escapa a marca — ela vem de texto livre no banco", () => {
        expect(html).toContain("Acme &quot;Test&quot; &amp; Cia");
        expect(html).not.toContain('Acme "Test" & Cia');
      });

      it("o assunto leva a marca — senão chega em inglês, do padrão do GoTrue", () => {
        expect(assuntoDoModelo(modelo, MARCA)).toContain(MARCA.nome);
      });
    });
  }

  it("sem logo configurado, nada é desenhado no lugar", () => {
    const html = montarTemplateDeAcesso("confirmation", { ...MARCA, logoUrl: null });
    expect(html).not.toContain("<img");
  });

  it("a rota dos moldes é PÚBLICA — senão o GoTrue recebe a tela de login", () => {
    const publico = (p: string) => PUBLIC_PATHS.some((re) => re.test(p));
    for (const modelo of MODELOS_DE_ACESSO) {
      expect(publico(`/email-templates/${modelo}`)).toBe(true);
    }
    // E não abre a porta para sub-path futuro nascer público de carona.
    expect(publico("/email-templates/qualquer-outra")).toBe(false);
    expect(publico("/email-templates/confirmation/x")).toBe(false);
  });
});
