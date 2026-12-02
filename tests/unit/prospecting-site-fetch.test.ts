import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditarSite, auditarSites, deveReverificar, enderecoInterno, LIMITE_TENTATIVAS, recusarSSRF, type VerificadorDeHost } from "@/lib/prospecting/site-fetch";
import { vereditoPuro } from "@/lib/prospecting/site-classify";
import { prospectEnrichmentSchema } from "@/lib/prospecting/schema";

const NOW = "2026-10-10T12:00:00.000Z";


const CHECKER_RELEASED: VerificadorDeHost = async () => {};

const PAGE_BOA = `<html><head><meta name="viewport" content="width=device-width">
<title>Clínica Vitta - Estética em Sorocaba</title>
<meta name="description" content="Estética avançada com mais de dez anos de experiência e agenda aberta todos os dias">
<link rel="icon" href="/f.ico"></head><body><h1>Bem-vindo à Vitta</h1>
<a href="https://wa.me/551199">zap</a><a href="tel:+551199">tel</a><a href="mailto:a@b.com">m</a>
<a href="https://instagram.com/x">ig</a><a href="https://google.com/maps?q=x">mapa</a>
<img src="a.jpg"><img src="b.jpg"><img src="c.jpg"><p>Texto visível da clínica com serviços e contato.</p><p>Atendemos de segunda a sábado com hora marcada, convênios e pacotes promocionais para novos pacientes da região.</p><ul><li>Limpeza de pele</li><li>Harmonização facial</li><li>Massagem modeladora</li><li>Avaliação gratuita</li></ul></body></html>`;

function fakeFetch(responses: Record<string, { status: number; body: string; location?: string }>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const host = new URL(url).hostname;
    const r = responses[host] ?? responses["*"];
    if (!r) throw new Error(`sem resposta fake para ${host}`);
    const headers = new Headers();
    if (r.location) headers.set("location", r.location);
    return new Response(r.body, { status: r.status, headers });
  }) as typeof fetch;
}

