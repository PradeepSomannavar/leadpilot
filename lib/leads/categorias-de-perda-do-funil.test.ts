import { describe, expect, it } from "vitest";

import { CATEGORIAS_DE_PERDA } from "@/lib/schemas/leads";

import {
  UNCATEGORIZED,
  declaredPipelineCategories,
  pipelineCategories,
  editablePipelineCategories,
  categoriesPersistingAfterTextEdit,
  categoriesUsedByReasons,
  reasonGroupLabels,
} from "./motivos-de-perda-do-funil";


const PIPELINE_OF_ISSUE = {
  lost_reasons: [
    "É fornecedor",
    "Card duplicado",
    { label: "Possível fraude", categoria: "Risk" },
  ],
};

describe("pipeline category catalog (#4437)", () => {
  it("undeclared pipeline starts with five FACTORY categories", () => {
    expect(declaredPipelineCategories({})).toBeNull();
    expect(pipelineCategories({})).toEqual([...CATEGORIAS_DE_PERDA]);
    expect(editablePipelineCategories({})).toEqual([...CATEGORIAS_DE_PERDA]);

    expect(pipelineCategories(null)).toEqual([...CATEGORIAS_DE_PERDA]);
    expect(editablePipelineCategories(undefined)).toEqual([...CATEGORIAS_DE_PERDA]);
  });

  it("non-factory category ALREADY IN USE joins list: «Risco» case", () => {
    expect(categoriesUsedByReasons(PIPELINE_OF_ISSUE)).toEqual(["Risk"]);
    expect(pipelineCategories(PIPELINE_OF_ISSUE)).toEqual([...CATEGORIAS_DE_PERDA, "Risk"]);


    expect(editablePipelineCategories(PIPELINE_OF_ISSUE)).toEqual([
      ...CATEGORIAS_DE_PERDA,
      "Risk",
    ]);
  });

  it("declared list wins in declared order, without reverting to factory", () => {
    const settings = {
      lost_reason_categories: ["Risk", "Operacional", "Client"],
      lost_reasons: [{ label: "Possível fraude", categoria: "Risk" }],
    };
    expect(declaredPipelineCategories(settings)).toEqual(["Risk", "Operacional", "Client"]);
    expect(editablePipelineCategories(settings)).toEqual(["Risk", "Operacional", "Client"]);
    expect(pipelineCategories(settings)).toEqual(["Risk", "Operacional", "Client"]);
  });

  it("hiding means absence from declared list: used category remains in catalog", () => {

    const settings = {
      lost_reason_categories: ["Client", "Risk"],
      lost_reasons: [
        { label: "Sem perfil", categoria: "Mérito" },
        { label: "Possível fraude", categoria: "Risk" },
      ],
    };

    expect(editablePipelineCategories(settings)).toEqual(["Client", "Risk"]);

    expect(pipelineCategories(settings)).toEqual(["Client", "Risk", "Mérito"]);
  });

  it("`[]` is organization decision, not undeclared: factory does not resurrect", () => {
    expect(declaredPipelineCategories({ lost_reason_categories: [] })).toEqual([]);
    expect(editablePipelineCategories({ lost_reason_categories: [] })).toEqual([]);
    expect(pipelineCategories({ lost_reason_categories: [] })).toEqual([]);

    expect(
      pipelineCategories({
        lost_reason_categories: [],
        lost_reasons: [{ label: "Possível fraude", categoria: "Risk" }],
      }),
    ).toEqual(["Risk"]);
  });

  it("dirty item only removes itself: manual record does not reset pipeline", () => {
    const settings = {
      lost_reason_categories: ["Risk", "   ", 42, "x".repeat(41), "Risk", " Operacional "],
    };
    expect(declaredPipelineCategories(settings)).toEqual(["Risk", "Operacional"]);
  });

  it("cap: at most 30 categories in input order", () => {
    const many = Array.from({ length: 35 }, (_, i) => `Categoria ${i}`);
    expect(declaredPipelineCategories({ lost_reason_categories: many })).toHaveLength(30);
    expect(declaredPipelineCategories({ lost_reason_categories: many })?.[0]).toBe("Categoria 0");
  });
});

describe("renaming reason carries category (#4437)", () => {
  const categories = {
    "Possível fraude": "Risk",
    "É fornecedor": "Operacional",
    Price: "Nós",
  };

  it("key is POSITION, not text: rename retains category", () => {
    expect(
      categoriesPersistingAfterTextEdit(
        ["Possível fraude", "É fornecedor", "Price"],
        ["Fraude confirmada", "É fornecedor", "Price"],
        categories,
      ),
    ).toEqual({ "Fraude confirmada": "Risk", "É fornecedor": "Operacional", Price: "Nós" });
  });

  it("letter-by-letter typing also retains category: each keypress is a 1:1 diff", () => {
    let current: Record<string, string> = { "Possível fraude": "Risk" };
    let labels = ["Possível fraude"];
    for (const step of ["Possível fraud", "Possível fraude r", "Possível fraude re", "Risco alto"]) {
      const nextItems = [step];
      current = categoriesPersistingAfterTextEdit(labels, nextItems, current);
      labels = nextItems;
    }
    expect(current).toEqual({ "Risco alto": "Risk" });
  });

  it("reordering is not renaming: equal labels carry their categories", () => {
    expect(
      categoriesPersistingAfterTextEdit(
        ["Possível fraude", "Price"],
        ["Price", "Possível fraude"],
        categories,
      ),
    ).toEqual({ Price: "Nós", "Possível fraude": "Risk" });
  });

  it("new reason starts uncategorized; deleted reason removes its category", () => {
    expect(
      categoriesPersistingAfterTextEdit(
        ["Possível fraude", "Price"],
        ["Possível fraude", "Price", "No budget"],
        categories,
      ),
    ).toEqual({ "Possível fraude": "Risk", Price: "Nós" });
    expect(
      categoriesPersistingAfterTextEdit(["Possível fraude", "Price"], ["Price"], categories),
    ).toEqual({ Price: "Nós" });
  });

  it("deleting and creating in SAME save does not inherit category (different count)", () => {
    expect(
      categoriesPersistingAfterTextEdit(
        ["Possível fraude", "É fornecedor"],
        ["No budget"],
        categories,
      ),
    ).toEqual({});
  });

  it("renaming and creating in same save: only paired entry inherits", () => {
    expect(
      categoriesPersistingAfterTextEdit(
        ["Possível fraude", "Price"],
        ["Fraude confirmada", "Price", "No budget"],
        categories,
      ),
    ).toEqual({ "Fraude confirmada": "Risk", Price: "Nós" });
  });

  it("deleting and renaming in SAME event: category follows renamed reason", () => {
    expect(
      categoriesPersistingAfterTextEdit(
        ["É fornecedor", "Card duplicado", "Possível fraude"],
        ["É fornecedor", "Fraude confirmada"],
        categories,
      ),
    ).toEqual({ "Fraude confirmada": "Risk", "É fornecedor": "Operacional" });
  });

  it("empty box resets map: no orphan categories", () => {
    expect(categoriesPersistingAfterTextEdit(["Price"], [], categories)).toEqual({});
    expect(reasonGroupLabels(" , ,, ")).toEqual([]);
  });
});

describe("uncategorized label (#4437)", () => {
  it("explicit text, not empty string", () => {
    expect(UNCATEGORIZED).toBe("No category");
  });
});
