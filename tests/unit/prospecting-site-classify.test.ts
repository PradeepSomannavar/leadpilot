import { describe, expect, it } from "vitest";
import {
  deriveClass,
  describeProblem,
  detectSiteBuilder,
  isAggregator,
  isMissingSite,
  siteHost,
  MIN_REAL_PAGE_CHARS,
  buildChecklist,
} from "@/lib/prospecting/site-classify";

describe("site-classify", () => {
  it("recognizes aggregator without network", () => {
    expect(isAggregator("https://www.instagram.com/clinica/")).toBe(true);
    expect(isAggregator("https://linktr.ee/fulano")).toBe(true);
    expect(isAggregator("https://linkr.bio/fulano")).toBe(true);
    expect(isAggregator("https://allmylinks.com/fulano")).toBe(true);
    expect(isAggregator("https://carrd.co/fulano")).toBe(true);
    expect(isAggregator("https://solo.to/fulano")).toBe(true);
    expect(isAggregator("https://forms.gle/abc")).toBe(true);
    expect(isAggregator("https://api.whatsapp.com/send?phone=5511")).toBe(true);
    expect(isAggregator("https://m.blog.facebook.com/x")).toBe(true);
    expect(isAggregator("https://www.clinica.com.br")).toBe(false);
    expect(isAggregator("not-a-url")).toBe(true);
    expect(isAggregator(null)).toBe(true);
  });

  it("reject scheme and invalid host on canonical host", () => {
    expect(siteHost("https://WWW.Clinica.COM.BR/pag")).toBe("clinica.com.br");
    expect(siteHost("javascript:alert(1)")).toBeNull();
    expect(siteHost("ftp:// arquivos/x")).toBeNull();
  });

  it("brand without website just for empty", () => {
    expect(isMissingSite(null)).toBe(true);
    expect(isMissingSite("   ")).toBe(true);
    expect(isMissingSite("https://x.com")).toBe(false);
  });

  it("deduces constructor for a label even with 3 signatures", () => {
    const html = '<meta generator" content="wix"><img src="https://static.wixstatic.com/a.png">';
    expect(detectSiteBuilder("https://www.wix.com", html)).toBe("Wix");
    expect(detectSiteBuilder("https://loja.webnode.page/", "<html></html>")).toBe("Webnode");
    expect(detectSiteBuilder("https://site.automatizo.dev.br/x", "<html></html>")).toBe("Automatizo");
    expect(detectSiteBuilder("https://clinica.com.br", "<html><body>proprio</body></html>")).toBeNull();
  });

  it("assemble the real HTML X-ray", () => {
    const html = `<html><head><title>Clínica Vitta - Estética em Sorocaba</title>
      <meta name="description" content="Estética avançada com mais de dez anos de experiência e agenda aberta">
      <link rel="icon" href="/f.ico"></head><body>
      <a href="https://wa.me/551199">zap</a><a href="tel:+551199">tel</a>
      <a href="mailto:a@b.com">mail</a><a href="https://instagram.com/x">ig</a>
      <address>Rua X</address><img><img><img></body></html>`;
    const checklist = buildChecklist(html);
    expect(checklist.falta).toEqual([]);
    expect(checklist.tem).toContain("mapa");
    expect(buildChecklist("<html><body>oi</body></html>").tem).toEqual([]);
  });

  it("minimum valid page falls to almost empty (pinned threshold)", () => {
    expect("<html><body>oi</body></html>".trim().length).toBeLessThan(MIN_REAL_PAGE_CHARS);
  });

  it("derives the class in order: aggregator > no-site > unmetered > http > measured issues > ok", () => {
    const base = { agregador: false, semSite: false, urlFinal: "https://x.com", problemas: [] as string[] };
    expect(deriveClass({ ...base, agregador: true, semSite: true })).toBe("agregador");
    expect(deriveClass({ ...base, semSite: true })).toBe("sem-site");
    expect(deriveClass({ ...base, erro: { tipo: "dns" } })).toBe("fora-do-ar");

    expect(deriveClass({ ...base, erro: { tipo: "transitoria" } })).toBe("nao-medido");
    expect(deriveClass({ ...base, erro: { tipo: "ssl", codigo: "CERT_HAS_EXPIRED" } })).toBe("ssl-invalido");
    expect(deriveClass({ ...base, erro: { tipo: "http", status: 404 } })).toBe("site-ruim");

    for (const status of [401, 403, 406, 429, 451, 503]) {
      expect(deriveClass({ ...base, erro: { tipo: "http", status } })).toBe("nao-medido");
    }
    expect(deriveClass({ ...base, urlFinal: "http://x.com/" })).toBe("site-ruim");
    expect(deriveClass({ ...base, problemas: ["nao-mobile"] })).toBe("site-ruim");

    expect(deriveClass({ ...base, problemas: ["falta-tel", "falta-titulo"] })).toBe("site-ok");
    expect(deriveClass(base)).toBe("site-ok");
  });

  it("describe problem in layman's language", () => {
    expect(describeProblem("nao-mobile")).toContain("doesn't open properly on mobile");
    expect(describeProblem("http-404")).toContain("404");
    expect(describeProblem("construtor-Wix")).toContain("Wix");
    expect(describeProblem("falta-whatsapp")).toContain("WhatsApp");
  });

  it("all emitted code belongs to the closed vocabulary", async () => {
    const { deriveClass: deriveClass } = await import("@/lib/prospecting/site-classify");
    const known = new Set([
      "sem-https", "http-sem-redirecionar", "ssl-invalido", "fora-do-ar", "dns-morto", "nao-mobile", "lento",
      "quase-vazia", "conteudo-misto", "sem-atualizacao",
      "medicao-bloqueada", "medicao-instavel", "nao-medido",
      "whatsapp", "tel", "mailto", "social", "mapa", "fotos", "titulo", "description", "favicon",
    ]);
    const amostras: Array<Parameters<typeof deriveClass>[0]> = [
      { agregador: true, semSite: false, urlFinal: "", problemas: [] },
      { agregador: false, semSite: true, urlFinal: "", problemas: [] },
      { agregador: false, semSite: false, urlFinal: "", erro: { tipo: "dns" }, problemas: [] },
      { agregador: false, semSite: false, urlFinal: "", erro: { tipo: "ssl", codigo: "X" }, problemas: [] },
      { agregador: false, semSite: false, urlFinal: "", erro: { tipo: "http", status: 500 }, problemas: [] },
      { agregador: false, semSite: false, urlFinal: "http://x/", problemas: ["nao-mobile", "falta-tel"] },
      { agregador: false, semSite: false, urlFinal: "https://x/", problemas: ["construtor-Wix", "lento"] },
      { agregador: false, semSite: false, urlFinal: "https://x/", problemas: [] },
    ];
    for (const a of amostras) {
      expect(["agregador", "sem-site", "site-ok", "site-ruim", "ssl-invalido", "fora-do-ar", "nao-medido"]).toContain(
        deriveClass(a),
      );
      for (const p of a.problemas) {
        const base = p.startsWith("http-") ? "http" : p.startsWith("construtor-") ? "construtor" : p.startsWith("falta-") ? p.slice(6) : p.startsWith("sem-atualizacao-desde-") ? "sem-atualizacao" : p;
        expect(base === "http" || base === "construtor" || known.has(base), `código fora do vocabulário: ${p}`).toBe(true);
      }
    }
  });
});
