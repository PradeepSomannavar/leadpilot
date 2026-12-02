import { describe, expect, it } from "vitest";

import { STATUS_VIVOS } from "@/lib/followup/inscricao-viva";
import { createSupabaseSilenceSweepDb } from "@/lib/followup/silence-sweep";

import {
  CAMPOS_DO_CONTATO,
  CONDICOES_DO_CONTATO,
  conditionsSchema,
  DIAS_MAXIMOS_DA_AGENDA,
  lerValorDeHorario,
  montarValorDeHorario,
  usaFatosDoContato,
  valorPadraoDoCampo,
  validarCondicaoDoContato,
  RECUSAS_DA_CONDICAO_DO_CONTATO,
} from "./conditions";
import { carregarFatosDoContato, LIMITE_DE_HORARIOS, STATUS_MARCADOS } from "./fatos-do-contato";

type Call = { metodo: string; args: unknown[] };
type Query = { tabela: string; chamadas: Call[] };

function fakeAdmin(
  responses: {
    followup_enrollments?: unknown[];
    calendar_appointments?: unknown[];
    erro?: string;
  } = {},
) {
  const queries: Query[] = [];
  const from = (table: string) => {
    const record: Query = { tabela: table, chamadas: [] };
    queries.push(record);
    const chain: Record<string, unknown> = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (valueLocal: unknown) => unknown) =>
              resolve(
                responses.erro
                  ? { data: null, error: { message: responses.erro } }
                  : {
                      data: (responses as Record<string, unknown[] | undefined>)[table] ?? [],
                      error: null,
                    },
              );
          }
          return (...args: unknown[]) => {
            record.chamadas.push({ metodo: String(prop), args });
            return chain;
          };
        },
      },
    );
    return chain;
  };
  return { admin: { from } as never, consultas: queries };
}

const now = new Date("2026-11-02T12:00:00.000Z");

describe("carregarFatosDoContato — contact read", () => {
  it("asks follow-up EXACTLY what the silence scan and unique index require", async () => {
    const ofCondition = fakeAdmin({ followup_enrollments: [{ contact_id: "c-1" }] });
    const ofScan = fakeAdmin({ followup_enrollments: [{ contact_id: "c-1" }] });

    const facts = await carregarFatosDoContato(ofCondition.admin, "org-1", "c-1", { agora: now });
    await createSupabaseSilenceSweepDb(ofScan.admin).loadContatosComInscricaoViva("org-1", [
      "c-1",
    ]);

    const questionsOfCondition = ofCondition.consultas.filter(
      (c) => c.tabela === "followup_enrollments",
    );
    const questionsOfScan = ofScan.consultas.filter(
      (c) => c.tabela === "followup_enrollments",
    );


    expect(questionsOfCondition).toHaveLength(1);
    expect(questionsOfScan).toHaveLength(1);
    expect(questionsOfCondition[0]!.chamadas).toEqual(questionsOfScan[0]!.chamadas);

    const calls = questionsOfCondition[0]!.chamadas;
    expect(questionsOfCondition[0]!.tabela).toBe("followup_enrollments");
    expect(calls[0]).toEqual({ metodo: "select", args: ["contact_id"] });
    expect(calls).toContainEqual({ metodo: "eq", args: ["organization_id", "org-1"] });


    expect(calls).toContainEqual({ metodo: "in", args: ["status", [...STATUS_VIVOS]] });
    expect(calls).toContainEqual({ metodo: "in", args: ["contact_id", ["c-1"]] });

    expect(calls.some((c) => c.args[0] === "pointer_id")).toBe(false);

    expect(facts.inscricao_viva).toBe(true);
  });

  it("empty tables do not block the engine: return no enrollment and no appointments", async () => {
    const { admin, consultas: queries } = fakeAdmin();

    const facts = await carregarFatosDoContato(admin, "org-1", "c-1", { agora: now });

    expect(facts).toEqual({ agora: now.toISOString(), inscricao_viva: false, horarios: [] });

    expect(queries).toHaveLength(2);
  });

  it("calendar reads only valid future appointments from now, within the row limit", async () => {
    const { admin, consultas: queries } = fakeAdmin({
      calendar_appointments: [
        {
          starts_at: "2026-11-05T09:00:00.000Z",
          calendar_event_types: { name: "Maintenance" },
        },
      ],
    });

    const facts = await carregarFatosDoContato(admin, "org-1", "c-1", { agora: now });

    const ofCalendar = queries.filter((c) => c.tabela === "calendar_appointments");
    expect(ofCalendar).toHaveLength(1);
    const calls = ofCalendar[0]!.chamadas;
    expect(calls).toContainEqual({ metodo: "eq", args: ["organization_id", "org-1"] });
    expect(calls).toContainEqual({ metodo: "eq", args: ["contact_id", "c-1"] });

    expect(calls).toContainEqual({ metodo: "in", args: ["status", [...STATUS_MARCADOS]] });
    expect(calls).toContainEqual({ metodo: "gte", args: ["starts_at", now.toISOString()] });
    expect(calls).toContainEqual({ metodo: "limit", args: [LIMITE_DE_HORARIOS] });

    expect(facts.horarios).toEqual([{ starts_at: "2026-11-05T09:00:00.000Z", tipo: "Maintenance" }]);
  });

  it("failed reads become UNMEASURED facts (null), never absence", async () => {
    const { admin } = fakeAdmin({ erro: "relation does not exist" });

    const facts = await carregarFatosDoContato(admin, "org-1", "c-1", { agora: now });

    expect(facts.inscricao_viva).toBeNull();
    expect(facts.horarios).toBeNull();
  });
});

