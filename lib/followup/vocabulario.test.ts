import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import * as ts from "typescript";
import { describe, expect, it } from "vitest";

import { enumsDoFollowup } from "@/tests/support/enums-do-grafo";
import { traduzir } from "@/lib/i18n/dicionario";

import { triggerConfigSchema } from "./api-schemas";
import { conditionLabel } from "./edge-condition-options";
import {
  NO_REPLY_BRANCH_ID,
  RESERVED_BRANCH_IDS,
  actionConfigSchema,
  aiClassifyConfigSchema,
  conditionConfigSchema,
  endConfigSchema,
  waitConfigSchema,
} from "./graph-schema";
import * as vocabulario from "./vocabulario";
import {
  ALVOS_DA_CLASSIFICACAO,
  CAMPOS_DA_CONDICAO,
  COMBINADORES,
  DESFECHOS,
  ESPERA_PELA_RESPOSTA,
  GATILHOS,
  MODOS_DA_ACAO,
  MODOS_DE_ESPERA,
  MODOS_DE_RAMIFICACAO,
  RAMOS_RESERVADOS,
  RAMOS_RESERVADOS_EM_FRASE,
  RESULTADOS_DO_FIM,
  SITUACOES_DO_ACOMPANHAMENTO,
  comparador,
  comparadoresDoCampo,
  fraseDaCondicao,
  fraseDaClasse,
  fraseDaRegraNomeada,
  fraseDaRegraSemNome,
  fraseDoRamo,
  opcoes,
  type CampoDaCondicao,
  type OperadorDaCondicao,
} from "./vocabulario";



/* eslint-disable @typescript-eslint/no-explicit-any -- introspecção do Zod é
   deliberadamente destipada: o ponto é ler o schema como DADO, não confiar no
   tipo que ele exporta (é justamente o tipo que a sabotagem muda junto). */
const zod = (schema: unknown): any => schema as any;


function valuesOfEnum(fieldLocal: unknown): string[] {
  const s = zod(fieldLocal);
  const targetLocal = typeof s.unwrap === "function" ? s.unwrap() : s;
  const opts = targetLocal.options;
  if (!Array.isArray(opts) || opts.length === 0) {
    throw new Error("enum sem options — a introspecção do Zod mudou de forma");
  }
  return opts as string[];
}


function discriminants(union: unknown, key: string): string[] {
  const opts = zod(union).options;
  if (!Array.isArray(opts) || opts.length === 0) {
    throw new Error(`união sem options ao ler '${key}' — a introspecção do Zod mudou de forma`);
  }
  return opts.map((o: any) => {
    const valueLocal = o.shape?.[key]?.value;
    if (typeof valueLocal !== "string") throw new Error(`membro da união sem literal '${key}'`);
    return valueLocal;
  });
}

const checkShape = zod(conditionConfigSchema).shape.checks.element.shape;

const FIELDS_IN_SCHEMA = valuesOfEnum(checkShape.field);
const OPERATORS_IN_SCHEMA = valuesOfEnum(checkShape.op);
const COMBINATORS_IN_SCHEMA = valuesOfEnum(zod(conditionConfigSchema).shape.combinator);
const TARGETS_IN_SCHEMA = valuesOfEnum(zod(aiClassifyConfigSchema).shape.target);
const SCHEMA_OUTCOMES = valuesOfEnum(zod(endConfigSchema).shape.outcome);
const MODES_OF_WAIT_IN_SCHEMA = discriminants(waitConfigSchema, "mode");
const MODES_FROM_ACTION_IN_SCHEMA = discriminants(actionConfigSchema, "mode");
const TRIGGERS_IN_SCHEMA = discriminants(triggerConfigSchema, "kind");
const BRANCHING_IN_SCHEMA = valuesOfEnum(zod(conditionConfigSchema).shape.branching);
/* eslint-enable @typescript-eslint/no-explicit-any */



const NODE_HANDLERS = join(process.cwd(), "lib/followup/node-handlers.ts");
if (!existsSync(NODE_HANDLERS)) {
  throw new Error(`node-handlers.ts não está em ${NODE_HANDLERS} (cwd=${process.cwd()}) — derivação impossível`);
}

function literalsFromUnion(file: string, nameLocal: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  let found: string[] | null = null;
  source.forEachChild((inValue) => {
    if (!ts.isTypeAliasDeclaration(inValue) || inValue.name.text !== nameLocal) return;
    if (!ts.isUnionTypeNode(inValue.type)) throw new Error(`'${nameLocal}' em ${file} não é união de literais`);
    found = inValue.type.types.map((member) => {
      if (ts.isLiteralTypeNode(member) && ts.isStringLiteral(member.literal)) return member.literal.text;
      throw new Error(`'${nameLocal}' tem membro que não é literal de string`);
    });
  });
  if (found === null) throw new Error(`type alias '${nameLocal}' não encontrado em ${file}`);
  return found;
}

