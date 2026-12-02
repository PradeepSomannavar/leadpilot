import { describe, expect, it } from "vitest";

import {
  citavelNoArgumento,
  CLASSES_DE_SITE,
  derivarClasse,
  montarChecklist,
  type SiteEnrichment,
} from "@/lib/prospecting/site-classify";
import { auditarSite, LIMITE_TENTATIVAS } from "@/lib/prospecting/site-fetch";
import { normalizarVeredito, siteEfetivo } from "@/lib/prospecting/site-efetivo";
import {
  montarDadosDeAbordagem,
  montarEstrategia,
  pontuarCandidato,
} from "@/lib/prospecting/estrategia-site";
import { previaPorGerar } from "@/lib/prospecting/previa";
import { prospectEnrichmentSchema } from "@/lib/prospecting/schema";

const NOW = "2026-10-30T12:00:00.000Z";
const CHECKER_RELEASED = async () => {};


const PAGE_WITH_WHATSAPP = `<html><head><meta name="viewport" content="width=device-width">
<title>VittaSP</title>
<meta name="description" content="Clínica de estética em São Paulo, atendimento com hora marcada todos os dias">
<link rel="icon" href="/f.ico"></head><body>
<h1>Bem-vindo</h1><a href="https://wa.me/5511999990000">Fale no WhatsApp</a>
<a href="mailto:contato@vitta.test">e-mail</a><a href="https://instagram.com/vitta">ig</a>
<address>Rua das Flores, 123</address><img src="a.jpg"><img src="b.jpg"><img src="c.jpg">
<p>Atendemos de segunda a sábado, com hora marcada, convênios e pacotes para novos pacientes da região.</p>
<p>Nossa equipe reúne dermatologistas, fisioterapeutas e esteticistas com mais de quinze anos de experiência
em tratamentos faciais e corporais. A avaliação inicial é gratuita e o plano de tratamento é desenhado
caso a caso, com acompanhamento mensal e retorno incluído. Estacionamento no local e fácil acesso por
transporte público, no coração da cidade, com atendimento também aos sábados pela manhã.</p>
</body></html>`;

function respondeWith(status: number, headers: Record<string, string> = {}): typeof fetch {
  return (async () =>
    new Response("<html><head><title>Just a moment...</title></head></html>", {
      status,
      headers,
    })) as unknown as typeof fetch;
}

function pageWith(html: string): typeof fetch {
  return (async () => new Response(html, { status: 200 })) as unknown as typeof fetch;
}


const RECORDED_CASE: SiteEnrichment = {
  ver: 1,
  classe: "site-ruim",
  problemas: ["falta-tel", "falta-titulo"],
  checklist: {
    tem: ["whatsapp", "mailto", "social", "mapa", "fotos", "description", "favicon"],
    falta: ["tel", "titulo"],
  },
  final_url: "https://vitta.test/",
  http_status: 200,
  tempo_ms: 900,
  conteudo_resumo: "Title: VittaSP",
  pagespeed: null,
  verificado_em: NOW,
  provisorio: false,
  tentativas: 1,
};


const RECORDED_CASE_C: SiteEnrichment = {
  ver: 1,
  classe: "fora-do-ar",
  problemas: ["fora-do-ar"],
  checklist: { tem: [], falta: [] },
  final_url: null,
  http_status: null,
  tempo_ms: 0,
  conteudo_resumo: null,
  pagespeed: null,
  verificado_em: NOW,
  provisorio: false,
  tentativas: 3,
};

const DATA = {
  name: "Clínica Vitta",
  category: "Clínica de estética",
  address: "Rua das Flores, 123",
  website: "https://vitta.test/",
  rating: 4.9,
  socials: [] as string[],
};

