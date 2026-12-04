import { describe, expect, it } from "vitest";

import { precisaSemear, resolver, type EstadoDaLinha } from "./config-resolve";

const ofDatabase = (value: string | null, seededOfEnv: boolean): EstadoDaLinha => ({
  valor: value,
  semeadoDoEnv: seededOfEnv,
});

describe("resolver — database versus .env precedence", () => {
  it("without database row, .env answers", () => {
    expect(resolver(null, "sk-do-env")).toEqual({ valor: "sk-do-env", fonte: "ambiente" });
  });

  it("with database row, database overrides .env", () => {
    expect(resolver(ofDatabase("sk-da-tela", false), "sk-do-env")).toEqual({
      valor: "sk-da-tela",
      fonte: "banco",
    });
  });

  it("without row or .env, response is absent, never an empty string", () => {
    expect(resolver(null, null)).toEqual({ valor: null, fonte: "ausente" });
    expect(resolver(null, "")).toEqual({ valor: null, fonte: "ausente" });
    expect(resolver(null, "   ")).toEqual({ valor: null, fonte: "ausente" });
  });

  it("intentionally cleared row (null value) does not resurrect .env on read", () => {


    expect(resolver(ofDatabase(null, false), "sk-do-env")).toEqual({
      valor: null,
      fonte: "banco",
    });
  });
});

describe("precisaSemear — .env promotes but never undoes human choice", () => {
  it("nothing in .env: no seeding", () => {
    expect(precisaSemear(null, null)).toBe("nao");
    expect(precisaSemear(null, "  ")).toBe("nao");
  });

  it("missing row with .env: inserts", () => {
    expect(precisaSemear(null, "sk-do-env")).toBe("inserir");
  });

  it("PERSON-written row is never reseeded even with changed .env", () => {
    expect(precisaSemear(ofDatabase("sk-da-tela", false), "sk-do-env")).toBe("nao");
  });

  it("person-written then emptied row stays protected", () => {


    expect(precisaSemear(ofDatabase(null, false), "sk-do-env")).toBe("nao");
  });

  it(".env-seeded row follows .env changes", () => {
    expect(precisaSemear(ofDatabase("sk-antiga", true), "sk-nova")).toBe("atualizar");
  });

  it(".env-seeded row with unchanged value does not write unnecessarily", () => {
    expect(precisaSemear(ofDatabase("sk-igual", true), "sk-igual")).toBe("nao");
  });

  it("cleared .env does not erase seeded data", () => {
    expect(precisaSemear(ofDatabase("sk-antiga", true), null)).toBe("nao");
  });
});
