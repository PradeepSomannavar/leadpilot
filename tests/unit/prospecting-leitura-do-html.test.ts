import { describe, expect, it } from "vitest";

import {
  conteudoDoTitulo,
  conteudosDeH1H2,
  descricaoComConteudoAntes,
  descricaoComNomeAntes,
  semBlocosDeScript,
  semTags,
  temDescricaoLonga,
  temLinkComHrefHttp,
} from "@/lib/prospecting/leitura-do-html";
import { montarChecklist, type ItemDoRaioX, type RaioXDoSite } from "@/lib/prospecting/site-classify";
import { auditarSite, textoVisivel, type VerificadorDeHost } from "@/lib/prospecting/site-fetch";

const old = {
  semTags: (t: string) => t.replace(/<[^>]+>/g, " "),
  semBlocos: (h: string) => h.replace(/<(script|style|noscript)[^>]*>.*?<\/\1>/gis, " "),
  titulo: (h: string) => /<title[^>]*>(.*?)<\/title>/is.exec(h)?.[1] ?? null,
  h1h2: (h: string) => [...h.matchAll(/<h[12][^>]*>(.*?)<\/h[12]>/gis)].map((m) => m[1] ?? ""),
  nomeAntes: (h: string) =>
    /<meta[^>]+name=["']description["\'][^>]+content=["'](.*?)["']/is.exec(h)?.[1] ?? null,
  conteudoAntes: (h: string) =>
    /<meta[^>]+content=["'](.*?)["\'][^>]+name=["']description["']/is.exec(h)?.[1] ?? null,
  descricaoLonga: (h: string) =>
    /<meta[^>]+name=["']description["\'][^>]+content=["'](.{30,})["']/i.test(h),
  conteudoMisto: (h: string) => /(?:\ssrc=["']http:\/\/|<link[^>]+href=["']http:\/\/)/i.test(h),
};


function extractFirstOld(html: string, pattern: RegExp): string | null {
  const m = pattern.exec(html);
  return m?.[1] ? m[1].replace(/\s+/g, " ").trim() || null : null;
}

function buildSummaryOld(html: string): string | null {
  const parts: string[] = [];
  const titulo = extractFirstOld(html, /<title[^>]*>(.*?)<\/title>/is);
  if (titulo) parts.push(`Title: ${titulo}`);
  const description =
    extractFirstOld(html, /<meta[^>]+name=["']description["\'][^>]+content=["'](.*?)["']/is) ??
    extractFirstOld(html, /<meta[^>]+content=["'](.*?)["\'][^>]+name=["']description["']/is);
  if (description) parts.push(`Description: ${description}`);
  const headers = [...html.matchAll(/<h[12][^>]*>(.*?)<\/h[12]>/gis)]
    .map((m) => (m[1] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, 6);
  if (headers.length > 0) parts.push(`Headers: ${headers.join(" | ")}`);
  const bodyLocal = html
    .replace(/<(script|style|noscript)[^>]*>.*?<\/\1>/gis, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);
  if (bodyLocal) parts.push(`Trecho: ${bodyLocal}`);
  if (parts.length === 0) return null;
  return parts.join("\n").slice(0, 1200);
}

function textVisibleOld(html: string): string {
  return (html || "")
    .replace(/<(script|style|noscript)[^>]*>.*?<\/\1>/gis, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const TITLES_EMPTY = new Set(["home", "index", "start", "inicio", "untitled"]);
function buildChecklistOld(html: string): RaioXDoSite {
  const source = html || "";
  const minusculo = source.toLowerCase();
  const hasWhatsapp = minusculo.includes("wa.me/") || minusculo.includes("api.whatsapp.com");
  const present: Array<[ItemDoRaioX, boolean]> = [
    ["whatsapp", hasWhatsapp || minusculo.includes("whatsapp")],
    ["tel", minusculo.includes('href="tel:') || minusculo.includes("href='tel:") || hasWhatsapp],
    ["mailto", minusculo.includes("mailto:")],
    ["social", minusculo.includes("instagram.com") || minusculo.includes("facebook.com")],
    [
      "mapa",
      minusculo.includes("google.com/maps") ||
        minusculo.includes("maps.google") ||
        minusculo.includes("<address") ||
        /\b\d{5}-\d{3}\b/.test(source),
    ],
    ["fotos", (minusculo.match(/<img\b/g) ?? []).length >= 3],
    [
      "titulo",
      (() => {
        const m = /<title[^>]*>(.*?)<\/title>/is.exec(source);
        const text = (m?.[1] ?? "").replace(/\s+/g, " ").trim();
        return text.length > 0 && !TITLES_EMPTY.has(text.toLowerCase());
      })(),
    ],
    [
      "description",
      /<meta[^>]+name=["']description["\'][^>]+content=["'](.{30,})["']/i.test(source),
    ],
    ["favicon", /rel=["'](?:shortcut )?icon/i.test(minusculo)],
  ];
  return {
    tem: present.filter(([, ok]) => ok).map(([name]) => name),
    falta: present.filter(([, ok]) => !ok).map(([name]) => name),
  };
}

const NOW = "2026-10-10T12:00:00.000Z";
const RELEASED: VerificadorDeHost = async () => {};
const responde = (body: string) =>
  (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;

const PAGES: Record<string, string> = {
  "a dos testes de auditoria": `<html><head><meta name="viewport" content="width=device-width">
<title>Clínica Vitta - Estética em Sorocaba</title>
<meta name="description" content="Estética avançada com mais de dez anos de experiência e agenda aberta todos os dias">
<link rel="icon" href="/f.ico"></head><body><h1>Bem-vindo à Vitta</h1>
<a href="https://wa.me/551199">zap</a><a href="tel:+551199">tel</a><a href="mailto:a@b.com">m</a>
<a href="https://instagram.com/x">ig</a><a href="https://google.com/maps?q=x">mapa</a>
<img src="a.jpg"><img src="b.jpg"><img src="c.jpg"><p>Texto visível da clínica com serviços e contato.</p></body></html>`,
  "script inline grande": `<!doctype html><html><head><meta charset="utf-8"><title>Padaria Trigo Bom</title>
<script>window.dataLayer=[];${"function f(a){return a<b&&c>d?'<div>':\"</span>\"}".repeat(800)}</script>
<script type="application/ld+json">{"@type":"Bakery","name":"Trigo Bom"}</script></head>
<body><h1>Pães artesanais</h1><p>Fornada às 6h e às 16h. Rua das Flores, 120 - 18040-000.</p>
<SCRIPT src="https://cdn.exemplo.com/app.js"></SCRIPT></body></html>`,
  "style e noscript": `<html><head><title>Oficina Motor Forte</title><meta name="description" content="Oficina">
<style media="all">
body{font-family:serif}.a>.b{color:red}${".x{margin:0}".repeat(500)}</style>
<link rel="stylesheet" href="http://cdn.velho.com/s.css"></head><body>
<noscript><img src="https://px.exemplo.com/p.gif"></noscript><h2 class="t">Revisão completa</h2>
<p>Troca de óleo, freio e suspensão. Atendemos frotas.</p><Style>.y{}</STYLE><p>Fim.</p></body></html>`,
  "meta em ordem trocada": `<html><head>
<meta content="Advocacia trabalhista e previdenciária em Campinas desde 1998" name="description">
<meta property="og:title" content="Silva &amp; Souza"><title>Silva &amp; Souza Advogados</title>
</head><body><h1>Seus direitos, sem rodeio</h1><p>Consulta inicial gratuita.</p></body></html>`,
  "title com atributos e meta minificada": `<html lang="pt-br"><head><title data-rh="true" id="t">
  Pet Shop Amigo Fiel
</title><meta name='description' content='Banho e tosa'><meta name="theme-color" content="#123456"><link rel="shortcut icon" href="/i.png"></head><body><h1>Banho &amp; tosa</h1><p>Copyright © 2021 Amigo Fiel</p></body></html>`,
  "h1 com spans": `<html><head><title>Home</title><meta name="DESCRIPTION" content="Imóveis para alugar e comprar na zona sul, com visita no mesmo dia"></head>
<body><h1 class="hero"><span>Seu</span> <span class="destaque">novo lar</span></h1>
<h2>Apartamentos<br>e casas</h2><H2>Contato</H2><h1></h1><h2><img src="x.png"></h2>
<h1>Um</h1><h2>Dois</h2><h1>Três</h1><h2>Quatro</h2><h1>Cinco</h1>
<address>Av. Brasil, 1000</address><a href="https://facebook.com/imob">fb</a></body></html>`,
  "descrição com > no valor": `<html><head><meta content="Serviços > Consultoria > Treinamento para pequenas empresas" name="description">
<meta property="og:description" content="Consultoria para pequenas empresas"><title>Consultoria Alfa</title></head>
<body><p>Texto</p></body></html>`,
};

describe("HTML reading: same result as previous reading", () => {
  for (const [name, html] of Object.entries(PAGES)) {
    it(`normal page (${name}): summary, visible text and checklist the same`, async () => {
      const v = await auditarSite("https://site.test/", NOW, responde(html), RELEASED);
      expect(v.conteudo_resumo).toBe(buildSummaryOld(html));
      expect(textoVisivel(html)).toBe(textVisibleOld(html));
      expect(montarChecklist(html)).toEqual(buildChecklistOld(html));
      expect(v.problemas.includes("conteudo-misto")).toBe(old.conteudoMisto(html));
    });
  }

  it("normal pages exercise what changed", () => {
    const all = Object.values(PAGES);
    expect(all.filter((h) => old.nomeAntes(h)).length).toBeGreaterThan(1);
    expect(all.filter((h) => !old.nomeAntes(h) && old.conteudoAntes(h)).length).toBeGreaterThan(1);
    expect(all.some((h) => old.conteudoMisto(h))).toBe(true);
    expect(all.some((h) => old.descricaoLonga(h))).toBe(true);
    expect(all.some((h) => !old.descricaoLonga(h) && old.nomeAntes(h))).toBe(true);
  });



  const PIECES = [
    "<meta", "<META", " ", "x", ">", "<", '"', "'", "\n", "<>",
    ' name="description"', " name='description'", ' NAME="Description"', "name=\"description'",
    ' content="', " content='", "content=\"", "abcdefghijklmnopqrstuvwxyz0123456789",
    "<title", "</title>", "<TITLE>", "<script", "</script>", "<style>", "</STYLE>", "<noscript", "</noscript>",
    "<h1", "<h2>", "</h1>", "</H2>", "<link", ' href="http://', " href='HTTP://",
  ];
  function sorteio(semente: number) {
    let s = semente;
    return () => {
      s = (s * 1103515245 + 12345) % 2147483648;
      return s / 2147483648;
    };
  }
  it("drawn input: each reading returns the same as the previous expression", () => {
    const acaso = sorteio(3745);
    for (let round = 0; round < 4000; round++) {
      const n = 1 + Math.floor(acaso() * 24);
      let h = "";
      for (let i = 0; i < n; i++) h += PIECES[Math.floor(acaso() * PIECES.length)];
      const ctx = { rodada: round, h };
      expect({ ...ctx, r: semTags(h) }).toEqual({ ...ctx, r: old.semTags(h) });
      expect({ ...ctx, r: semBlocosDeScript(h) }).toEqual({ ...ctx, r: old.semBlocos(h) });
      expect({ ...ctx, r: conteudoDoTitulo(h) }).toEqual({ ...ctx, r: old.titulo(h) });
      expect({ ...ctx, r: conteudosDeH1H2(h) }).toEqual({ ...ctx, r: old.h1h2(h) });
      expect({ ...ctx, r: descricaoComNomeAntes(h) }).toEqual({ ...ctx, r: old.nomeAntes(h) });
      expect({ ...ctx, r: descricaoComConteudoAntes(h) }).toEqual({ ...ctx, r: old.conteudoAntes(h) });
      expect({ ...ctx, r: temDescricaoLonga(h) }).toEqual({ ...ctx, r: old.descricaoLonga(h) });
      expect({ ...ctx, r: /\ssrc=["']http:\/\//i.test(h) || temLinkComHrefHttp(h) }).toEqual({
        ...ctx,
        r: old.conteudoMisto(h),
      });
    }
  });
});

describe("HTML reading: time proportional to page size", () => {
  const SIZE = 200_000;
  const repeat = (piece: string) => piece.repeat(Math.ceil(SIZE / piece.length)).slice(0, SIZE);
  const FORMS: Record<string, string> = {
    "abertura de script repetida sem fechamento": repeat("<script>"),
    "abertura de style repetida sem fechamento": repeat("<style>"),
    "abertura de noscript sem >": repeat("<noscript "),
    "abertura de script sem >": repeat("<script "),
    "sinal de menor repetido": repeat("<"),
    "tag sem >": repeat("<a "),
    "title aberto": repeat("<title>"),
    "title sem >": repeat("<title "),
    "h1 aberto": repeat("<h1>"),
    "h2 sem >": repeat("<h2 "),
    "meta com atributos repetidos": repeat('<meta name="description" '),
    "meta com conteúdo repetido": repeat('<meta content="x" '),
    "meta com nome e conteúdo repetidos": repeat('<meta name="description" content="'),
    "link sem >": repeat("<link "),
  };
  for (const [name, html] of Object.entries(FORMS)) {
    it(`reads large, malformed page in time proportional to size (${name})`, async () => {
      const t0 = performance.now();
      await auditarSite("https://site.test/", NOW, responde(html), RELEASED);
      textoVisivel(html);
      montarChecklist(html);
      expect(performance.now() - t0).toBeLessThan(200);
    }, 5000);
  }
});
