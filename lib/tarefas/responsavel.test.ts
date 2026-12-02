import { describe, expect, it } from "vitest";

import type { Db } from "@/lib/db";

import { conferirResponsavel } from "./responsavel";

function databaseFake(response: { linha?: unknown; erro?: Error }): {
  db: Db;
  consultas: Array<{ sql: string; parametros: readonly unknown[] }>;
} {
  const queries: Array<{ sql: string; parametros: readonly unknown[] }> = [];
  const db: Db = {
    async query() {
      throw new Error("conferirResponsavel lê UMA linha — não deveria chamar query()");
    },
    async queryOne(sql, parameters = []) {
      queries.push({ sql, parametros: parameters });
      if (response.erro) throw response.erro;
      return (response.linha ?? null) as never;
    },
  };
  return { db, consultas: queries };
}

describe("Check task owner eligibility", () => {
  it("⭐ Active organization members pass using the owner-list rules", async () => {
    const { db, consultas: queriesLocal } = databaseFake({ linha: { user_id: "u1" } });

    expect(await conferirResponsavel(db, "org-1", "u1")).toBe("aceito");
    expect(queriesLocal).toHaveLength(1);
    const { sql, parametros: parametersLocal } = queriesLocal[0]!;
    expect(parametersLocal).toEqual(["org-1", "u1"]);
    expect(sql).toContain("from user_organizations");
    expect(sql).toContain("organization_id = $1");
    expect(sql).toContain("user_id = $2");
    expect(sql).toContain("revoked_at is null");
    expect(sql).toContain("role <> 'viewer'");
    expect(sql).toContain("limit 1");
  });

  it("Other-organization, revoked and viewer members reject", async () => {
    const { db } = databaseFake({ linha: null });
    expect(await conferirResponsavel(db, "org-1", "u-de-fora")).toBe("fora_da_equipe");
  });

  it("Database errors do not become acceptance", async () => {
    const { db } = databaseFake({ erro: new Error("timeout") });
    expect(await conferirResponsavel(db, "org-1", "u1")).toBe("falha_na_consulta");
  });
});