const SITUATIONS_IN_TYPE = literalsFromUnion(NODE_HANDLERS, "EnrollmentStatus");
const OUTCOMES_IN_TYPE = literalsFromUnion(NODE_HANDLERS, "EnrollmentOutcome");


function mapsExported(): Array<[string, Record<string, unknown>]> {
  const maps: Array<[string, Record<string, unknown>]> = [];
  for (const [nameLocal2, valueLocal2] of Object.entries(vocabulario) as Array<[string, unknown]>) {
    if (typeof valueLocal2 === "object" && valueLocal2 !== null && !Array.isArray(valueLocal2)) {
      maps.push([nameLocal2, valueLocal2 as Record<string, unknown>]);
    }
  }
  return maps;
}

function labelsExported(): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const [, mapLocal] of mapsExported()) {
    for (const [keyLocal, content] of Object.entries(mapLocal)) {
      if (typeof content === "string") pairs.push([keyLocal, content]);
      else if (
        content !== null &&
        typeof content === "object" &&
        typeof (content as { rotulo?: unknown }).rotulo === "string"
      ) {
        pairs.push([keyLocal, (content as { rotulo: string }).rotulo]);
      }
    }
  }
  return pairs;
}

// ─── controles de vacuidade ──────────────────────────────────────────────

describe("measurement instrument is live", () => {
  it("every derivation returned values", () => {
    const derivations = {
      CAMPOS_NO_SCHEMA: FIELDS_IN_SCHEMA,
      OPERADORES_NO_SCHEMA: OPERATORS_IN_SCHEMA,
      COMBINADORES_NO_SCHEMA: COMBINATORS_IN_SCHEMA,
      ALVOS_NO_SCHEMA: TARGETS_IN_SCHEMA,
      RESULTADOS_NO_SCHEMA: SCHEMA_OUTCOMES,
      MODOS_DE_ESPERA_NO_SCHEMA: MODES_OF_WAIT_IN_SCHEMA,
      MODOS_DA_ACAO_NO_SCHEMA: MODES_FROM_ACTION_IN_SCHEMA,
      GATILHOS_NO_SCHEMA: TRIGGERS_IN_SCHEMA,
      SITUACOES_NO_TIPO: SITUATIONS_IN_TYPE,
      DESFECHOS_NO_TIPO: OUTCOMES_IN_TYPE,
    };
    for (const [nameLocal3, values] of Object.entries(derivations)) {
      expect(values.length, `${nameLocal3} veio vazio — extrator quebrado, não vocabulário completo`).toBeGreaterThan(0);
    }
  });

  it("type extractor matches an independent source from the same file", () => {
    const ofInFinal = SCHEMA_OUTCOMES.filter((r) => r !== "custom");
    expect(ofInFinal.length).toBeGreaterThan(0);
    for (const result of ofInFinal) {
      expect(OUTCOMES_IN_TYPE, `'${result}' sai do nó final mas não é EnrollmentOutcome`).toContain(result);
    }
  });
});



