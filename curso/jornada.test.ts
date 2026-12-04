import { describe, expect, it } from "vitest";
import { Nicho, validarJornadas } from "./jornada";

const scene = { id: "chegada", titulo: "Chegada", cliente: "Question", operacao: "Equipe atende", valor: "Contexto disponível", captura: "foto" };
const story = { id: "consulta", titulo: "Consultation", empresa: "Empresa fictícia", contexto: "Exemplo", resultado: "Support", tipo: "roteiro-demonstrativo", nota: "Dados fictícios", dependencias: "Canal configurado", montagem: [{ modulo: "inbox", licao: "ler", porque: "Ver a conversa" }], cenas: [scene] };
const niche = { id: "clinicas", titulo: "Clínicas", resumo: "Support", jornadas: [story] };
const modules = [{ id: "inbox", licoes: [{ id: "ler" }] }];
const captures = { foto: { foto: "fotos/foto.png", destaques: [] } };

describe("journey contract", () => {
  it("accepts valid content and an empty catalog during assembly", () => {
    expect(Nicho.parse(niche).id).toBe("clinicas");
    expect(() => validarJornadas([niche], modules, captures)).not.toThrow();
    expect(() => validarJornadas([], modules, captures)).not.toThrow();
  });
  it("rejects unknown fields, unsafe IDs, and stories without scenes", () => {
    expect(Nicho.safeParse({ ...niche, privado: "segredo" }).success).toBe(false);
    expect(Nicho.safeParse({ ...niche, id: "clinicas.<script>" }).success).toBe(false);
    expect(Nicho.safeParse({ ...niche, jornadas: [{ ...story, cenas: [] }] }).success).toBe(false);
  });
  it("rejects duplicate IDs within each scope", () => {
    expect(() => validarJornadas([niche, niche], modules, captures)).toThrow(/repetid/);
    expect(() => validarJornadas([{ ...niche, jornadas: [story, story] }], modules, captures)).toThrow(/repetid/);
    expect(() => validarJornadas([{ ...niche, jornadas: [{ ...story, cenas: [scene, scene] }] }], modules, captures)).toThrow(/repetid/);
  });
  it("rejects missing lesson references", () => {
    expect(() => validarJornadas([niche], [], captures)).toThrow(/lição/);
    expect(() => validarJornadas([niche], [{ id: "inbox", licoes: [] }], captures)).toThrow(/lição/);
  });
  it("rejects missing photos, external URLs, and inherited keys", () => {
    expect(() => validarJornadas([niche], modules, {})).toThrow(/foto/);
    expect(() => validarJornadas([niche], modules, { foto: { foto: "https://example.com/foto.png" } })).toThrow(/foto/);
    expect(() => validarJornadas([{ ...niche, jornadas: [{ ...story, cenas: [{ ...scene, captura: "constructor" }] }] }], modules, captures)).toThrow(/foto/);
  });
});

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { vi } from "vitest";
import { Modulo, chaveDoPasso } from "./licao";
import { receitas, chaveDaCena } from "./receitas-jornadas";

