import { describe, expect, it } from "vitest";

import { montarBriefingDaPassagem } from "@/lib/escalacao/briefing-da-passagem";
import { camposDoCardParaResumo, camposMarcadosNoResumo } from "@/lib/leads/campos-do-resumo-da-passagem";


function pipeline(options: {
  consumo?: boolean;
  valor?: boolean;
  observacao?: boolean;
}): Record<string, unknown> {
  return {
    fields: [
      {
        key: "consumo_kwh",
        label: "Consumo (kWh)",
        type: "number",
        ...(options.consumo === true ? { mostrar_no_resumo_da_passagem: true } : {}),
      },
      {
        key: "valor_da_conta",
        label: "Valor da conta",
        type: "currency",
        ...(options.valor === true ? { mostrar_no_resumo_da_passagem: true } : {}),
      },
      {
        key: "observacao",
        label: "Note",
        type: "text",
        ...(options.observacao === true ? { mostrar_no_resumo_da_passagem: true } : {}),
      },
    ],
  };
}

const CHECKPOINT = {
  commitments: ["enviar a fatura revisada"],
  objections: [],
  next_action: "confirmar a leitura do relógio",
  rolling_summary: "O cliente pediu revisão da conta de luz.",
};

const PENDING = ["a conta veio muito alta, quero falar com alguém"];


function summaryOfToday(): string {
  return montarBriefingDaPassagem({
    checkpoint: CHECKPOINT,
    pendentesDoCliente: PENDING,
    motivo: { codigo: "requested_human" },
  }).body;
}


function summaryWithFields(fieldsLocal: Record<string, string>): string {
  return montarBriefingDaPassagem({
    checkpoint: CHECKPOINT,
    pendentesDoCliente: PENDING,
    motivo: { codigo: "requested_human" },
    camposColetados: fieldsLocal,
  }).body;
}

describe("(a) off by default: today's byte-by-byte summary", () => {
  it("field without the key — the jsonb of every existing installation — does not enter", () => {
    const fieldsLocal = camposDoCardParaResumo(pipeline({}), { consumo_kwh: 320, valor_da_conta: 189.9 });
    expect(fieldsLocal).toEqual({});


    expect(summaryWithFields(fieldsLocal)).toBe(summaryOfToday());
  });

  it("explicit key `false` also doesn't fit", () => {
    const settings = {
      fields: [
        { key: "consumo_kwh", label: "Consumo (kWh)", type: "number", mostrar_no_resumo_da_passagem: false },
      ],
    };
    expect(camposDoCardParaResumo(settings, { consumo_kwh: 320 })).toEqual({});
    expect(summaryWithFields(camposDoCardParaResumo(settings, { consumo_kwh: 320 }))).toBe(summaryOfToday());
  });

  it("old funnel (null settings, fields that are not lists) does not explode", () => {
    expect(camposDoCardParaResumo(null, { consumo_kwh: 320 })).toEqual({});
    expect(camposDoCardParaResumo({ fields: "lixo" }, { consumo_kwh: 320 })).toEqual({});
    expect(camposDoCardParaResumo({ fields: [{ key: "", label: "", type: "nada" }] }, {})).toEqual({});
  });
});

