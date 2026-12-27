import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { translate } from "@/lib/i18n/dicionario";
import { IDIOMAS, IDIOMA_PADRAO, normalizeLanguage, parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { NAV_DESTINATIONS, NAV_GROUPS } from "@/lib/navigation/registry";

describe("traduzir", () => {

  it("in Portuguese returns the key itself — it IS the text", () => {
    expect(translate("Take over", "en")).toBe("Take over");
  });


  it("never returns empty", () => {

    for (const text of ["Take over", "qualquer coisa", "…"]) {
      for (const idioma of IDIOMAS) {
        expect(translate(text, idioma).length).toBeGreaterThan(0);
      }
    }
  });
});

describe("normalize the language that came from the profile", () => {
  it("accept those we know how to serve", () => {
    expect(normalizeLanguage("en")).toBe("en");
    expect(normalizeLanguage("pt-BR")).toBe("en");
  });

  it("closes in the default for those who don't know", () => {


    expect(normalizeLanguage("en-US")).toBe(IDIOMA_PADRAO);
    expect(normalizeLanguage("klingon")).toBe(IDIOMA_PADRAO);
    expect(normalizeLanguage(null)).toBe(IDIOMA_PADRAO);
    expect(normalizeLanguage(undefined)).toBe(IDIOMA_PADRAO);
  });
});

describe("Accept-Language from someone who is not yet logged in", () => {
  it("finds the first supported language in the ORDER of preference, not the highest q", () => {
    expect(parseAcceptLanguage("fr;q=0.9,es;q=0.8")).toBeNull();
    expect(parseAcceptLanguage("en;q=0.9,es;q=0.8")).toBe("en");
  });

  it("recognizes the language family, not just the exact tag", () => {
    expect(parseAcceptLanguage("es-MX,es;q=0.9,en;q=0.8")).toBe("en");
    expect(parseAcceptLanguage("pt-PT,pt;q=0.9")).toBeNull();
  });

  it("without any supported language in the list, returns null (falls back to default later)", () => {
    expect(parseAcceptLanguage("fr-FR,fr;q=0.9,de;q=0.8")).toBeNull();
  });

  it("missing or empty header returns null", () => {
    expect(parseAcceptLanguage(null)).toBeNull();
    expect(parseAcceptLanguage(undefined)).toBeNull();
    expect(parseAcceptLanguage("")).toBeNull();
  });
});

describe("the links that disappear without noise", () => {
  it("the language REACHES the client, and through its OWN context", () => {


    expect(readFileSync("lib/auth/types.ts", "utf8")).toMatch(/locale\?: string \| null/);
    expect(readFileSync("lib/auth/server.ts", "utf8")).toMatch(
      /user\.user_metadata\?\.locale as string \| undefined/,
    );
    const server = readFileSync("lib/auth/server.ts", "utf8");
    expect(server, "a membership deixou de trazer o idioma da organização").toMatch(
      /organizations\((?=[^)]*\blocale\b)[^)]*\)/,
    );
    expect(server, "o idioma da sessão parou de cair na organização").toMatch(
      /locale \?\? \(await localeDaOrgAtiva\(memberships\)\)/,
    );
    expect(readFileSync("lib/auth/types.ts", "utf8")).toMatch(/idioma: Idioma/);
    const layout = readFileSync("app/app/layout.tsx", "utf8");
    expect(layout).toMatch(/<IdiomaProvider locale=\{user\.idioma\}>/);
    for (const screen of ["app/onboarding/layout.tsx", "app/get-started/page.tsx"]) {
      expect(readFileSync(screen, "utf8"), `${screen} passa a preferência crua ao provider`).not.toMatch(
        /<IdiomaProvider locale=\{user\.locale\}>/,
      );
    }
    expect(
      readFileSync("lib/i18n/LanguageProvider.tsx", "utf8"),
      "o provider de idioma voltou a depender da autenticação",
    ).not.toMatch(/^import .*auth/m);
  });

  it("profile validation uses the SAME dictionary list", () => {
    expect(readFileSync("lib/schemas/settings.ts", "utf8")).toMatch(/const LOCALES = IDIOMAS;/);
  });

  it("the selector only offers what CHANGES the screen", () => {
    for (const file of ["app/app/settings/profile/_form.tsx", "app/app/settings/tenant/_form.tsx"]) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} voltou a listar idioma à mão`).not.toMatch(
        /<SelectItem\s+value="(pt-BR|es|en-US|zh-CN)"/,
      );
      expect(source, `${file} deixou de ler a lista do registro`).toMatch(/VISIBLE_LANGUAGES\.map/);
    }
  });

  it("the sidebar translates — it appears on the ENTIRE screen", () => {


    const source = readFileSync("components/shell/Sidebar.tsx", "utf8");
    expect(source).toMatch(/const t = useT\(\);/);
    expect(source).toMatch(/\{t\(item\.label\)\}/);
  });

  it("inbox translates what you use all day long", () => {
    for (const file of [
      "components/inbox/ConversationHeader.tsx",
      "components/inbox/Composer.tsx",
      "components/inbox/InboxFilters.tsx",
    ]) {
      expect(readFileSync(file, "utf8"), file).toMatch(/const t = useT\(\);/);
    }
  });
});
