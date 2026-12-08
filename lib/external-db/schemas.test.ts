import { describe, expect, it } from "vitest";

import { FILTER_LIMIT, ROW_LIMIT, DEFAULT_GRID_LIMIT, RESPONSE_BYTE_LIMIT } from "./limites";
import { updateConnectionSchema, updateSourcesSchema, createConnectionSchema, leituraQuerySchema, TLS_MODES, engineDefaultPort } from "./schemas";

const VALID = {
  label: "Postgres do outro CRM",
  host: "db.exemplo.com",
  database_name: "outro_crm",
  username: "leitor",
  password: "segredo",
};

describe("criarConexaoSchema", () => {
  it("defaults port, TLS, enabled and read limits", () => {
    const r = createConnectionSchema.parse(VALID);
    expect(r.port).toBe(5432);
    expect(r.ssl_mode).toBe("require");
    expect(r.enabled).toBe(true);
    expect(r.max_rows).toBe(ROW_LIMIT.padrao);
    expect(r.max_filters).toBe(FILTER_LIMIT.padrao);
    expect(r.max_response_bytes).toBe(RESPONSE_BYTE_LIMIT.padrao);
  });

  it("accepts in-range limits and rejects out-of-range limits", () => {
    const r = createConnectionSchema.parse({ ...VALID, max_rows: 1500, max_filters: 60, max_response_bytes: 200000 });
    expect(r.max_rows).toBe(1500);
    expect(r.max_filters).toBe(60);
    expect(r.max_response_bytes).toBe(200000);

    expect(() => createConnectionSchema.parse({ ...VALID, max_rows: ROW_LIMIT.maximo + 1 })).toThrow();
    expect(() => createConnectionSchema.parse({ ...VALID, max_filters: -1 })).toThrow();
    expect(() =>
      createConnectionSchema.parse({ ...VALID, max_response_bytes: RESPONSE_BYTE_LIMIT.minimo - 1 }),
    ).toThrow();
  });

  it("strict schema rejects unknown fields and raw encrypted columns", () => {
    expect(() => createConnectionSchema.parse({ ...VALID, password_encrypted: "\\xaa" })).toThrow();
  });

  it("rejects empty label/host and invalid ports", () => {
    expect(() => createConnectionSchema.parse({ ...VALID, label: "   " })).toThrow();
    expect(() => createConnectionSchema.parse({ ...VALID, host: "" })).toThrow();
    expect(() => createConnectionSchema.parse({ ...VALID, port: 70000 })).toThrow();
  });

  it("accepts only database-CHECK ssl_mode values", () => {
    for (const mode of TLS_MODES) {
      expect(createConnectionSchema.parse({ ...VALID, ssl_mode: mode }).ssl_mode).toBe(mode);
    }
    expect(() => createConnectionSchema.parse({ ...VALID, ssl_mode: "allow" })).toThrow();
  });

  it("absent db_type defaults to postgres; mysql passes; other engines reject", () => {
    expect(createConnectionSchema.parse(VALID).db_type).toBe("postgres");
    expect(createConnectionSchema.parse({ ...VALID, db_type: "postgres" }).db_type).toBe("postgres");
    expect(createConnectionSchema.parse({ ...VALID, db_type: "mysql" }).db_type).toBe("mysql");
    expect(() => createConnectionSchema.parse({ ...VALID, db_type: "oracle" })).toThrow();
  });

  it("default port follows engine", () => {
    expect(engineDefaultPort("postgres")).toBe(5432);
    expect(engineDefaultPort("mysql")).toBe(3306);
    expect(createConnectionSchema.parse({ ...VALID, port: 15432 }).port).toBe(15432);
    expect(createConnectionSchema.parse({ ...VALID, db_type: "mysql" }).port).toBe(3306);
    expect(createConnectionSchema.parse(VALID).port).toBe(5432);
  });
});

describe("atualizarConexaoSchema", () => {
  it("accepts partial patches without passwords", () => {
    const r = updateConnectionSchema.parse({ label: "New name" });
    expect(r).toEqual({ label: "New name" });
  });

  it("rejects unknown fields", () => {
    expect(() => updateConnectionSchema.parse({ nope: 1 })).toThrow();
  });

  it("rejects db_type changes; changing engines requires recreation", () => {
    expect(() => updateConnectionSchema.parse({ db_type: "postgres" })).toThrow();
    expect(() => updateConnectionSchema.parse({ db_type: "mysql" })).toThrow();
  });
});

