import { describe, expect, it } from "vitest";

import { isRespondiPayload, mapRespondiPayload } from "@/lib/webhooks/respondi";


function payload(answers: Record<string, string>) {
  const p = {
    form: { id: "f1", title: "Formulário" },
    respondent: { respondent_id: "r1", answers },
  };


  expect(isRespondiPayload(p), "o payload de teste deixou de ser reconhecido").toBe(true);
  return p as Parameters<typeof mapRespondiPayload>[0];
}

function keysOfSlug(m: { custom_fields?: Record<string, unknown> }): string[] {
  return Object.keys(m.custom_fields ?? {}).filter((k) => k.startsWith("respondi_q_"));
}

const PREFIX = "Qual e a sua expectativa de investimento para este imovel no";

describe("Long question doesn't disappear due to slug collision", () => {
  it("two questions with the same first 60 characters generate DIFFERENT keys", () => {
    const m = mapRespondiPayload(
      payload({
        [`${PREFIX} bairro Centro`]: "R$ 300 mil",
        [`${PREFIX} bairro Jardins`]: "R$ 900 mil",
      }),
    );
    const keys = keysOfSlug(m);
    expect(keys, "as duas perguntas colidiram numa chave só").toHaveLength(2);
    const values = keys.map((k) => m.custom_fields?.[k]);
    expect(new Set(values).size, "uma resposta sobrescreveu a outra").toBe(2);
  });

  it("the threshold: diverging at character 61 still produces two keys", () => {


    const base = "a".repeat(60);
    const m = mapRespondiPayload(payload({ [`${base}X`]: "um", [`${base}Y`]: "dois" }));
    expect(keysOfSlug(m)).toHaveLength(2);
  });

  it("CONTROL: SHORT question keeps the slug clean, without suffix", () => {


    const m = mapRespondiPayload(payload({ "Qual seu orçamento?": "R$ 500 mil" }));
    expect(keysOfSlug(m)).toEqual(["respondi_q_qual_seu_orcamento"]);
  });

  it("CONTROL: the response value arrives in full", () => {
    const m = mapRespondiPayload(payload({ "Observações do cliente": "quer mudar em janeiro" }));
    expect(m.custom_fields?.respondi_q_observacoes_do_cliente).toBe("quer mudar em janeiro");
  });
});