describe("site-fetch", () => {
  it("good website comes out ok with checklist and summary", async () => {
    const v = await auditarSite(
      "https://clinica.test/", NOW,
      fakeFetch({ "*": { status: 200, body: PAGE_BOA } }), CHECKER_RELEASED,
    );
    expect(v.classe).toBe("site-ok");
    expect(v.problemas).toEqual([]);
    expect(v.checklist.tem).toContain("whatsapp");
    expect(v.http_status).toBe(200);
    expect(v.conteudo_resumo).toContain("Vitta");
    expect(v.pagespeed).toBeNull();
    expect(v.verificado_em).toBe(NOW);
  });

  it("final http becomes no-https and a bad site when the https version DOES NOT open", async () => {
    const base = fakeFetch({
      "a.test": { status: 301, body: "", location: "http://b.test/" },
      "b.test": { status: 200, body: PAGE_BOA },
    });
    const withoutHttps = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input instanceof Request ? input.url : input).startsWith("https://"))
        throw new Error("connect ECONNREFUSED");
      return base(input, init);
    }) as typeof fetch;
    const v = await auditarSite("http://a.test/", NOW, withoutHttps, CHECKER_RELEASED);
    expect(v.classe).toBe("site-ruim");
    expect(v.problemas).toContain("sem-https");
    expect(v.problemas).not.toContain("http-sem-redirecionar");
  });

  it("final http with https version that OPENS becomes http-without-redirect, not without-https", async () => {
    const v = await auditarSite(
      "http://a.test/", NOW,
      fakeFetch({ "*": { status: 200, body: PAGE_BOA } }),
      CHECKER_RELEASED,
    );
    expect(v.classe).toBe("site-ruim");
    expect(v.problemas).toContain("http-sem-redirecionar");
    expect(v.problemas).not.toContain("sem-https");
  });

  describe("error response that is not proof of defect (triage request #2711)", () => {
    const respondeWith = (status: number, headers: Record<string, string> = {}) =>
      (async () => new Response("<html><title>Just a moment...</title></html>", { status, headers })) as unknown as typeof fetch;

    for (const status of [429, 503]) {
      it(`${status} becomes PROVISIONAL (not citable), not 'the site responds with error'`, async () => {
        const v = await auditarSite("https://exemplo.com.br", NOW, respondeWith(status), CHECKER_RELEASED, 0);
        expect(v.provisorio).toBe(true);
        expect(v.tentativas).toBe(1);
        expect(v.problemas).not.toContain(`http-${status}`);
      });
    }

    it("403 with anti-robot challenge (cf-mitigated) becomes PROVISIONAL: it is the IP of the blocked datacenter, not the website", async () => {
      const v = await auditarSite(
        "https://exemplo.com.br", NOW,
        respondeWith(403, { server: "cloudflare", "cf-mitigated": "challenge" }), CHECKER_RELEASED, 0,
      );
      expect(v.provisorio).toBe(true);
    });

    it("403 NO challenge is also BARRED MEASUREMENT (not measured), never bad site", async () => {
      const v = await auditarSite("https://exemplo.com.br", NOW, respondeWith(403), CHECKER_RELEASED, 0);
      expect(v.classe).toBe("nao-medido");
      expect(v.provisorio).toBe(true);
      expect(v.problemas).toEqual(["medicao-bloqueada"]);
      expect(v.problemas).not.toContain("http-403");
    });

    it("Persistent 403 freezes unmeasured, not quotable bad site", async () => {
      const v = await auditarSite(
        "https://exemplo.com.br", NOW, respondeWith(403), CHECKER_RELEASED, LIMITE_TENTATIVAS - 1,
      );
      expect(v.classe).toBe("nao-medido");
      expect(v.provisorio).toBe(false);
      expect(v.tentativas).toBe(LIMITE_TENTATIVAS);
    });
  });

  it("the item that exceeds the LOT DEADLINE is provisional and does NOT consume an attempt", async () => {
    const pendurado = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const [r] = await auditarSites(["https://pendurado.test/"], NOW, 1, pendurado, CHECKER_RELEASED, 2, 100);
    expect(r!.provisorio).toBe(true);
    expect(r!.tentativas).toBe(2);
    expect(r!.http_status).toBeNull();
  });

  it("404 turns into a bad site with http-404", async () => {
    const v = await auditarSite(
      "https://sumiu.test/", NOW,
      fakeFetch({ "*": { status: 404, body: "<html></html>" } }), CHECKER_RELEASED,
    );
    expect(v.classe).toBe("site-ruim");
    expect(v.problemas).toContain("http-404");
  });

  it("redirect in loop becomes bad site without crashing", async () => {
    const v = await auditarSite(
      "https://loop.test/", NOW,
      fakeFetch({ "*": { status: 301, body: "", location: "https://loop.test/" } }),
      CHECKER_RELEASED,
    );
    expect(v.classe).toBe("site-ruim");
  });

  it("second hop to internal network is refused (each hop revalidated)", async () => {
    const calls: string[] = [];
    const fetchAccount: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      calls.push(url);
      const headers = new Headers();
      headers.set("location", "https://interno.test/");
      return new Response("", { status: 301, headers });
    }) as typeof fetch;
    const checker: VerificadorDeHost = async (host) => {
      if (host === "interno.test") throw new Error("unsafe_url:private_ip");
    };
    const v = await auditarSite("https://publico.test/", NOW, fetchAccount, checker);


    expect(calls).toHaveLength(1);
    expect(v.classe).toBe("fora-do-ar");
    expect(v.provisorio).toBe(false);
    expect(v.final_url).toBeNull();
  });

  it("giant body is aborted on the ceiling", async () => {
    const v = await auditarSite(
      "https://grande.test/", NOW,
      fakeFetch({ "*": { status: 200, body: `<html><head><meta name="viewport" content="x"></head><body>${"x".repeat(300_000)}</body></html>` } }),
      CHECKER_RELEASED,
    );
    expect(v.conteudo_resumo === null || v.conteudo_resumo.length <= 1200).toBe(true);
  });

  it("giant body cancels the reader without reading everything (proof of 200KB ceiling)", async () => {
    const PEDA = "y".repeat(64 * 1024);
    const TOTAL_PEDA = 8;
    let cancelado = false;
    let bytesRead = 0;
    const fetchStream: typeof fetch = (async () => {
      let n = 0;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          for (; n < TOTAL_PEDA; n++) controller.enqueue(new TextEncoder().encode(PEDA));
          controller.close();
        },
        cancel() { cancelado = true; },
      });
      return new Response(stream, { status: 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch;

    const fetchAccount: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const response = await fetchStream(input, init);
      const reader = response.body!.getReader();
      const enc = new TextEncoder();
      void enc;
      const measured = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const { done, value } = await reader.read();
          if (done) { controller.close(); return; }
          bytesRead += value.byteLength;
          controller.enqueue(value);
        },
        cancel(reason) { cancelado = true; return reader.cancel(reason); },
      });
      return new Response(measured, { status: 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    const v = await auditarSite("https://grande.test/", NOW, fetchAccount, CHECKER_RELEASED);

    expect(cancelado).toBe(true);
    expect(bytesRead).toBeLessThan(TOTAL_PEDA * 64 * 1024);
    expect(bytesRead).toBeLessThanOrEqual(300 * 1024);
    expect(v.conteudo_resumo === null || v.conteudo_resumo.length <= 1200).toBe(true);
  });

  it("constructor appears as a single problem", async () => {
    const v = await auditarSite(
      "https://loja.webnode.page/", NOW,
      fakeFetch({ "*": { status: 200, body: '<html><head><meta name="viewport" content="x"></head><body>loja</body></html>' } }),
      CHECKER_RELEASED,
    );
    expect(v.problemas).toContain("construtor-Webnode");
  });

  it("DNS failure becomes provisional, not citable (check again later)", async () => {
    const checkerDnsMorto: VerificadorDeHost = async () => { throw new Error("unsafe_url:dns_failed"); };
    const v = await auditarSite(
      "https://dns-morto.test/", NOW,
      fakeFetch({ "*": { status: 200, body: PAGE_BOA } }), checkerDnsMorto,
    );
    expect(v.classe).toBe("nao-medido");
    expect(v.provisorio).toBe(true);
    expect(v.tentativas).toBe(1);
  });

  it("persistent timeout becomes provisional with 1 real retry", async () => {
    let calls = 0;
    const fetchSlow: typeof fetch = (async () => {
      calls++;
      throw new Error("fetch failed");
    }) as typeof fetch;
    const v = await auditarSite("https://lento.test/", NOW, fetchSlow, CHECKER_RELEASED);
    expect(calls).toBe(2);
    expect(v.provisorio).toBe(true);
    expect(v.tentativas).toBe(1);
  }, 15000);

  it("provisional freezes definitively when reaching the attempt ceiling", async () => {
    const fetchBad: typeof fetch = (async () => {
      throw new Error("fetch failed");
    }) as typeof fetch;
    const v = await auditarSite(
      "https://sempre-lento.test/", NOW, fetchBad, CHECKER_RELEASED, LIMITE_TENTATIVAS - 1,
    );


    expect(v.provisorio).toBe(false);
    expect(v.tentativas).toBe(LIMITE_TENTATIVAS);
    expect(v.classe).toBe("nao-medido");
    expect(v.problemas).toEqual(["medicao-instavel"]);
  }, 15000);

  it("mustRecheck only recalls the temporary below the ceiling", () => {
    expect(deveReverificar({ provisorio: true, tentativas: 0 })).toBe(true);
    expect(deveReverificar({ provisorio: true, tentativas: LIMITE_TENTATIVAS - 1 })).toBe(true);
    expect(deveReverificar({ provisorio: true, tentativas: LIMITE_TENTATIVAS })).toBe(false);
    expect(deveReverificar({ provisorio: false, tentativas: 0 })).toBe(false);
  });

  it("DNS that resolves to internal network is refused (house guard)", async () => {
    const checkerInternal: VerificadorDeHost = async () => { throw new Error("unsafe_url:private_ip"); };
    const v = await auditarSite(
      "https://interno.test/", NOW,
      fakeFetch({ "*": { status: 200, body: PAGE_BOA } }), checkerInternal,
    );
    expect(v.classe).toBe("fora-do-ar");
    expect(v.provisorio).toBe(false);
    expect(v.final_url).toBeNull();
  });

  it("batch never rejects and preserves order", async () => {
    const bad: typeof fetch = (() => {
      throw new Error("queda");
    }) as unknown as typeof fetch;
    const mixed: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("ruim")) return bad(url);
      return new Response(PAGE_BOA, { status: 200 });
    }) as typeof fetch;
    const urls = ["https://a.test/", "https://ruim.test/", "https://b.test/"];
    const exits = await auditarSites(urls, NOW, 2, mixed, CHECKER_RELEASED);
    expect(exits.map((s) => s.classe)).toEqual(["site-ok", "nao-medido", "site-ok"]);
  });

  describe("SSRF against real local server", () => {
    let server: Server;
    let port = 0;
    beforeAll(async () => {
      server = createServer((req, response) => {
        response.writeHead(200, { "content-type": "text/html" });
        response.end(PAGE_BOA);
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      port = (server.address() as AddressInfo).port;
    });
    afterAll(async () => {
      await new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      );
    });

    it("refuses 127.0.0.1 even with 200 behind", async () => {
      const v = await auditarSite(`http://127.0.0.1:${port}/`, NOW);
      expect(v.classe).toBe("fora-do-ar");
      expect(v.final_url).toBeNull();
    }, 15000);
  });
});