describe("leituraQuerySchema", () => {
  it("coerces query-string values and applies defaults", () => {
    const r = leituraQuerySchema.parse({});
    expect(r.limit).toBe(DEFAULT_GRID_LIMIT);
    expect(r.offset).toBe(0);

    const r2 = leituraQuerySchema.parse({ limit: "10", offset: "20" });
    expect(r2.limit).toBe(10);
    expect(r2.offset).toBe(20);
  });

  it("limits never exceed absolute cap", () => {
    expect(() => leituraQuerySchema.parse({ limit: String(ROW_LIMIT.maximo + 1) })).toThrow();
  });
});

describe("customer-identifying column", () => {
  it("starts unconfigured; column and type are paired", () => {
    const without = createConnectionSchema.parse(VALID);
    expect(without.customer_key_column).toBeNull();
    expect(without.customer_key_kind).toBeNull();
    expect(
      createConnectionSchema.parse({ ...VALID, customer_key_column: "telefone", customer_key_kind: "phone" })
        .customer_key_kind,
    ).toBe("phone");
    expect(createConnectionSchema.safeParse({ ...VALID, customer_key_column: "telefone" }).success).toBe(false);
    expect(createConnectionSchema.safeParse({ ...VALID, customer_key_kind: "cpf", customer_key_column: "x" }).success).toBe(
      false,
    );
  });

  it("PATCH requires both fields; both null disable", () => {
    expect(updateConnectionSchema.safeParse({ customer_key_kind: "email" }).success).toBe(false);
    expect(
      updateConnectionSchema.safeParse({ customer_key_column: null, customer_key_kind: null }).success,
    ).toBe(true);
    expect(updateConnectionSchema.safeParse({ label: "x" }).success).toBe(true);
  });
});

describe("allowed sources bypass connection schemas", () => {
  it("criarConexaoSchema rejects source_mode/sources bodies", () => {
    expect(createConnectionSchema.safeParse({ ...VALID, source_mode: "list" }).success).toBe(false);
    expect(createConnectionSchema.safeParse({ ...VALID, sources: [] }).success).toBe(false);
  });

  it("atualizarConexaoSchema rejects source_mode/sources bodies", () => {
    expect(updateConnectionSchema.safeParse({ source_mode: "list", sources: [] }).success).toBe(false);
    expect(updateConnectionSchema.safeParse({ sources: [] }).success).toBe(false);
  });
});

describe("atualizarFontesSchema", () => {
  const SOURCE_VALID = { schema: "public", tabela: "clientes", colunas: null, descricao: "" };

  it("accepts valid mode and list", () => {
    const r = updateSourcesSchema.parse({ source_mode: "list", sources: [SOURCE_VALID] });
    expect(r).toEqual({ source_mode: "list", sources: [SOURCE_VALID] });
  });

  it("rejects over 200 sources", () => {
    const sourcesLocal = Array.from({ length: 201 }, (_, i) => ({ ...SOURCE_VALID, tabela: `t${i}` }));
    expect(updateSourcesSchema.safeParse({ source_mode: "list", sources: sourcesLocal }).success).toBe(false);
  });

  it("rejects descriptions over 300 characters", () => {
    const sourcesLocal2 = [{ ...SOURCE_VALID, descricao: "x".repeat(301) }];
    expect(updateSourcesSchema.safeParse({ source_mode: "list", sources: sourcesLocal2 }).success).toBe(false);
  });

  it("rejects over 200 column names", () => {
    const columns = Array.from({ length: 201 }, (_, i) => `c${i}`);
    const sourcesLocal3 = [{ ...SOURCE_VALID, colunas: columns }];
    expect(updateSourcesSchema.safeParse({ source_mode: "list", sources: sourcesLocal3 }).success).toBe(false);
  });

  it("rejects nonarray sources", () => {
    expect(updateSourcesSchema.safeParse({ source_mode: "list", sources: "lixo" }).success).toBe(false);
  });

  it("rejects unknown body keys", () => {
    expect(
      updateSourcesSchema.safeParse({ source_mode: "list", sources: [], outra: 1 }).success,
    ).toBe(false);
  });
});
