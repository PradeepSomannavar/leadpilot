import { describe, expect, it } from "vitest";

import {
  isTemplateSuitableForReminder,
  reminderTemplateValues,
  reminderFilledVariables,
  type ReminderTemplate,
} from "./reminder-by-template";

const template = (body: string, extra: Partial<ReminderTemplate> = {}): ReminderTemplate => ({
  id: "m1",
  name: "lembrete_da_consulta",
  language: "pt_BR",
  status: "APPROVED",
  channel_session_id: "oficial",
  parameter_format: "POSITIONAL",
  components: [{ type: "BODY", text: body }],
  ...extra,
});

const pieces = {
  primeiro_nome: "Ana",
  quando: "quinta-feira, 30/10 às 15:00",
  titulo: "Consulta de retorno",
  endereco: "",
};

describe("template-based reminder values", () => {
  it("fills by position: name, day, and time", () => {
    expect(reminderTemplateValues(template("Oi {{1}}, sua consulta: {{2}}."), pieces)).toEqual({
      valores: { "1": "Ana", "2": "quinta-feira, 30/10 às 15:00" },
      texto: "Oi Ana, sua consulta: quinta-feira, 30/10 às 15:00.",
    });
  });

  it("a template without variables sends unchanged", () => {
    expect(reminderTemplateValues(template("Lembrete da sua consulta."), pieces)).toEqual({
      valores: {},
      texto: "Lembrete da sua consulta.",
    });
  });

  it("the same repeated variable uses the same value", () => {
    expect(reminderTemplateValues(template("{{1}}, {{1}}!"), pieces)?.texto).toBe("Ana, Ana!");
  });

  it("an empty value required by the template is unsuitable (the platform rejects empty parameters)", () => {
    expect(reminderTemplateValues(template("{{1}} {{2}} {{3}} {{4}}"), pieces)).toBeNull();
    expect(
      reminderTemplateValues(template("{{1}} {{2}} {{3}} {{4}}"), { ...pieces, endereco: "Rua A, 10" })?.valores,
    ).toEqual({ "1": "Ana", "2": "quinta-feira, 30/10 às 15:00", "3": "Consulta de retorno", "4": "Rua A, 10" });
  });

  it("newlines and tabs in title and address become spaces (the platform rejects the parameter)", () => {
    expect(
      reminderTemplateValues(template("{{1}} {{2}} {{3}} {{4}}"), {
        ...pieces,
        titulo: "Consulta\nde\tretorno",
        endereco: "Rua A, 10\r\nSala 3\t\t     fundos",
      })?.valores,
    ).toEqual({
      "1": "Ana",
      "2": "quinta-feira, 30/10 às 15:00",
      "3": "Consulta de retorno",
      "4": "Rua A, 10 Sala 3 fundos",
    });
  });
});

describe("templates the reminder cannot fill", () => {
  it.each<[string, ReminderTemplate]>([
    ["buraco na numeração", template("Oi {{1}}, {{3}}")],
    ["mais variáveis do que a ordem cobre", template("{{1}} {{2}} {{3}} {{4}} {{5}}")],
    ["variável nomeada", template("Oi {{nome_do_cliente}}", { parameter_format: "NAMED" })],
    [
      "mídia no cabeçalho",
      template("Oi {{1}}", {
        components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "Oi {{1}}" }],
      }),
    ],
    [
      "sufixo de link no botão",
      template("Oi {{1}}", {
        components: [
          { type: "BODY", text: "Oi {{1}}" },
          { type: "BUTTONS", buttons: [{ type: "URL", text: "View", url: "https://exemplo.test/{{1}}" }] },
        ],
      }),
    ],
    ["sem corpo de texto", template("", { components: [{ type: "HEADER", format: "TEXT", text: "Lembrete" }] })],
    [
      "variável no cabeçalho de texto",
      template("Oi", { components: [{ type: "HEADER", format: "TEXT", text: "Olá {{1}}" }, { type: "BODY", text: "Oi" }] }),
    ],
  ])("%s: unsuitable", (_case, m) => {
    expect(reminderFilledVariables(m)).toBeNull();
    expect(reminderTemplateValues(m, { ...pieces, endereco: "Rua A, 10" })).toBeNull();
    expect(isTemplateSuitableForReminder(m)).toBe(false);
  });

  it("a named template WITHOUT variables is suitable — no parameter name is needed", () => {
    expect(reminderFilledVariables(template("Lembrete da sua consulta.", { parameter_format: "NAMED" }))).toBe(0);
  });

  it("only an approved template is offered", () => {
    expect(isTemplateSuitableForReminder(template("Oi {{1}}"))).toBe(true);
    expect(isTemplateSuitableForReminder(template("Oi {{1}}", { status: "PENDING" }))).toBe(false);
    expect(isTemplateSuitableForReminder(template("Oi {{1}}", { status: "PAUSED" }))).toBe(false);
  });
});