describe("recusarSSRF", () => {
  it("literal bar without net", () => {
    expect(recusarSSRF("http://127.0.0.1/")).toBe("rede-interna");
    expect(recusarSSRF("http://10.0.0.5/")).toBe("rede-interna");
    expect(recusarSSRF("http://192.168.1.1/")).toBe("rede-interna");
    expect(recusarSSRF("http://169.254.169.254/")).toBe("rede-interna");
    expect(recusarSSRF("http://localhost/")).toBe("rede-interna");
    expect(recusarSSRF("http://[::1]/")).toBe("rede-interna");
    expect(recusarSSRF("file:///etc/passwd")).toBe("protocolo-bloqueado");
    expect(recusarSSRF("https://user:pass@x.com/")).toBe("credencial-na-url");
    expect(recusarSSRF("https://clinica.com.br")).toBeNull();
    expect(recusarSSRF("not a url")).toBe("url-invalida");
  });
});

describe("enderecoInterno", () => {
  it("refuses internal and releases public", () => {
    expect(enderecoInterno("10.0.0.1")).toBe(true);
    expect(enderecoInterno("172.16.5.4")).toBe(true);
    expect(enderecoInterno("192.168.0.1")).toBe(true);
    expect(enderecoInterno("127.0.0.1")).toBe(true);
    expect(enderecoInterno("169.254.169.254")).toBe(true);
    expect(enderecoInterno("::1")).toBe(true);
    expect(enderecoInterno("fc00::1")).toBe(true);
    expect(enderecoInterno("fe80::1")).toBe(true);
    expect(enderecoInterno("::ffff:10.1.2.3")).toBe(true);
    expect(enderecoInterno("8.8.8.8")).toBe(false);
    expect(enderecoInterno("::ffff:8.8.8.8")).toBe(false);
    expect(enderecoInterno("invalido")).toBe(false);
  });
});

