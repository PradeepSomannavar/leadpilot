import { describe, expect, it } from "vitest";

import { filtrarRespostas } from "@/components/inbox/composer/TemplateMenu";
import { grupoDaResposta, secoesDeRespostas } from "@/lib/templates/grupos";

const GROUPS = [
  { id: "g2", name: "Objeção", ordem: 2000 },
  { id: "g1", name: "Abordagem", ordem: 1000 },
  { id: "g3", name: "Fechamento", ordem: 3000 },
];

const RESPONSES = [
  { id: "r1", title: "Prazo de entrega", body: "Chega em 5 dias.", shortcut: "prazo", grupo_id: "g1", owner_user_id: null },
  { id: "r2", title: "Discount", body: "Consigo 10%.", shortcut: null, grupo_id: "g3", owner_user_id: null },
  { id: "r3", title: "Sem grupo, de sempre", body: "Hi!", shortcut: null, grupo_id: null, owner_user_id: null },
  { id: "r4", title: "Price", body: "O valor é X.", shortcut: "preco", grupo_id: "g2", owner_user_id: null },
  { id: "r5", title: "Vínculo velho", body: "Grupo apagado.", shortcut: null, grupo_id: "g-nao-existe", owner_user_id: null },
] as const;

describe("#3245 — secoesDeRespostas", () => {
  it("without any group returns `null` — the instruction to draw today's list", () => {
    expect(secoesDeRespostas(RESPONSES, [])).toBeNull();
    expect(secoesDeRespostas(RESPONSES, null)).toBeNull();
    expect(secoesDeRespostas(RESPONSES, undefined)).toBeNull();
  });

  it("the sections follow the group's `ordem`, not the list's order of arrival", () => {
    const sections = secoesDeRespostas(RESPONSES, GROUPS)!;
    expect(sections.map((section) => section.grupo?.id ?? null)).toEqual(["g1", "g2", "g3", null]);
  });

  it("the order of ANSWERS within the section is that which came from the server", () => {
    const responses = [
      { id: "a", grupo_id: "g1" },
      { id: "b", grupo_id: "g1" },
      { id: "c", grupo_id: "g1" },
    ];
    const [section] = secoesDeRespostas(responses, [{ id: "g1", name: "Abordagem", ordem: 0 }])!;
    expect(section!.respostas.map((answer) => answer.id)).toEqual(["a", "b", "c"]);
  });

  it("'No group' is the LAST section, and only exists when there is an answer without a group", () => {
    const withWithoutGroup = secoesDeRespostas(RESPONSES, GROUPS)!;
    expect(withWithoutGroup.at(-1)!.grupo).toBeNull();
    expect(withWithoutGroup.at(-1)!.respostas.map((answer) => answer.id)).toEqual(["r3", "r5"]);

    const allWithGroup = RESPONSES.filter((answer) => answer.grupo_id && answer.grupo_id !== "g-nao-existe");
    const sections = secoesDeRespostas(allWithGroup, GROUPS)!;
    expect(sections.some((section) => section.grupo === null)).toBe(false);
  });

  it("EMPTY group appears (this is where the first answer will be released)", () => {
    const sections = secoesDeRespostas([], GROUPS)!;
    expect(sections).toHaveLength(3);
    expect(sections.every((section) => section.respostas.length === 0)).toBe(true);

    expect(sections.some((section) => section.grupo === null)).toBe(false);
  });

  it("link with a group that the list does not know drops to 'No group' — the answer does not disappear", () => {
    const sections = secoesDeRespostas(RESPONSES, GROUPS)!;
    const withoutGroup = sections.at(-1)!;
    expect(withoutGroup.respostas.map((answer) => answer.id)).toContain("r5");
  });

  it("tie of `ordem` breaks the tie by name (the list does not change between two openings)", () => {
    const tied = [
      { id: "gb", name: "B", ordem: 1000 },
      { id: "ga", name: "A", ordem: 1000 },
    ];
    expect(secoesDeRespostas([], tied)!.map((section) => section.grupo!.id)).toEqual(["ga", "gb"]);
  });

  it("`grupoDaResposta` returns the group only when it is in the list", () => {
    expect(grupoDaResposta({ id: "x", grupo_id: "g2" }, GROUPS)!.name).toBe("Objeção");
    expect(grupoDaResposta({ id: "x", grupo_id: "g-nao-existe" }, GROUPS)).toBeNull();
    expect(grupoDaResposta({ id: "x", grupo_id: null }, GROUPS)).toBeNull();
    expect(grupoDaResposta({ id: "x" }, GROUPS)).toBeNull();
  });
});