describe("public journey catalog", () => {
  const directory = path.join(process.cwd(), "curso");
  const files = readdirSync(path.join(directory, "demonstracoes")).filter((f) => f.endsWith(".json")).sort();
  const niches = files.map((f) => Nicho.parse(JSON.parse(readFileSync(path.join(directory, "demonstracoes", f), "utf8"))));
  const lessons = readdirSync(path.join(directory, "licoes")).filter((f) => f.endsWith(".json")).map((f) => Modulo.parse(JSON.parse(readFileSync(path.join(directory, "licoes", f), "utf8"))));
  const photos = Object.fromEntries(lessons.flatMap((m) => m.licoes.flatMap((l) => l.passos.map((p) => {
    const key = chaveDoPasso(m.id, l.id, p.id);
    return [key, { foto: `capturas/${key}.jpg` }];
  }))));

  for (const r of receitas) for (const c of r.cenas) {
    const key = chaveDaCena(r.jornada, c.id);
    photos[key] = { foto: `capturas/${key}.jpg` };
  }

  it("covers ten niches with three stories and at least four scenes per story", () => {
    expect(niches.map((n) => n.id).sort()).toEqual([
      "advocacia", "clinicas", "consorcio", "contabilidade", "e-commerce",
      "educacao", "imobiliarias", "infoprodutos", "seguros", "servicos",
    ]);
    for (const [i, n] of niches.entries()) {
      expect(files[i]).toBe(`${n.id}.json`);
      expect(n.jornadas).toHaveLength(3);
      for (const j of n.jornadas) expect(j.cenas.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("keeps journey IDs unique across the catalog and prefixed by niche", () => {
    const ids = niches.flatMap((n) => n.jornadas.map((j) => {
      expect(j.id.startsWith(`${n.id}-`)).toBe(true);
      return j.id;
    }));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("links lessons and capture keys to existing course steps", () => {
    expect(() => validarJornadas(niches, lessons, photos)).not.toThrow();
  });

  it("declares its demonstration purpose and distinguishes real photos, characters, and engine proof", () => {
    for (const n of niches) for (const j of n.jornadas) {
      expect(j.tipo).toBe("roteiro-demonstrativo");
      expect(j.empresa).toContain("fictícia");
      expect(j.nota.toLowerCase()).toContain("telas reais");
      expect(j.nota).toMatch(/semeados|reconstituíd/);
      expect(j.nota).toMatch(/simulado/);
      expect(j.dependencias.length).toBeGreaterThan(80);
    }
  });
});

describe("static presentation", () => {
  it("recovers invalid hashes, builds lesson links, and indexes stories", async () => {
    document.body.innerHTML = '<main id="teste" tabindex="-1"></main>';
    const seen = document.getElementById("teste")!;
    const create = new Function(readFileSync(path.join(process.cwd(), "curso/site/demonstracoes.js"), "utf8") + ";return window.criarDemonstracoes;")();
    const data = { nichos: [niche], modulos: [{ id: "inbox", titulo: "Inbox", licoes: [{ id: "ler", titulo: "Ler conversa" }] }], capturas: captures };
    const demo = create({ dados: data, vista: seen, esc: (s: string) => s, figura: () => '<figure>Foto anotada</figure>', legenda: () => '<ol>Legenda</ol>' });
    expect(demo.reconhecer("m.inbox")).toBeNull();
    expect(demo.reconhecer("demo.clinicas.consulta.nao-existe")).toEqual({ tipo: "acao" });
    expect(demo.reconhecer("acao.clinicas.excesso")).toEqual({ tipo: "acao" });
    const r = demo.reconhecer("demo.clinicas.consulta.chegada");
    seen.innerHTML = demo.render(r);
    seen.scrollTop = 900;
    demo.posRender(r);
    expect(seen.scrollTop).toBe(0);
    expect(document.activeElement).toBe(seen);
    expect(seen.getAttribute('aria-labelledby')).toBe('demo-titulo-cena');
    expect(document.getElementById('demo-titulo-cena')?.textContent).toBe('Cena 1 de 1: Chegada');
    expect(demo.titulo(r)).toContain('Cena 1 de 1: Chegada');
    expect(seen.textContent).toContain("O cliente");
    expect(seen.textContent).toContain("Na operação");
    expect(seen.textContent).toContain("Por que ajuda");
    expect(seen.querySelector('a[aria-current="step"]')).not.toBeNull();
    expect(demo.entradasBusca().map((e: { titulo: string }) => e.titulo)).toEqual(["Clínicas", "Consultation"]);
    seen.innerHTML = demo.render(demo.reconhecer("montagem.clinicas.consulta"));
    expect(seen.querySelector('a[href="#l.inbox.ler"]')).not.toBeNull();
    seen.innerHTML = demo.render(r);
    const screen = seen.querySelector('[data-demo="tela"]') as HTMLButtonElement;
    screen.click();
    expect(document.body.classList.contains("demo-tela-cheia")).toBe(true);
    seen.innerHTML = demo.render(r); demo.posRender(r);
    expect(seen.querySelector('[data-demo="tela"]')?.textContent).toBe("Sair da tela cheia");
    demo.posRender(null);
    expect(seen.hasAttribute('aria-labelledby')).toBe(false);
    expect(document.body.classList.contains("demo-tela-cheia")).toBe(false);
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    (seen.querySelector('[data-demo="copiar"]') as HTMLButtonElement).click();
    await Promise.resolve();
    expect(seen.querySelector('[role="status"]')?.textContent).toBe("Link copied.");
    writeText.mockRejectedValue(new Error("bloqueado"));
    (seen.querySelector('[data-demo="copiar"]') as HTMLButtonElement).click();
    await Promise.resolve();
    expect(seen.querySelector('[role="status"]')?.textContent).toContain("Could not copy");
  });
});