describe("#3723 · measurement failure does not become a verdict (403, timeout)", () => {
  it("403 without anti-robot challenge is MEASUREMENT BARRED, not 'site responds with error'", async () => {
    const v = await auditarSite("https://vitta.test/", NOW, respondeWith(403), CHECKER_RELEASED, 0);

    expect(v.classe).toBe("nao-medido");
    expect(v.problemas).toEqual(["medicao-bloqueada"]);
    expect(v.problemas).not.toContain("http-403");
    expect(citavelNoArgumento(v)).toBe(false);
  });

  it("401/403/406/429/451/503 never saw a bad site, even with unsuccessful attempts", async () => {
    for (const status of [401, 403, 406, 429, 451, 503]) {
      const v = await auditarSite(
        "https://vitta.test/",
        NOW,
        respondeWith(status),
        CHECKER_RELEASED,
        LIMITE_TENTATIVAS - 1,
      );
      expect(v.classe, `status ${status}`).toBe("nao-medido");
      expect(citavelNoArgumento(v), `status ${status}`).toBe(false);
    }
  });

  it("Persistent timeout freezes unmeasured, never citable out-of-air", async () => {
    const fetchThatNeverResponde: typeof fetch = (async () => {
      throw new Error("fetch failed");
    }) as typeof fetch;

    const first = await auditarSite("https://lento.test/", NOW, fetchThatNeverResponde, CHECKER_RELEASED);
    expect(first.classe).toBe("nao-medido");
    expect(first.provisorio).toBe(true);

    const frozen = await auditarSite(
      "https://lento.test/",
      NOW,
      fetchThatNeverResponde,
      CHECKER_RELEASED,
      LIMITE_TENTATIVAS - 1,
    );
    expect(frozen.classe).toBe("nao-medido");
    expect(frozen.provisorio).toBe(false);
    expect(citavelNoArgumento(frozen)).toBe(false);
  }, 20_000);

  it("only the non-existent domain (NXDOMAIN) continues to be proof of 'does not open'", async () => {
    const checkerNxdomain = async () => {
      throw new Error("unsafe_url:dns_nxdomain");
    };
    const v = await auditarSite(
      "https://dominio-morto.test/",
      NOW,
      pageWith(PAGE_WITH_WHATSAPP),
      checkerNxdomain,
    );
    expect(v.classe).toBe("fora-do-ar");
    expect(v.problemas).toEqual(["dns-morto"]);
    expect(citavelNoArgumento(v)).toBe(true);
  });
});

describe("#3723 · checklist never mentions what the website itself shows", () => {
  it("WhatsApp link is contact number: no phone number missing", () => {
    const checklist = montarChecklist(PAGE_WITH_WHATSAPP);
    expect(checklist.tem).toContain("whatsapp");
    expect(checklist.tem).toContain("tel");
    expect(checklist.falta).not.toContain("tel");
  });

  it("short title is title: only empty or generic becomes missing", () => {
    expect(montarChecklist("<html><head><title>Vitta</title></head></html>").falta).not.toContain("titulo");
    expect(montarChecklist("<html><head><title>home</title></head></html>").falta).toContain("titulo");
    expect(montarChecklist("<html><head></head></html>").falta).toContain("titulo");
  });

  it("website with 200 and only checklist items marked as missing continues website-ok", async () => {
    const v = await auditarSite("https://vitta.test/", NOW, pageWith(PAGE_WITH_WHATSAPP), CHECKER_RELEASED);
    expect(v.classe).toBe("site-ok");
    expect(v.problemas.some((p) => p.startsWith("falta-"))).toBe(false);
  });

  it("page assembled by JavaScript comes out with an inconclusive checklist, not with invented faults", async () => {

    const wix = `<html><head><title>Clínica Vitta</title></head><body>
      <script src="https://static.parastorage.com/a.js"></script><div id="root"></div></body></html>`;
    const v = await auditarSite("https://vitta.wixsite.com/site/", NOW, pageWith(wix), CHECKER_RELEASED);

    expect(v.checklist.inconclusivo).toBe(true);
    expect(v.checklist.falta).toEqual([]);
    expect(v.problemas).not.toContain("falta-whatsapp");
    expect(v.problemas).not.toContain("falta-fotos");
  });
});

describe("#3723 · the strategy does not mention what was not measured", () => {
  it("the hook 'Concrete faults on the site' no longer exists", () => {
    const e = montarEstrategia({
      classe: "site-ok",
      problemas: [],
      checklist: { tem: ["whatsapp"], falta: ["tel", "titulo", "fotos"] },
      nota: 4.9,
      numAvaliacoes: 120,
      temInstagram: false,
      ofertas: ["site"],
      nicho: "clínica",
      provisorio: false,
      status: "new",
      followUpsEnviados: 0,
    });
    expect(e.ganchos.join(" ")).not.toContain("Faltas concretas");
    expect(e.ganchos.join(" ")).not.toContain("cite uma");
  });

  it("not measured does not generate repair angle or Audit field for the agent", () => {
    const site = { ...RECORDED_CASE_C, classe: "nao-medido" as const, problemas: ["medicao-instavel"] };
    const e = montarEstrategia({
      classe: site.classe,
      problemas: site.problemas,
      checklist: site.checklist,
      nota: 4.9,
      numAvaliacoes: 120,
      temInstagram: false,
      ofertas: ["site"],
      nicho: "clínica",
      provisorio: false,
      status: "new",
      followUpsEnviados: 0,
    });
    expect(e.cenario).toBe("Website not measured");
    expect(e.ganchos).toEqual([]);
    expect(montarDadosDeAbordagem(DATA, site)["Audit"]).toBeUndefined();
  });

  it("the score treats unmeasured as neutral, not as 'site down'", () => {
    const notMeasured = pontuarCandidato(4.9, 120, "nao-medido", "site");
    const outDoAr = pontuarCandidato(4.9, 120, "fora-do-ar", "site");
    expect(notMeasured.valor).toBeLessThan(outDoAr.valor);
    expect(notMeasured.motivo).not.toContain("website with problems");

    expect(pontuarCandidato(null, null, "nao-medido").motivo).toBe("website not measured");
  });
});