describe("contact conditions in editor vocabulary and API boundary", () => {
  it("both have Portuguese labels and yes/no values", () => {
    expect(CONDICOES_DO_CONTATO.map((c) => c.label)).toEqual([
      "Contact has a live follow-up",
      "Contact has an appointment booked",
    ]);
    expect(CONDICOES_DO_CONTATO.map((c) => c.value)).toEqual([
      CAMPOS_DO_CONTATO.followUpVivo,
      CAMPOS_DO_CONTATO.horarioMarcado,
    ]);
    expect(CONDICOES_DO_CONTATO.every((c) => c.kind === "sim_nao" && c.op === "eq")).toBe(true);
  });

  it("the boundary rejects values the engine cannot understand with corrective instructions", () => {
    const row = (field: string, value: string, op = "eq") => ({ field, op, value });

    expect(conditionsSchema.safeParse([row(CAMPOS_DO_CONTATO.followUpVivo, "sim")]).success).toBe(
      true,
    );
    expect(
      conditionsSchema.safeParse([row(CAMPOS_DO_CONTATO.followUpVivo, "talvez")]).success,
    ).toBe(false);
    expect(
      conditionsSchema.safeParse([row(CAMPOS_DO_CONTATO.horarioMarcado, "sim|7")]).success,
    ).toBe(true);
    expect(
      conditionsSchema.safeParse([row(CAMPOS_DO_CONTATO.horarioMarcado, "sim|7|Manutenção")])
        .success,
    ).toBe(true);
    expect(
      conditionsSchema.safeParse([row(CAMPOS_DO_CONTATO.horarioMarcado, "sim|999")]).success,
    ).toBe(false);

    const refusal = conditionsSchema.safeParse([row(CAMPOS_DO_CONTATO.horarioMarcado, "sim|999")]);
    expect(refusal.success ? null : refusal.error.issues[0]?.message).toBe(
      RECUSAS_DA_CONDICAO_DO_CONTATO.diasForaDaFaixa,
    );
    const refusalOfOperator = validarCondicaoDoContato({
      field: CAMPOS_DO_CONTATO.followUpVivo,
      op: "contains",
      value: "sim",
    });
    expect(refusalOfOperator).toBe(RECUSAS_DA_CONDICAO_DO_CONTATO.operador);
  });

  it("reading and building appointment values follow the same path", () => {
    expect(lerValorDeHorario("sim|7|Manutenção")).toEqual({
      resposta: "sim",
      dias: 7,
      tipo: "Manutenção",
    });
    expect(montarValorDeHorario({ resposta: "sim", dias: 7, tipo: "Manutenção" })).toBe(
      "sim|7|Manutenção",
    );
    expect(montarValorDeHorario({ resposta: "nao", dias: null, tipo: null })).toBe("nao");
    expect(montarValorDeHorario({ resposta: "sim", dias: null, tipo: "Consultation" })).toBe(
      "sim||Consultation",
    );
  });

  it("every editor-stored value round-trips unchanged; type may contain `|` (#3821)", () => {
    const responses = ["sim", "nao"] as const;
    const deadlines = [null, 1, 7, DIAS_MAXIMOS_DA_AGENDA];
    const types = [
      null,
      "Maintenance",
      "Corte (masculino), barba - 30min",
      "Corte|Barba",
      "A | B",
      "|começa com barra",
      "termina com barra|",
      "a||b",
    ];
    let combinations = 0;
    for (const response of responses) {
      for (const days of deadlines) {
        for (const type of types) {
          const rule = { resposta: response, dias: days, tipo: type };
          const stored = montarValorDeHorario(rule);
          expect(lerValorDeHorario(stored), stored).toEqual(rule);
          expect(
            validarCondicaoDoContato({
              field: CAMPOS_DO_CONTATO.horarioMarcado,
              op: "eq",
              value: stored,
            }),
            stored,
          ).toBeNull();
          expect(
            conditionsSchema.safeParse([
              { field: CAMPOS_DO_CONTATO.horarioMarcado, op: "eq", value: stored },
            ]).success,
            stored,
          ).toBe(true);

          expect(valorPadraoDoCampo(CAMPOS_DO_CONTATO.horarioMarcado, stored)).toBe(stored);
          combinations += 1;
        }
      }
    }

    expect(combinations).toBe(2 * 4 * 8);
  });

  it("old-format stored values read unchanged; invalid values remain rejected", () => {
    expect(lerValorDeHorario("sim")).toEqual({ resposta: "sim", dias: null, tipo: null });
    expect(lerValorDeHorario("nao")).toEqual({ resposta: "nao", dias: null, tipo: null });
    expect(lerValorDeHorario("sim|7")).toEqual({ resposta: "sim", dias: 7, tipo: null });
    expect(lerValorDeHorario("nao|7")).toEqual({ resposta: "nao", dias: 7, tipo: null });
    expect(lerValorDeHorario(" sim | 7 | Manutenção ")).toEqual({
      resposta: "sim",
      dias: 7,
      tipo: "Manutenção",
    });
    expect(lerValorDeHorario("sim||Consulta")).toEqual({
      resposta: "sim",
      dias: null,
      tipo: "Consulta",
    });
    for (const invalid of ["", "talvez", "|7", "sim|0", "sim|999", "sim|abc", "sim|7.5"]) {
      expect(lerValorDeHorario(invalid), invalid).toBeNull();
    }
  });

  it("the engine queries the database only when a matching rule uses these conditions", () => {
    expect(
      usaFatosDoContato([{ field: CAMPOS_DO_CONTATO.followUpVivo, op: "eq", value: "sim" }]),
    ).toBe(true);
    expect(
      usaFatosDoContato({
        any: [{ field: CAMPOS_DO_CONTATO.horarioMarcado, op: "eq", value: "sim" }],
      }),
    ).toBe(true);
    expect(usaFatosDoContato([{ field: "lead.title", op: "eq", value: "Bia" }])).toBe(false);
    expect(usaFatosDoContato([])).toBe(false);
  });

  it("newly selected editor rows already have boundary-valid values", () => {
    expect(valorPadraoDoCampo(CAMPOS_DO_CONTATO.followUpVivo, "")).toBe("sim");

    expect(valorPadraoDoCampo(CAMPOS_DO_CONTATO.horarioMarcado, "nao")).toBe("nao");
    expect(valorPadraoDoCampo("lead.title", "Bia")).toBeNull();
  });
});
