import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

describe("0078 · estado de risco chega ao clone", () => {
  it("a tabela existe no baseline, não só na migration", () => {
    const n = sql(
      `select count(*) from information_schema.tables
        where table_schema = 'public' and table_name = 'crm_lead_risk_states'`,
    );
    expect(n).toBe("1");
  });

  it("as três travas de coerência estão lá, pelo nome", () => {
    const nomes = sql(
      `select conname from pg_constraint
        where conrelid = 'public.crm_lead_risk_states'::regclass and contype = 'c'`,
    ).split("\n");
    // Nomeadas de propósito: "rejeitou" sem saber POR QUÊ passaria igual se a
    // linha caísse por FK, por NOT NULL ou por RLS.
    expect(nomes).toContain("crm_lead_risk_states_bucket_check");
    expect(nomes).toContain("crm_lead_risk_states_since_no_passado");
    expect(nomes).toContain("crm_lead_risk_states_cold_hours_positivo");
  });

  it("RLS ligada e a policy de tenant existe", () => {
    expect(
      sql(`select relrowsecurity from pg_class where relname = 'crm_lead_risk_states'`),
    ).toBe("t");
    expect(
      sql(`select count(*) from pg_policies
            where tablename = 'crm_lead_risk_states'
              and policyname = 'tenant_isolation_crm_lead_risk_states_all'`),
    ).toBe("1");
  });

  it("FORA da publicação de realtime — sem consumidor, não paga decodificação (#3697)", () => {
    const publicadas = sql(
      `select tablename from pg_publication_tables
        where pubname = 'supabase_realtime'
          and tablename in ('crm_lead_risk_states', 'crm_lead_scores')`,
    ).split("\n").filter(Boolean);
    expect(publicadas).not.toContain("crm_lead_risk_states");
    expect(publicadas).not.toContain("crm_lead_scores");
  });

  it("o índice que o radar usa para listar por org existe", () => {
    expect(
      sql(`select count(*) from pg_indexes
            where tablename = 'crm_lead_risk_states'
              and indexname = 'idx_crm_lead_risk_states_org_bucket'`),
    ).toBe("1");
  });
});