describe("vereditoPuro", () => {
  it("solves aggregator and websiteless without network", () => {
    expect(vereditoPuro("https://instagram.com/x", NOW)?.classe).toBe("agregador");
    expect(vereditoPuro(null, NOW)?.classe).toBe("sem-site");
    expect(vereditoPuro("   ", NOW)?.classe).toBe("sem-site");
    expect(vereditoPuro("https://clinica.com.br", NOW)).toBeNull();
  });
});

describe("prospectEnrichmentSchema with website", () => {
  it("accepts and preserves optional sub-schema", () => {
    const parsed = prospectEnrichmentSchema.safeParse({
      name: "X", category: null, address: null, website: "https://x.com", maps_url: null,
      rating: 5, reviews: 10, emails: [], socials: [],
      site: {
        ver: 1, classe: "site-ok", problemas: [], checklist: { tem: ["tel"], falta: [] },
        final_url: "https://x.com/", http_status: 200, tempo_ms: 300,
        conteudo_resumo: null, pagespeed: null, verificado_em: NOW,
      },
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.site?.classe).toBe("site-ok");
  });

  it("reject class out of vocabulary", () => {
    const parsed = prospectEnrichmentSchema.safeParse({
      name: "X", category: null, address: null, website: null, maps_url: null,
      rating: null, reviews: null, emails: [], socials: [],
      site: { ver: 1, classe: "site-lindo", problemas: [] },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("dns: non-existent is definitive at the time, network doubt wait", () => {
  type LookupFake = (
    hostname: string,
    options: { all: true },
  ) => Promise<Array<{ address: string }>>;



  async function checkerNew(lookupFn: LookupFake) {
    const mod = (await import("@/lib/prospecting/site-fetch")) as unknown as {
      criarVerificadorPadrao?: (fn: LookupFake) => VerificadorDeHost;
    };
    expect(mod.criarVerificadorPadrao, "criarVerificadorPadrao ainda não existe").toBeDefined();
    return mod.criarVerificadorPadrao!(lookupFn);
  }

  function lookupThatFailure(code?: string): LookupFake {
    return async () => {
      const error = new Error(code ? `getaddrinfo ${code}` : "queda sem código");
      if (code) (error as { code?: string }).code = code;
      throw error;
    };
  }

  function fetchExplosivo(counter: { chamadas: number }): typeof fetch {
    return (() => {
      counter.chamadas++;
      throw new Error("fetch não deveria ser chamado");
    }) as unknown as typeof fetch;
  }

  it("case A: ENOTFOUND becomes definitively offline immediately, without retry and without fetch", async () => {
    const verify = await checkerNew(lookupThatFailure("ENOTFOUND"));
    const counter = { chamadas: 0 };
    const v = await auditarSite(
      "https://dominio-que-nao-existe.test/", NOW, fetchExplosivo(counter), verify,
    );
    expect(v.classe).toBe("fora-do-ar");
    expect(v.provisorio).toBe(false);
    expect(v.tentativas).toBeGreaterThanOrEqual(1);
    expect(counter.chamadas).toBe(0);
  });

  it("case B: EAI_AGAIN remains provisional, as today", async () => {
    const verify = await checkerNew(lookupThatFailure("EAI_AGAIN"));
    const counter = { chamadas: 0 };
    const v = await auditarSite(
      "https://instavel.test/", NOW, fetchExplosivo(counter), verify,
    );
    expect(v.classe).toBe("nao-medido");
    expect(v.provisorio).toBe(true);
    expect(v.tentativas).toBe(1);
    expect(counter.chamadas).toBe(0);
  });

  it("case C: ETIMEOUT or error without code remains provisional", async () => {
    for (const code of ["ETIMEOUT", undefined] as const) {
      const verify = await checkerNew(lookupThatFailure(code));
      const counter = { chamadas: 0 };
      const v = await auditarSite(
        "https://instavel.test/", NOW, fetchExplosivo(counter), verify,
      );
      expect(v.provisorio).toBe(true);
      expect(v.tentativas).toBe(1);
      expect(counter.chamadas).toBe(0);
    }
  });

  it("case D: 3 ticks followed by doubt do not freeze", async () => {
    const verify = await checkerNew(lookupThatFailure("EAI_AGAIN"));
    const counter = { chamadas: 0 };
    for (const hour of ["12:00", "12:01", "12:02"]) {
      const v = await auditarSite(
        "https://instavel.test/",
        `2026-10-10T${hour}:00.000Z`,
        fetchExplosivo(counter),
        verify,
      );
      expect(v.classe).toBe("nao-medido");
      expect(v.provisorio).toBe(true);
    }
    expect(counter.chamadas).toBe(0);
  });

  it("case E: private literal remains definitive (lookup is not even consulted)", async () => {
    const verify = await checkerNew(async () => {
      throw new Error("lookup não deveria ser chamado para literal");
    });
    await expect(verify("127.0.0.1")).rejects.toThrow("unsafe_url:private_ip");
    const counter = { chamadas: 0 };
    const v = await auditarSite(
      "http://127.0.0.1:9/", NOW, fetchExplosivo(counter), verify,
    );
    expect(v.classe).toBe("fora-do-ar");
    expect(v.provisorio).toBe(false);
    expect(counter.chamadas).toBe(0);
  });

  it("pure gate: Instagram leaves aggregator without fetch", async () => {
    const counter = { chamadas: 0 };
    const v = await auditarSite(
      "https://instagram.com/saliesteticaavancada", NOW, fetchExplosivo(counter), CHECKER_RELEASED,
    );
    expect(v.classe).toBe("agregador");
    expect(v.provisorio).toBe(false);
    expect(counter.chamadas).toBe(0);
  });

  it("the entire batch finishes on time, even with a website hanging", async () => {
    let releasePendurado: (() => void) | null = null;
    const fetchPendurado: typeof fetch = (async (input: string | URL | Request) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.includes("pendurado")) {


        await new Promise<void>(() => {
          releasePendurado = () => undefined;
        });
      }
      return new Response(PAGE_BOA, { status: 200 });
    }) as unknown as typeof fetch;
    const t0 = Date.now();
    const exits = await auditarSites(
      ["https://a.test/", "https://pendurado.test/", "https://b.test/"],
      NOW,
      3,
      fetchPendurado,
      CHECKER_RELEASED,
      0,
      1000,
    );
    const decorrido = Date.now() - t0;

    expect(decorrido).toBeLessThan(30_000);
    expect(exits).toHaveLength(3);
    expect(exits[0]?.classe).toBe("site-ok");
    expect(exits[2]?.classe).toBe("site-ok");
    void releasePendurado;
  }, 45_000);

  it("pure gate: WhatsApp link leaves aggregator without fetch", async () => {
    const counter = { chamadas: 0 };
    const v = await auditarSite(
      "https://wa.me/5511999990000", NOW, fetchExplosivo(counter), CHECKER_RELEASED,
    );
    expect(v.classe).toBe("agregador");
    expect(v.provisorio).toBe(false);
    expect(counter.chamadas).toBe(0);
  });
});