describe("every wire value has a translation", () => {
  const cases: Array<[string, string[], string[]]> = [
    ["campos da condição", FIELDS_IN_SCHEMA, Object.keys(CAMPOS_DA_CONDICAO)],
    ["combinadores", COMBINATORS_IN_SCHEMA, Object.keys(COMBINADORES)],
    ["alvos da classificação", TARGETS_IN_SCHEMA, Object.keys(ALVOS_DA_CLASSIFICACAO)],
    ["resultados do nó final", SCHEMA_OUTCOMES, Object.keys(RESULTADOS_DO_FIM)],
    ["modos de espera", MODES_OF_WAIT_IN_SCHEMA, Object.keys(MODOS_DE_ESPERA)],
    ["modos da ação", MODES_FROM_ACTION_IN_SCHEMA, Object.keys(MODOS_DA_ACAO)],
    ["tipos de gatilho", TRIGGERS_IN_SCHEMA, Object.keys(GATILHOS)],
    ["situações do acompanhamento", SITUATIONS_IN_TYPE, Object.keys(SITUACOES_DO_ACOMPANHAMENTO)],
    ["desfechos", OUTCOMES_IN_TYPE, Object.keys(DESFECHOS)],
    ["modos de ramificação", BRANCHING_IN_SCHEMA, Object.keys(MODOS_DE_RAMIFICACAO)],
    ["ramos reservados", [...RESERVED_BRANCH_IDS], Object.keys(RAMOS_RESERVADOS)],
  ];

  it.each(cases)("%s: dictionary exactly covers wire definitions", (_name, inWire, translated) => {


    expect([...translated].sort()).toEqual([...inWire].sort());
  });

  it("every field/operator pair has text, including retired options", () => {
    for (const fieldLocal2 of FIELDS_IN_SCHEMA as CampoDaCondicao[]) {
      for (const op of OPERATORS_IN_SCHEMA as OperadorDaCondicao[]) {
        const c = comparador(fieldLocal2, op);
        expect(c, `par sem tradução: ${fieldLocal2} + ${op}`).toBeDefined();
        expect(c.rotulo.trim().length).toBeGreaterThan(0);
        expect(fraseDaCondicao(fieldLocal2, op, "x").trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("every field offers at least one schema-known operator", () => {
    for (const fieldLocal3 of FIELDS_IN_SCHEMA as CampoDaCondicao[]) {
      const offered = comparadoresDoCampo(fieldLocal3);
      expect(offered.length, `campo '${fieldLocal3}' sem operador oferecido`).toBeGreaterThan(0);
      for (const { op } of offered) {
        expect(OPERATORS_IN_SCHEMA).toContain(op);
        expect(comparador(fieldLocal3, op).oferecido).toBe(true);
      }
    }
  });
});

describe("NEW vocabulary cannot enter unnoticed", () => {
  const ALL_THE_MAPS: Array<Record<string, unknown>> = [
    ...mapsExported().map(([, mapLocal2]) => mapLocal2),
    Object.fromEntries(OPERATORS_IN_SCHEMA.map((op) => [op, true])),
  ];


  const discovered = enumsDoFollowup();

  it("scan discovers known existing enums", () => {


    const allTheValues = new Set(discovered.flatMap((e) => e.valores));
    for (const known of ["lead_stage", "eq", "and", "last_reply", "converted", "per_check"]) {
      expect(allTheValues, `a varredura não achou '${known}' — walker cego`).toContain(known);
    }
  });

  it("every graph enum has dictionary coverage", () => {
    const discoveredLocal = discovered.filter(
      (e) => !ALL_THE_MAPS.some((mapLocal3) => e.valores.every((v) => v in mapLocal3)),
    );
    expect(
      discoveredLocal.map((e) => `${e.caminho} = [${e.valores.join(", ")}]`),
      "vocabulário de wire sem tradução — traduza ou explique por que não é de tela",
    ).toEqual([]);
  });
});

describe("translations never disguise raw values", () => {
  const labelsByValue: Array<[string, string]> = labelsExported();

  it("label collection covers every module map", () => {
    expect(labelsByValue.length).toBeGreaterThan(30);
    for (const expected of ["Stopped due to a failure", "One exit for each rule", "Converted", "Contact tag"]) {
      expect(
        labelsByValue.map(([, r]) => r),
        `'${expected}' não foi colhido — algum mapa ficou fora da varredura`,
      ).toContain(expected);
    }
  });


  it("no labels contain wire snake_case tokens", () => {
    const withUnderscore = labelsByValue.filter(([valueLocal3]) => valueLocal3.includes("_"));
    expect(withUnderscore.length, "nenhum valor com '_' para checar — o filtro parou de medir").toBeGreaterThan(0);
    for (const [valueLocal4, label] of withUnderscore) {
      expect(label.toLowerCase(), `rótulo de '${valueLocal4}' devolve o wire cru`).not.toContain(valueLocal4);
    }
  });

  it("no labels are empty", () => {
    for (const [valueLocal5, labelLocal] of labelsByValue) {
      expect(labelLocal.trim().length, `'${valueLocal5}' sem rótulo`).toBeGreaterThan(0);
    }
  });

  const COINCIDENCES_ACCEPTED = new Map([
    ["manual", "'Manual' é o português de manual, e é o texto que TriggerConfigControl já mostra e o e2e seleciona."],
    ["contains", "'Contains' is the natural English operator label and is also the wire value."],
  ]);

  it("no labels EQUAL wire values, even without underscores", () => {
    const everything: Array<[string, string]> = [
      ...labelsByValue,
      ...(FIELDS_IN_SCHEMA as CampoDaCondicao[]).flatMap((fieldLocal4) =>
        (OPERATORS_IN_SCHEMA as OperadorDaCondicao[]).map(
          (op) => [`${fieldLocal4}+${op}`, comparador(fieldLocal4, op).rotulo] as [string, string],
        ),
      ),
    ];
    const wire = new Set([...FIELDS_IN_SCHEMA, ...OPERATORS_IN_SCHEMA, ...COMBINATORS_IN_SCHEMA]);

    const raw = everything.filter(([, labelLocal2]) => {
      const r = labelLocal2.trim().toLowerCase();
      return wire.has(r) && !COINCIDENCES_ACCEPTED.has(r);
    });
    expect(raw.map(([where, labelLocal3]) => `${where} → "${labelLocal3}"`)).toEqual([]);
  });

  it("grace never appears in user-facing text", () => {
    const everythingLocal = [
      ...labelsByValue.map(([, r]) => r),
      ESPERA_PELA_RESPOSTA.rotulo,
      ESPERA_PELA_RESPOSTA.ajuda(),
      ...(FIELDS_IN_SCHEMA as CampoDaCondicao[]).flatMap((fieldLocal5) =>
        (OPERATORS_IN_SCHEMA as OperadorDaCondicao[]).flatMap((op) => {
          const c = comparador(fieldLocal5, op);
          return [c.rotulo, c.frase("x"), c.aviso ?? ""];
        }),
      ),
    ];
    for (const textLocal of everythingLocal) expect(textLocal).not.toMatch(/grace/i);
  });
});



describe("tags represent membership, not equality", () => {
  it("tag eq means membership; neq means absence", () => {


    expect(comparador("tag", "eq").rotulo).toBe("has the tag");
    expect(comparador("tag", "neq").rotulo).toBe("doesn't have the tag");
    expect(fraseDaCondicao("tag", "eq", "vip")).toBe("The contact has the tag “vip”");
    expect(comparador("tag", "eq").rotulo).not.toMatch(/Equals/i);
  });

  it("tag contains matches eq semantics without duplicate selector entries", () => {
    expect(comparador("tag", "contains").frase("vip")).toBe(comparador("tag", "eq").frase("vip"));
    expect(comparadoresDoCampo("tag").map((o) => o.op)).toEqual(["eq", "neq"]);
  });

  it("impossible greater/less tag comparisons leave selector with warning", () => {
    for (const op of ["gte", "lte"] as const) {
      expect(comparador("tag", op).oferecido).toBe(false);
      expect(comparador("tag", op).aviso).toBeTruthy();
    }
  });
});

describe("branch prose in dossier records", () => {
  it("four reserved branches have prose; no_reply retains Queue wording", () => {
    expect(fraseDoRamo(NO_REPLY_BRANCH_ID)).toBe("when nobody replies");
    for (const branch of RESERVED_BRANCH_IDS) {
      expect(fraseDoRamo(branch), `ramo reservado '${branch}' sem frase`).toBeTruthy();
      expect(fraseDoRamo(branch) ?? "", `phrase for '${branch}' must not be the raw ID`).not.toBe(branch);
    }
  });

  it("AI classes and deal rules use DIFFERENT templates", () => {


    expect(fraseDaClasse("interessado")).toBe("when the AI classifies the reply as “interessado”");
    expect(fraseDaRegraNomeada("Cliente VIP")).toBe("when the rule “Cliente VIP” holds");
    expect(fraseDaClasse("x")).not.toBe(fraseDaRegraNomeada("x"));
  });

  it("an unnamed rule becomes the full condition, with lowercase continuation", () => {
    expect(fraseDaRegraSemNome("tag", "eq", "vip")).toBe("when the contact has the tag “vip”");
    expect(fraseDaRegraSemNome("steps_taken", "gte", 3)).toBe("when the flow has taken at least 3 steps");
  });

  it("fraseDoRamo returns null for unreserved branches", () => {


    expect(fraseDoRamo("br_7f3a")).toBeNull();
    expect(fraseDoRamo(NO_REPLY_BRANCH_ID)).toBe("when nobody replies");
  });

  it("both records express same meaning in distinct noncopied tones", () => {
    for (const branchLocal of RESERVED_BRANCH_IDS) {
      expect(RAMOS_RESERVADOS[branchLocal].length, `chip de '${branchLocal}' vazio`).toBeGreaterThan(0);
      expect(RAMOS_RESERVADOS_EM_FRASE[branchLocal].length, `frase de '${branchLocal}' vazia`).toBeGreaterThan(0);
    }


    const equal = RESERVED_BRANCH_IDS.filter((r) => RAMOS_RESERVADOS[r] === RAMOS_RESERVADOS_EM_FRASE[r]);
    expect(equal.length, `${equal.join(", ")} têm chip e frase idênticos — sobra um registro`).toBeLessThan(
      RESERVED_BRANCH_IDS.length,
    );
  });
});

describe("rules display selected values, never identifiers", () => {
  const ID_FROM_STAGE = "0b3c6a3e-8a1f-4a51-9d0e-3f2b7c9d1e22";
  const names = { etapa: (id: string) => (id === ID_FROM_STAGE ? "Paid · Sales" : null) };

  it("id-stored stages display names with pipeline", () => {


    expect(fraseDaCondicao("lead_stage", "eq", ID_FROM_STAGE, names)).toBe("The lead is in stage “Paid · Sales”");
    expect(fraseDaRegraSemNome("lead_stage", "neq", ID_FROM_STAGE, names)).toBe(
      "when the lead isn't in stage “Paid · Sales”",
    );
  });

  it("legacy nonstage-id values retain original text", () => {
    expect(fraseDaCondicao("lead_stage", "eq", "Paid", names)).toBe("The lead is in stage “Paid”");
  });

  it("unresolved stage ids never reach UI", () => {


    const OTHER_ID = "1b2c3d4e-5f60-4a7b-8c9d-0e1f2a3b4c5d";
    expect(fraseDaCondicao("lead_stage", "eq", OTHER_ID, names)).toBe("The lead is in stage (not found)");
    expect(fraseDaCondicao("lead_stage", "neq", ID_FROM_STAGE)).toBe("The lead isn't in stage (not found)");
  });

  it("stage-name resolution applies only to stage field", () => {
    const everythingBecomesName = { etapa: () => "MUST NOT APPEAR" };
    expect(fraseDaCondicao("tag", "eq", "vip", everythingBecomesName)).toBe("The contact has the tag “vip”");
    expect(fraseDaCondicao("last_outcome", "eq", "x", everythingBecomesName)).toBe("The previous step's outcome was “x”");
  });

  it("valueless rules request completion rather than empty quotes", () => {

    expect(fraseDaCondicao("lead_stage", "eq", "")).toBe("The lead is in stage (to be filled in)");
    expect(fraseDaCondicao("tag", "eq", "  ")).toBe("The contact has the tag (to be filled in)");
    expect(fraseDaCondicao("steps_taken", "gte", "")).toBe("The flow has taken at least (to be filled in) steps");
    expect(fraseDaCondicao("lead_stage", "eq", "", names)).toBe("The lead is in stage (to be filled in)");
  });
});

describe("old Grace becomes a question explaining consequences", () => {
  it("declared minimum exactly matches schema floor", () => {
    const base = { classes: ["x"], target: "last_reply" as const };
    const floor = ESPERA_PELA_RESPOSTA.minimoMinutos * 60_000;
    expect(aiClassifyConfigSchema.safeParse({ ...base, grace_timeout_ms: floor }).success).toBe(true);
    expect(aiClassifyConfigSchema.safeParse({ ...base, grace_timeout_ms: floor - 1 }).success).toBe(false);
  });

  it("help names the chosen path using displayed edge text", () => {
    const labelFromEdge = conditionLabel({ type: "class_match", value: "no_reply" });
    expect(ESPERA_PELA_RESPOSTA.ajuda()).toContain(labelFromEdge);
    expect(ESPERA_PELA_RESPOSTA.ajuda()).toContain(String(ESPERA_PELA_RESPOSTA.minimoMinutos));
  });

});

describe("labels under e2e contracts", () => {
  it("final node retains Convertido/Esgotado wording", () => {
    // tests/e2e/followup-journey.spec.ts escolhe a opção pelo nome e confere o
    // texto no card. Trocar a palavra sem trocar o spec quebra o e2e.
    expect(RESULTADOS_DO_FIM.converted).toBe("Converted");
    expect(RESULTADOS_DO_FIM.exhausted).toBe("Exhausted");
  });

  it("trigger retains Manual/Silêncio wording", () => {
    // tests/e2e/followup-builder.spec.ts seleciona as duas opções pelo nome exato.
    expect(GATILHOS.manual).toBe("Manual");
    expect(GATILHOS.silence).toBe("Silence");
  });
});

describe("outcomes use dossier-operator language (#2014)", () => {

  it("exhausted outcomes say Encerrado sem conversão while final nodes retain Esgotado", () => {
    expect(DESFECHOS.exhausted).toBe("Ended without conversion");
    expect(RESULTADOS_DO_FIM.exhausted).toBe("Exhausted");
  });
});

describe("opcoes()", () => {
  it("preserves map declaration order", () => {
    expect(opcoes(RESULTADOS_DO_FIM)).toEqual([
      { valor: "converted", rotulo: "Converted" },
      { valor: "exhausted", rotulo: "Exhausted" },
      { valor: "custom", rotulo: "Custom" },
    ]);
  });
});