describe("#3723 · ALREADY RECORDED verdicts stop lying when read (without migration)", () => {
  it("case A: `falta-tel`/`falta-titulo` on a website with WhatsApp becomes a website-ok and disappears from the argument", () => {
    const read = normalizarVeredito(RECORDED_CASE);

    expect(read.classe).toBe("site-ok");
    expect(read.problemas).toEqual([]);
    expect(read.checklist.falta).toEqual([]);
    expect(read.checklist.tem).toContain("tel");
    expect(montarDadosDeAbordagem(DATA, read)["Audit"]).toBe(
      "Site em ordem (verificado em 30/10/2026)",
    );
  });

  it("case C: `fora-do-ar` frozen by timeout becomes unmeasured and stops being quoted", () => {
    const read = normalizarVeredito(RECORDED_CASE_C);

    expect(read.classe).toBe("nao-medido");
    expect(read.problemas).toEqual(["medicao-instavel"]);
    expect(citavelNoArgumento(read)).toBe(false);
    expect(montarDadosDeAbordagem(DATA, read)["Audit"]).toBeUndefined();
  });

  it("definitive unmeasured wins preview like the other verdicts (the text just doesn't mention the website)", () => {
    expect(
      previaPorGerar(
        { data: { ...DATA, site: RECORDED_CASE_C }, status: "new", selected: true },
        NOW,
      ),
    ).toBe(true);
  });

  it("case B: verdict recorded with http-403 becomes unmeasured", () => {
    const read = normalizarVeredito({
      ...RECORDED_CASE,
      classe: "site-ruim",
      problemas: ["http-403"],
      checklist: { tem: [], falta: [] },
      http_status: 403,
    });
    expect(read.classe).toBe("nao-medido");
    expect(read.problemas).toEqual(["medicao-bloqueada"]);
  });

  it("honest verdict passes byte by byte (normalization is idempotent)", () => {
    const honest: SiteEnrichment = {
      ...RECORDED_CASE,
      classe: "site-ruim",
      problemas: ["sem-https", "nao-mobile"],
      checklist: { tem: ["whatsapp", "tel", "titulo"], falta: ["fotos"] },
    };
    expect(normalizarVeredito(honest)).toBe(honest);
    expect(siteEfetivo({ website: honest.final_url, site: honest }, NOW)).toBe(honest);
  });
});

describe("#3723 · vocabulary and schema come with the new class", () => {
  it("`nao-medido` is a first-line class and passes through the public schema", () => {
    expect(CLASSES_DE_SITE).toContain("nao-medido");
    const parsed = prospectEnrichmentSchema.safeParse({
      name: "X",
      category: null,
      address: null,
      website: "https://x.com",
      maps_url: null,
      rating: 5,
      reviews: 10,
      emails: [],
      socials: [],
      site: {
        ver: 1,
        classe: "nao-medido",
        problemas: ["medicao-bloqueada"],
        checklist: { tem: [], falta: [], inconclusivo: true },
        final_url: null,
        http_status: 403,
        tempo_ms: 0,
        conteudo_resumo: null,
        pagespeed: null,
        verificado_em: NOW,
        provisorio: false,
        tentativas: 3,
      },
    });
    expect(parsed.success).toBe(true);
  });

  it("deriveClass does not promote doubt in the verdict", () => {
    const base = { agregador: false, semSite: false, urlFinal: "https://x.com", problemas: [] as string[] };
    expect(derivarClasse({ ...base, erro: { tipo: "transitoria" } })).toBe("nao-medido");
    expect(derivarClasse({ ...base, problemas: ["falta-tel"] })).toBe("site-ok");
  });
});
