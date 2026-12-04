import { describe, expect, it } from "vitest";

import {
  CODIGO_NOME_DE_AGENTE_EM_USO,
  INDICE_NOME_DE_AGENTE,
  NOME_DE_AGENTE_EM_USO,
  ehNomeDeAgenteRepetido,
} from "./nome-repetido";


const DUPLICATE = {
  code: "23505",
  message: `duplicate key value violates unique constraint "${INDICE_NOME_DE_AGENTE}"`,
  details:
    "Key (organization_id, name)=(11111111-1111-4111-8111-111111111111, Recepção) already exists.",
  hint: null,
};

describe("ehNomeDeAgenteRepetido", () => {
  it("recognizes the index name in the database message", () => {
    expect(ehNomeDeAgenteRepetido(DUPLICATE)).toBe(true);
  });

  it("recognizes `details` when the message loses the index name", () => {
    expect(
      ehNomeDeAgenteRepetido({
        code: "23505",
        message: "duplicate key value violates unique constraint",
        details: "Key (organization_id, name)=(org, Recepção) already exists.",
      }),
    ).toBe(true);
    expect(
      ehNomeDeAgenteRepetido({
        code: "23505",
        message: "",
        details: "Key (name, organization_id)=(Recepção, org) already exists.",
      }),
    ).toBe(true);
  });

  it("does NOT recognize another unique index on the same table", () => {
    expect(
      ehNomeDeAgenteRepetido({
        code: "23505",
        message: 'duplicate key value violates unique constraint "ai_agents_org_default_unique"',
        details: "Key (organization_id)=(org) already exists.",
      }),
    ).toBe(false);
  });

  it("does NOT recognize a 23505 from another table or a single-column index", () => {
    expect(
      ehNomeDeAgenteRepetido({
        code: "23505",
        message:
          'duplicate key value violates unique constraint "ai_agent_versions_unique_number"',
        details: "Key (agent_id, version_number)=(a, 1) already exists.",
      }),
    ).toBe(false);
    // `Key (organization_id)=` é índice de UMA coluna: não é o par do nome.
    expect(
      ehNomeDeAgenteRepetido({
        code: "23505",
        message: "duplicate key value violates unique constraint",
        details: "Key (organization_id)=(org) already exists.",
      }),
    ).toBe(false);
  });

  it("does NOT recognize a nonuniqueness error", () => {
    expect(
      ehNomeDeAgenteRepetido({
        code: "23503",
        message:
          'insert or update on table "ai_agents" violates foreign key constraint "ai_agents_created_by_fkey"',
        details: 'Key (created_by)=(usuario-1) is not present in table "users".',
      }),
    ).toBe(false);
    expect(ehNomeDeAgenteRepetido({ code: "42501", message: "permission denied" })).toBe(false);
  });

  it("does not crash on a nonobject error: a route catch can receive anything", () => {
    for (const input of [null, undefined, "23505", 42, new Error("boom")]) {
      expect(() => ehNomeDeAgenteRepetido(input)).not.toThrow();
      expect(ehNomeDeAgenteRepetido(input)).toBe(false);
    }
  });

  it("the code and phrase match the route response", () => {

    expect(CODIGO_NOME_DE_AGENTE_EM_USO).toBe("agent_name_taken");
    expect(NOME_DE_AGENTE_EM_USO).toBe("An agent with this name already exists.");
  });
});
