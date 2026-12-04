import { describe, expect, it } from "vitest";

import {
  gerarHtmlDoFormulario,
  normalizarCamposNumericos,
  normalizarMoedaBRLDeFormulario,
  normalizarNumeroDeFormulario,
  webhookFormFieldsSchema,
} from "@/lib/webhooks/formulario";

describe("Numeric webhook form fields", () => {
  it("Schema accepts number and currency types", () => {
    expect(
      webhookFormFieldsSchema.safeParse([
        { key: "quantidade", label: "Quantity", type: "number", required: false },
        { key: "faturamento", label: "Revenue", type: "currency", required: false },
      ]).success,
    ).toBe(true);
  });

  it("Generates numeric input without text and BRL currency input with decimal keyboard", () => {
    const html = gerarHtmlDoFormulario(
      "https://crm.example/api/v1/webhooks/in/token",
      [
        { key: "quantidade", label: "Quantity", type: "number", required: true },
        { key: "faturamento", label: "Revenue", type: "currency", required: false },
      ],
      { nome: "Name", telefone: "Phone", email: "Email", enviar: "Send", selecione: "Selecione" },
    );
    expect(html).toContain('name="quantidade" type="text" inputmode="decimal" pattern="[0-9]+([.][0-9]+)?"');
    expect(html).toContain('data-form-number="true" required');
    expect(html).toContain('name="faturamento" type="text" inputmode="decimal"');
    expect(html).toContain("currency: 'BRL'");
  });

  it.each([
    ["1,5", "1.5"],
    ["3.25", "3.25"],
    ["12abc", "12"],
  ])("Generated numeric HTML reads decimal commas: %s becomes %s", (typed, sent) => {
    const html = gerarHtmlDoFormulario(
      "https://crm.example/api/v1/webhooks/in/token",
      [{ key: "quantidade", label: "Quantity", type: "number", required: false }],
      { nome: "Name", telefone: "Phone", email: "Email", enviar: "Send", selecione: "Selecione" },
    );
    const filter = /numbers\.forEach\(\(input\) => input\.addEventListener\('input', \(\) => \{ (.*?) \}\)\);/.exec(html)?.[1];
    expect(filter, "o HTML gerado não instala filtro no campo número").toBeTruthy();
    const input = { value: typed };
    new Function("input", filter as string)(input);
    expect(input.value).toBe(sent);
  });

  it.each([
    ["42", { ok: true, value: 42 }],
    ["3.5", { ok: true, value: 3.5 }],
    ["12abc", { ok: false }],
    ["1,5", { ok: false }],
  ])("Validates simple number %s", (input, expected) => {
    expect(normalizarNumeroDeFormulario(input)).toEqual(expected);
  });

  it.each([
    ["R$ 1.250,00", { ok: true, value: 1250 }],
    ["10.000,50", { ok: true, value: 10000.5 }],
    ["1250", { ok: true, value: 1250 }],
    ["R$ 1.2x0,00", { ok: false }],
  ])("Normalizes BRL currency %s", (input, expected) => {
    expect(normalizarMoedaBRLDeFormulario(input)).toEqual(expected);
  });

  it("Normalizes typed fields by key and rejects letters", () => {
    const fields = [
      { key: "quantidade", label: "Quantity", type: "number" as const, required: false },
      { key: "faturamento", label: "Revenue", type: "currency" as const, required: false },
    ];
    expect(normalizarCamposNumericos({ quantidade: "12", faturamento: "R$ 1.250,00" }, fields)).toEqual({
      values: { quantidade: 12, faturamento: 1250 },
      invalidKeys: [],
    });
    expect(normalizarCamposNumericos({ quantidade: "12x" }, fields)).toEqual({
      values: {},
      invalidKeys: ["quantidade"],
    });
  });
});
