// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInContext } from "node:vm";
import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";

const page = readFileSync("course/site/pagina.html", "utf8");
const app = readFileSync("course/site/app.js", "utf8");
const demos = readFileSync("course/site/demonstracoes.js", "utf8");
const windows: JSDOM[] = [];

interface Options {
  moduloId?: string;
  licaoId?: string;
  telaSemModulo?: string;
}

function openMenu(options: Options = {}) {
  const moduleId = options.moduloId ?? "inbox";
  const lessonId = options.licaoId ?? "conhecendo-a-tela";
  const screenWithoutModule = options.telaSemModulo ?? "/app/radar";
  const dom = new JSDOM(page, {
    url: `https://curso.example.invalid/#m.${encodeURIComponent(moduleId)}`,
    runScripts: "outside-only",
  });
  windows.push(dom);
  const { window } = dom;
  window.scrollTo = () => undefined;
  const data = window.document.getElementById("dados");
  if (!data) throw new Error("Fixture sem o JSON do curso.");
  data.textContent = JSON.stringify({
    largura: 1280,
    altura: 720,
    versao: "sintetica",
    gerado: "2026-10-26",
    capturas: {},
    nichos: [],
    modulos: [{
      id: moduleId,
      titulo: "Módulo sintético",
      tela: "/app/inbox",
      resumo: "Controle do menu.",
      licoes: [{ id: lessonId, titulo: "Lição sintética", objetivo: "Controle da sublição.", busca: [], passos: [] }],
    }],
    menu: [{
      grupo: "Support",
      itens: [
        { href: "/app/inbox", rotulo: "Inbox", descricao: "Curso do Inbox.", modulo: moduleId },
        { href: screenWithoutModule, rotulo: "Tela sem módulo", descricao: "Ainda sem lições.", modulo: null },
      ],
    }],
  });
  runInContext(demos, dom.getInternalVMContext());
  runInContext(app, dom.getInternalVMContext());
  const menu = window.document.getElementById("menu-grupos");
  if (!menu) throw new Error("Fixture sem o menu renderizado.");
  return menu;
}

afterEach(() => {
  windows.splice(0).forEach((dom) => dom.window.close());
});

function linkOf(menu: HTMLElement, origin: "modulo" | "licao" | "tela") {
  const items = menu.querySelectorAll<HTMLAnchorElement>("a.item-menu");
  const link = origin === "licao"
    ? menu.querySelector<HTMLAnchorElement>(".sublicoes a")
    : items.item(origin === "modulo" ? 1 : 2);
  if (!link) throw new Error(`Menu sem o link de ${origin}.`);
  return link;
}

describe("course menu hrefs", () => {
  it.each([
    ["inbox", "conhecendo-a-tela", "/app/radar", "#t.app~radar"],
    ["agente-ia", "configurar-um-agente", "/app/settings/tenant", "#t.app~settings~tenant"],
  ])("preserves slugs and navigation for %s", (moduleId, lessonId, screenWithoutModule, screenHref) => {
    const menu = openMenu({ moduloId: moduleId, licaoId: lessonId, telaSemModulo: screenWithoutModule });
    expect(linkOf(menu, "modulo").getAttribute("href")).toBe(`#m.${moduleId}`);
    expect(linkOf(menu, "modulo").getAttribute("aria-current")).toBe("page");
    expect(linkOf(menu, "licao").getAttribute("href")).toBe(`#l.${moduleId}.${lessonId}`);
    expect(linkOf(menu, "tela").getAttribute("href")).toBe(screenHref);
    const demo = menu.querySelector("a.item-menu");
    expect(demo?.getAttribute("href")).toBe("#acao");
    expect(demo?.textContent).toBe("Deskcomm em ação");
  });

  for (const [caseItem, suffix] of [
    ["aspas e metacaracteres", '<&>\'" data-injetado="marcador'],
    ["entidades literais", "&quot;&#34;&amp;"],
  ] as const) {
    it.each(["modulo", "licao", "tela"] as const)("mantém %s como dado com " + caseItem, (origin) => {
      const options = origin === "modulo"
        ? { moduloId: `inbox${suffix}` }
        : origin === "licao"
          ? { licaoId: `conhecendo-a-tela${suffix}` }
          : { telaSemModulo: `/app/radar${suffix}` };
      const expected = origin === "modulo"
        ? `#m.inbox${suffix}`
        : origin === "licao"
          ? `#l.inbox.conhecendo-a-tela${suffix}`
          : `#t.app~radar${suffix}`;
      const menu = openMenu(options);
      expect(linkOf(menu, origin).getAttribute("href")).toBe(expected);
      if (origin === "modulo") {
        expect(linkOf(menu, "licao").getAttribute("href")).toBe(`#l.inbox${suffix}.conhecendo-a-tela`);
      }
      expect(menu.querySelector("[data-injetado]")).toBeNull();
    });
  }
});
