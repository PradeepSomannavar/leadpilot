import { describe, expect, it } from "vitest";

import { ehFalhaDoBanco } from "./falha-do-banco";

describe("ehFalhaDoBanco", () => {
  it("recognizes the measured issue: pg query_timeout without `code`", () => {
    expect(ehFalhaDoBanco(new Error("Query read timeout"))).toBe(true);
  });

  it("recognizes a dropped socket and saturated pooler", () => {
    expect(ehFalhaDoBanco(new Error("Connection terminated unexpectedly"))).toBe(true);
    expect(ehFalhaDoBanco(new Error("timeout exceeded when trying to connect"))).toBe(true);
    expect(ehFalhaDoBanco(new Error("sorry, too many clients already"))).toBe(true);
    expect(ehFalhaDoBanco(new Error("the database system is starting up"))).toBe(true);
  });

  it("recognizes an engine pool without an address: no database can answer", () => {
    expect(ehFalhaDoBanco(new Error("SUPABASE_DB_URL ausente — rascunho da IA indisponível"))).toBe(
      true,
    );
  });

  it("recognizes SQLSTATE for temporary inability to serve", () => {


    for (const code of ["08006", "08003", "40001", "40P01", "53300", "57014", "57P01", "58000"]) {
      expect(ehFalhaDoBanco(Object.assign(new Error("x"), { code }))).toBe(true);
    }
  });

  it("does NOT blame the database for data or integrity errors: the database answered", () => {
    for (const code of ["23505", "23514", "22001", "42P01", "P0001"]) {
      expect(ehFalhaDoBanco(Object.assign(new Error("x"), { code }))).toBe(false);
    }
  });

  it("does NOT blame the database for ambiguous network errors shared with providers", () => {
    for (const code of ["ECONNREFUSED", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN"]) {
      expect(
        ehFalhaDoBanco(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), { code })),
      ).toBe(false);
    }
    expect(ehFalhaDoBanco(new TypeError("fetch failed"))).toBe(false);
  });

  it("does NOT blame the database just because the message mentions timeout", () => {
    expect(ehFalhaDoBanco(new Error("request timed out after 30000ms"))).toBe(false);
    expect(
      ehFalhaDoBanco(
        Object.assign(new Error("401 Unauthorized: invalid api key"), { statusCode: 401 }),
      ),
    ).toBe(false);
    expect(ehFalhaDoBanco(new Error("modelo não habilitado para a org (enabled_models): x"))).toBe(
      false,
    );
  });

  it("undefined does not accuse: without a message or error, returns `false`", () => {
    expect(ehFalhaDoBanco(undefined)).toBe(false);
    expect(ehFalhaDoBanco(null)).toBe(false);
    expect(ehFalhaDoBanco(new Error(""))).toBe(false);
    expect(ehFalhaDoBanco({})).toBe(false);
  });
});