describe("#3245 — the attendant's search CROSS the groups", () => {
  it("whoever types 'deadline' finds the answer from the Approach group — without remembering the group", () => {
    expect(filtrarRespostas(RESPONSES, "prazo", GROUPS).map((r) => r.id)).toEqual(["r1"]);
  });

  it("find answers in DIFFERENT groups in the same query", () => {


    const achados = filtrarRespostas(RESPONSES, "e", GROUPS).map((r) => r.id);
    expect(achados).toContain("r1");
    expect(achados).toContain("r4");
  });

  it("find it by the NAME of the group: who remembers the stage and not the title", () => {
    expect(filtrarRespostas(RESPONSES, "objeção", GROUPS).map((r) => r.id)).toEqual(["r4"]);
  });

  it("answer WITHOUT group is still findable by title and shortcut", () => {
    expect(filtrarRespostas(RESPONSES, "sempre", GROUPS).map((r) => r.id)).toEqual(["r3"]);
    expect(filtrarRespostas(RESPONSES, "preco", GROUPS).map((r) => r.id)).toEqual(["r4"]);
  });

  it("empty query returns the entire list, in order — the menu opens as before", () => {
    expect(filtrarRespostas(RESPONSES, "", GROUPS).map((r) => r.id)).toEqual([
      "r1",
      "r2",
      "r3",
      "r4",
      "r5",
    ]);
  });

  it("Without a registered group, the search is as usual (title/shortcut) and does not break", () => {
    expect(filtrarRespostas(RESPONSES, "prazo", []).map((r) => r.id)).toEqual(["r1"]);
    expect(filtrarRespostas([], "prazo", GROUPS)).toEqual([]);
  });
});

describe("#4070 — quick answer search ignores accent", () => {
  const WITH_ACCENT = [

    { id: "a1", title: "Orçamento", body: "Segue o orçamento.", shortcut: null, grupo_id: "g-obj", owner_user_id: null },
    { id: "a2", title: "Orcamento simples", body: "Versão sem acento.", shortcut: null, grupo_id: null, owner_user_id: null },
    { id: "a3", title: "Deadline", body: "Chega em 5 dias.", shortcut: "prazo", grupo_id: "g-prazo", owner_user_id: null },
  ] as const;

  const GROUPS_ACCENT = [
    { id: "g-obj", name: "Objeção", ordem: 1000 },
    { id: "g-prazo", name: "Fechamento", ordem: 2000 },
  ];

  const ids = (query: string) => filtrarRespostas(WITH_ACCENT, query, GROUPS_ACCENT).map((r) => r.id);

  it("⭐ '/orcamento' finds the answer 'Budget' — and the displayed title maintains the accent", () => {
    const achados = filtrarRespostas(WITH_ACCENT, "orcamento", GROUPS_ACCENT);

    expect(achados.map((r) => r.id)).toContain("a1");
    expect(achados.find((r) => r.id === "a1")!.title).toBe("Orçamento");
  });

  it("⭐ 'Budget' (with accent typed) finds the registered answer WITHOUT an accent", () => {
    expect(ids("Orçamento")).toEqual(["a1", "a2"]);

    expect(filtrarRespostas(WITH_ACCENT, "Orçamento", GROUPS_ACCENT)[1]!.title).toBe("Orcamento simples");
  });

  it("case and accent added: '/orcamento', '/Orçamento' and '/ORCAMENTO' fall in the same place", () => {
    const expected = ids("orcamento");
    for (const grafia of ["orcamento", "Orçamento", "ORCAMENTO", "ORÇAMENTO"]) {
      expect(ids(grafia), `"${grafia}" não achou as mesmas respostas`).toEqual(expected);
    }
  });

  it("the SHORTCUT also matches without an accent — '/orçamento' finds the shortcut answer 'orcamento'", () => {


    const onlyShortcut = [
      { id: "s1", title: "Mensagem comercial", body: "…", shortcut: "orcamento", grupo_id: null, owner_user_id: null },
    ] as const;
    expect(filtrarRespostas(onlyShortcut, "orçamento", []).map((r) => r.id)).toEqual(["s1"]);
    expect(filtrarRespostas(onlyShortcut, "ORCAMENTO", []).map((r) => r.id)).toEqual(["s1"]);


    expect(filtrarRespostas(onlyShortcut, "orcamento", []).map((r) => r.id)).toEqual(["s1"]);
  });

  it("the GROUP NAME also matches without an accent — 'objecao' finds the group 'Objeção'", () => {
    const onlyGroup = [
      { id: "g1-item", title: "Texto qualquer", body: "…", shortcut: null, grupo_id: "g-obj", owner_user_id: null },
    ] as const;
    expect(filtrarRespostas(onlyGroup, "objecao", GROUPS_ACCENT).map((r) => r.id)).toEqual(["g1-item"]);
    expect(filtrarRespostas(onlyGroup, "OBJEÇÃO", GROUPS_ACCENT).map((r) => r.id)).toEqual(["g1-item"]);
  });

  it("EMPTY query returns the entire list, in order — the menu opens as before", () => {
    expect(ids("")).toEqual(["a1", "a2", "a3"]);
    expect(ids("   ")).toEqual(["a1", "a2", "a3"]);
  });

  it("term that doesn't match keeps returning EMPTY — the search didn't become 'show all'", () => {
    expect(ids("zzz")).toEqual([]);
    expect(ids("orcamentozzz")).toEqual([]);
  });

  it("the ORDER is that of the list that arrived, not that of the correct", () => {


    expect(ids("prazo")).toEqual(["a3"]);
    expect(ids("o")).toEqual(["a1", "a2", "a3"]);
  });
});
