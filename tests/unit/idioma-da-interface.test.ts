import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMAS, IDIOMA_PADRAO, normalizarIdioma, parseAcceptLanguage } from "@/lib/i18n/idiomas";
import { NAV_DESTINATIONS, NAV_GROUPS } from "@/lib/navigation/registry";

describe("traduzir", () => {

  it("em português devolve a própria chave — ela É o texto", () => {
    expect(traduzir("Take over", "en")).toBe("Take over");
  });


  it("nunca devolve vazio", () => {
    // Uma tradução parcial não pode deixar a tela PIOR do que estava.
    for (const texto of ["Take over", "qualquer coisa", "…"]) {
      for (const idioma of IDIOMAS) {
        expect(traduzir(texto, idioma).length).toBeGreaterThan(0);
      }
    }
  });
});

describe("normalizar o idioma que veio do perfil", () => {
  it("aceita os que sabemos servir", () => {
    expect(normalizarIdioma("en")).toBe("en");
    expect(normalizarIdioma("pt-BR")).toBe("en");
  });

  it("fecha no padrão para o que não conhece", () => {
    // `en-US` esteve no seletor por muito tempo e nunca teve tradução. Um
    // perfil antigo ainda o traz, e deixá-lo passar mostraria a CHAVE na tela.
    expect(normalizarIdioma("en-US")).toBe(IDIOMA_PADRAO);
    expect(normalizarIdioma("klingon")).toBe(IDIOMA_PADRAO);
    expect(normalizarIdioma(null)).toBe(IDIOMA_PADRAO);
    expect(normalizarIdioma(undefined)).toBe(IDIOMA_PADRAO);
  });
});

describe("Accept-Language de quem ainda não tem sessão", () => {
  it("acha o primeiro idioma suportado na ORDEM de preferência, não no maior q", () => {
    expect(parseAcceptLanguage("fr;q=0.9,es;q=0.8")).toBeNull();
    expect(parseAcceptLanguage("en;q=0.9,es;q=0.8")).toBe("en");
  });

  it("reconhece a família do idioma, não só a tag exata", () => {
    expect(parseAcceptLanguage("es-MX,es;q=0.9,en;q=0.8")).toBe("en");
    expect(parseAcceptLanguage("pt-PT,pt;q=0.9")).toBeNull();
  });

  it("sem nenhum idioma suportado na lista, devolve null (cai no padrão depois)", () => {
    expect(parseAcceptLanguage("fr-FR,fr;q=0.9,de;q=0.8")).toBeNull();
  });

  it("cabeçalho ausente ou vazio devolve null", () => {
    expect(parseAcceptLanguage(null)).toBeNull();
    expect(parseAcceptLanguage(undefined)).toBeNull();
    expect(parseAcceptLanguage("")).toBeNull();
  });
});

describe("os elos que somem sem barulho", () => {
  it("o idioma CHEGA ao cliente, e por contexto PRÓPRIO", () => {
    // Buscá-lo numa consulta própria faria a tela aparecer em português e
    // trocar meio segundo depois, em toda navegação — pior que não traduzir.
    expect(readFileSync("lib/auth/types.ts", "utf8")).toMatch(/locale\?: string \| null/);
    expect(readFileSync("lib/auth/server.ts", "utf8")).toMatch(
      /user\.user_metadata\?\.locale as string \| undefined/,
    );
    const servidor = readFileSync("lib/auth/server.ts", "utf8");
    expect(servidor, "a membership deixou de trazer o idioma da organização").toMatch(
      /organizations\((?=[^)]*\blocale\b)[^)]*\)/,
    );
    expect(servidor, "o idioma da sessão parou de cair na organização").toMatch(
      /locale \?\? \(await localeDaOrgAtiva\(memberships\)\)/,
    );
    expect(readFileSync("lib/auth/types.ts", "utf8")).toMatch(/idioma: Idioma/);
    const layout = readFileSync("app/app/layout.tsx", "utf8");
    expect(layout).toMatch(/<IdiomaProvider locale=\{user\.idioma\}>/);
    for (const tela of ["app/onboarding/layout.tsx", "app/get-started/page.tsx"]) {
      expect(readFileSync(tela, "utf8"), `${tela} passa a preferência crua ao provider`).not.toMatch(
        /<IdiomaProvider locale=\{user\.locale\}>/,
      );
    }
    expect(
      readFileSync("lib/i18n/IdiomaProvider.tsx", "utf8"),
      "o provider de idioma voltou a depender da autenticação",
    ).not.toMatch(/^import .*auth/m);
  });

  it("a validação do perfil usa a MESMA lista do dicionário", () => {
    expect(readFileSync("lib/schemas/settings.ts", "utf8")).toMatch(/const LOCALES = IDIOMAS;/);
  });

  it("o seletor oferece só o que MUDA a tela", () => {
    for (const arquivo of ["app/app/settings/profile/_form.tsx", "app/app/settings/tenant/_form.tsx"]) {
      const fonte = readFileSync(arquivo, "utf8");
      expect(fonte, `${arquivo} voltou a listar idioma à mão`).not.toMatch(
        /<SelectItem\s+value="(pt-BR|es|en-US|zh-CN)"/,
      );
      expect(fonte, `${arquivo} deixou de ler a lista do registro`).toMatch(/IDIOMAS_VISIVEIS\.map/);
    }
  });

  it("a barra lateral traduz — ela aparece em TODA tela", () => {
    // Sem ela, escolher espanhol não mudaria nada visível no primeiro clique, e
    // o operador concluiria que a opção segue sendo decorativa.
    const fonte = readFileSync("components/shell/Sidebar.tsx", "utf8");
    expect(fonte).toMatch(/const t = useT\(\);/);
    expect(fonte).toMatch(/\{t\(item\.label\)\}/);
  });

  it("o inbox traduz o que se usa o dia inteiro", () => {
    for (const arquivo of [
      "components/inbox/ConversationHeader.tsx",
      "components/inbox/Composer.tsx",
      "components/inbox/InboxFilters.tsx",
    ]) {
      expect(readFileSync(arquivo, "utf8"), arquivo).toMatch(/const t = useT\(\);/);
    }
  });
});
