import { describe, expect, it } from "vitest";

import {
  MODULES_KEY,
  SIDEBAR_MODULES,
  MODULE_LABEL,
  readSidebarModules,
  defaultModules,
  moveModule,
  normalizeModules,
  type SidebarModule,
} from "./modulos-da-lateral";

const SIDEBAR_OF_TODAY = [
  "contato",
  "tags-do-contato",
  "carteira",
  "anuncio",
  "perfil-enriquecido",
  "tags-da-conversa",
  "demandas",
  "tarefas",
  "followup",
  "memoria",
  "roteiros",
  "leads",
  "compras",
  "pedidos",
  "atividade",
  "acervo",
];

const ids = (modules: readonly SidebarModule[]) => modules.map((m) => m.id);

describe("#3008 — defaults match today's sidebar", () => {
  it("catalog follows sidebar rendering order and all modules start visible", () => {
    const defaultLocal = defaultModules();

    expect(ids(defaultLocal)).toEqual(SIDEBAR_OF_TODAY);
    expect(defaultLocal.every((m) => m.visivel)).toBe(true);
  });

  it("missing metadata shows exactly today's sidebar", () => {
    expect(ids(readSidebarModules(undefined))).toEqual(SIDEBAR_OF_TODAY);
    expect(ids(readSidebarModules({}))).toEqual(SIDEBAR_OF_TODAY);

    expect(ids(readSidebarModules({ full_name: "Maria", locale: "es" }))).toEqual(SIDEBAR_OF_TODAY);
  });

  it("`modulosPadrao` returns copies: editing one list does not change subsequent defaults", () => {
    const first = defaultModules();
    first[0]!.visivel = false;
    first.reverse();

    expect(ids(defaultModules())).toEqual(SIDEBAR_OF_TODAY);
    expect(defaultModules().every((m) => m.visivel)).toBe(true);
  });

  it("covers the modules named in the issue", () => {
    const ofIssue = [
      "contato",
      "tags-do-contato",
      "tags-da-conversa",
      "demandas",
      "tarefas",
      "memoria",
      "leads",
      "pedidos",
      "atividade",
      "acervo",
    ];
    expect(ofIssue.every((id) => (SIDEBAR_MODULES as readonly string[]).includes(id))).toBe(true);
  });
});

describe("#3008 — stored order wins without losses or duplicates", () => {
  it("respects chosen order and disabled modules", () => {
    const stored = {
      [MODULES_KEY]: [
        { id: "acervo", visivel: true },
        { id: "atividade", visivel: false },
        { id: "contato", visivel: true },
      ],
    };

    const read = readSidebarModules(stored);

    expect(read.slice(0, 3)).toEqual([
      { id: "acervo", visivel: true },
      { id: "atividade", visivel: false },
      { id: "contato", visivel: true },
    ]);
  });

  it("duplicate id does not duplicate modules: FIRST occurrence wins", () => {
    const read = normalizeModules([
      { id: "atividade", visivel: false },
      { id: "atividade", visivel: true },
      { id: "contato", visivel: true },
    ]);

    expect(read.filter((m) => m.id === "atividade")).toEqual([{ id: "atividade", visivel: false }]);
    expect(new Set(ids(read)).size).toBe(read.length);
    expect(read).toHaveLength(SIDEBAR_MODULES.length);
  });

  it("catalog module MISSING from metadata is appended VISIBLE", () => {


    const read = normalizeModules([{ id: "acervo", visivel: false }]);

    expect(read[0]).toEqual({ id: "acervo", visivel: false });
    expect(new Set(ids(read))).toEqual(new Set(SIDEBAR_MODULES));

    expect(read.slice(1).every((m) => m.visivel)).toBe(true);
    expect(read).toHaveLength(SIDEBAR_MODULES.length);
  });

  it("id removed from catalog is discarded without losing the rest", () => {
    const read = normalizeModules([
      { id: "modulo-aposentado", visivel: true },
      { id: "contato", visivel: false },
    ]);

    expect(ids(read)).not.toContain("modulo-aposentado");
    expect(read[0]).toEqual({ id: "contato", visivel: false });
  });
});

describe("#3008 — malformed value does not hide modules", () => {
  it.each([
    ["texto no lugar da lista", "contato,acervo"],
    ["objeto no lugar da lista", { contato: false }],
    ["lista vazia", []],
    ["lista só de lixo", [{ id: 42 }, null, "acervo"]],
    ["lista de chips sem id", [{ visivel: false }]],
  ])("%s → complete defaults", (_case, entry) => {
    expect(ids(normalizeModules(entry))).toEqual(SIDEBAR_OF_TODAY);
    expect(normalizeModules(entry).every((m) => m.visivel)).toBe(true);
  });

  it("only `false` hides: any other value keeps the module visible", () => {
    const read = normalizeModules([
      { id: "contato", visivel: "false" },
      { id: "acervo", visivel: 0 },
      { id: "memoria", visivel: null },
      { id: "leads" },
      { id: "atividade", visivel: false },
    ]);
    const byId = new Map(read.map((m) => [m.id, m.visivel]));

    expect(byId.get("contato")).toBe(true);
    expect(byId.get("acervo")).toBe(true);
    expect(byId.get("memoria")).toBe(true);
    expect(byId.get("leads")).toBe(true);
    expect(byId.get("atividade")).toBe(false);
  });
});

describe("#3008 — moving modules uses index arithmetic that must be correct", () => {
  const base = defaultModules();

  it("moves down and up without losses or duplicates", () => {
    const movedDown = moveModule(base, 0, 3);
    const uploaded = moveModule(movedDown, 3, 0);

    expect(ids(movedDown).slice(0, 4)).toEqual(["tags-do-contato", "carteira", "anuncio", "contato"]);
    expect(new Set(ids(movedDown)).size).toBe(base.length);
    expect(ids(uploaded)).toEqual(ids(base));
  });

  it("moving to the same position or out of range does not redraw the list", () => {


    expect(moveModule(base, 2, 2)).toBe(base);
    expect(moveModule(base, -1, 3)).toBe(base);
    expect(moveModule(base, 0, base.length)).toBe(base);
    expect(moveModule(base, base.length, 0)).toBe(base);
  });

  it("returns a new list: moving does not mutate stored preferences", () => {
    const moved = moveModule(base, 0, 1);
    expect(moved).not.toBe(base);
    expect(ids(base)).toEqual(SIDEBAR_OF_TODAY);
  });
});

describe("#3008 — every module has a translatable name", () => {

  it("label matches the rendered block title: selection uses the screen name", () => {
    expect(MODULE_LABEL.acervo).toBe("Library");
    expect(MODULE_LABEL.demandas).toBe("Open cases");
    expect(MODULE_LABEL["tags-da-conversa"]).toBe("Conversation tags");
  });
});