describe("(b) on: appears with the LABEL and card value", () => {
  it("number enters with the label, never with the raw key", () => {
    const fieldsLocal = camposDoCardParaResumo(pipeline({ consumo: true }), { consumo_kwh: 320 });
    expect(fieldsLocal).toEqual({ "Consumo (kWh)": "320" });

    const body = summaryWithFields(fieldsLocal);
    expect(body).toContain("• Consumo (kWh): 320");
    expect(body).not.toContain("consumo_kwh");
  });

  it("ORGANIZATION currency formats the value, as the card shows", () => {
    const fieldsLocal = camposDoCardParaResumo(pipeline({ valor: true }), { valor_da_conta: 189.9 }, { moeda: "BRL" });
    expect(Object.keys(fieldsLocal)).toEqual(["Valor da conta"]);
    expect(fieldsLocal["Valor da conta"]).toMatch(/R\$\s*189,90/);
  });

  it("list shows the option LABEL, not the canonical value", () => {
    const settings = {
      fields: [
        {
          key: "tarifa",
          label: "Tarifa",
          type: "select",
          options: [
            { value: "branca", label: "Tarifa branca" },
            { value: "convencional", label: "Convencional" },
          ],
          mostrar_no_resumo_da_passagem: true,
        },
      ],
    };
    expect(camposDoCardParaResumo(settings, { tarifa: "branca" })).toEqual({ Tarifa: "Tarifa branca" });
    expect(
      camposDoCardParaResumo({ fields: [{ ...settings.fields[0], type: "multiselect" }] }, {
        tarifa: ["branca", "convencional"],
      }),
    ).toEqual({ Tarifa: "Tarifa branca, Convencional" });
  });

  it("boolean comes out in word, as in the review screen", () => {
    const settings = {
      fields: [{ key: "titular", label: "É o titular?", type: "boolean", mostrar_no_resumo_da_passagem: true }],
    };
    expect(camposDoCardParaResumo(settings, { titular: true })).toEqual({ "É o titular?": "Yes" });
  });

  it("only the MARKED field enters: the off field does not become a line", () => {
    const fieldsLocal = camposDoCardParaResumo(pipeline({ consumo: true }), {
      consumo_kwh: 320,
      valor_da_conta: 189.9,
      observacao: "portão aberto",
    });
    expect(Object.keys(fieldsLocal)).toEqual(["Consumo (kWh)"]);
  });
});

describe("(c) marked and WITHOUT value: does not appear", () => {
  it("missing, null, blank and empty list do not see '—'", () => {
    const settings = pipeline({ consumo: true, valor: true, observacao: true });
    for (const customFields of [
      {},
      { consumo_kwh: null, valor_da_conta: undefined, observacao: "   " },
      { consumo_kwh: [], valor_da_conta: [], observacao: [] },
    ]) {
      const fieldsLocal = camposDoCardParaResumo(settings, customFields);
      expect(fieldsLocal).toEqual({});
      expect(summaryWithFields(fieldsLocal)).toBe(summaryOfToday());
    }
  });

  it("object (jsonb which is neither a scalar nor a list) does not become [object Object]", () => {
    const settings = pipeline({ observacao: true });
    expect(camposDoCardParaResumo(settings, { observacao: { a: 1 } })).toEqual({});
  });
});

describe("(e) block ceiling: more marked than the limit does not burst", () => {
  it("12 fields in the summary, the 13th out - today's ceiling dictates", () => {
    const fields = Array.from({ length: 15 }, (_, i) => ({
      key: `campo_${i + 1}`,
      label: `Campo ${i + 1}`,
      type: "text",
      mostrar_no_resumo_da_passagem: true,
    }));
    const customFields = Object.fromEntries(fields.map((f, i) => [f.key, `valor ${i + 1}`]));

    const fieldsLocal = camposDoCardParaResumo({ fields }, customFields);

    expect(Object.keys(fieldsLocal)).toHaveLength(15);

    const body = summaryWithFields(fieldsLocal);
    const rows = body.split("\n").filter((l) => l.startsWith("• "));
    expect(rows).toHaveLength(12);
    expect(body).toContain("• Campo 12: valor 12");
    expect(body).not.toContain("Campo 13");
  });
});

describe("what does NOT enter by definition", () => {
  it("scope field CONTACT has no value on the card and is not offered", () => {
    const settings = {
      fields: [
        {
          key: "cpf",
          label: "CPF",
          type: "text",
          escopo: "contato",
          mostrar_no_resumo_da_passagem: true,
        },
      ],
    };
    expect(camposMarcadosNoResumo(settings)).toEqual([]);
    expect(camposDoCardParaResumo(settings, { cpf: "000" })).toEqual({});
  });

  it("FILE field lives in another table and does not enter", () => {
    const settings = {
      fields: [{ key: "conta_pdf", label: "Conta (PDF)", type: "file", mostrar_no_resumo_da_passagem: true }],
    };
    expect(camposDoCardParaResumo(settings, { conta_pdf: "abc" })).toEqual({});
  });
});
