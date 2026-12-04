import { describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ROLES = ["anon", "authenticated", "service_role"] as const;
const FAMILIAS = ["functions", "sequences", "tables"] as const;
const PERFIL = "supabase-public-legado-all";
const BRAND = "SONDA|";
const TABLE_PG_15 = ["DELETE", "INSERT", "REFERENCES", "SELECT", "TRIGGER", "TRUNCATE", "UPDATE"];

interface rowOfReceipt {
  familia: string;
  papel: string;
  major: number;
  perfil: string;
  antes_do_baseline: boolean;
  sondas_removidas_antes_do_baseline: boolean;
  diretos: string[];
  efetivos: string[];
}

function sondas(body: string): string[] {
  return sql(body)
    .split("\n")
    .filter((row) => row.startsWith(BRAND))
    .map((row) => row.slice(BRAND.length));
}

function jsonOfProbe<T>(body: string): T {
  const rows = sondas(body);
  if (rows.length !== 1 || rows[0] === undefined) {
    throw new Error("a sonda precisa devolver exatamente um resultado");
  }
  return JSON.parse(rows[0]) as T;
}

function majorOfServer(): number {
  return jsonOfProbe<number>(
    "select 'SONDA|' || (current_setting('server_version_num')::integer / 10000)::text;",
  );
}

const RECEIPT_JSON =
  "coalesce((select jsonb_agg(to_jsonb(r) order by r.familia, r.papel) " +
  "from test_db.acl_do_bootstrap r), '[]'::jsonb)";

function readReceipt(): unknown {
  return jsonOfProbe<unknown>("select 'SONDA|' || " + RECEIPT_JSON + "::text;");
}

function privileges(family: string, major: number): string[] {
  if (family === "functions") return ["EXECUTE"];
  if (family === "sequences") return ["SELECT", "UPDATE", "USAGE"];
  return [...TABLE_PG_15, ...(major === 17 ? ["MAINTAIN"] : [])].sort();
}


function checkReceipt(value: unknown, major: number): asserts value is rowOfReceipt[] {
  if (major !== 15 && major !== 17) throw new Error("major sem perfil de bootstrap conferido");
  if (!Array.isArray(value) || value.length !== ROLES.length * FAMILIAS.length) {
    throw new Error("recibo precisa das nove combinações de família e papel");
  }
  const keys = new Set<string>();
  for (const dado of value) {
    if (dado === null || typeof dado !== "object") throw new Error("linha inválida do recibo");
    const row = dado as Partial<rowOfReceipt>;
    if (
      typeof row.familia !== "string" ||
      typeof row.papel !== "string" ||
      !FAMILIAS.some((family) => family === row.familia) ||
      !ROLES.some((role) => role === row.papel)
    ) {
      throw new Error("família ou papel desconhecido no recibo");
    }
    if (
      row.major !== major ||
      row.perfil !== PERFIL ||
      row.antes_do_baseline !== true ||
      row.sondas_removidas_antes_do_baseline !== true
    ) {
      throw new Error("major, perfil ou instante do recibo não conferem");
    }
    const key = row.familia + "/" + row.papel;
    if (keys.has(key)) throw new Error("combinação duplicada no recibo");
    keys.add(key);
    const expected = privileges(row.familia, major);
    for (const origin of ["diretos", "efetivos"] as const) {
      const current = row[origin];
      if (
        !Array.isArray(current) ||
        current.some((item) => typeof item !== "string") ||
        JSON.stringify([...current].sort()) !== JSON.stringify(expected)
      ) {
        throw new Error(key + ": privilégios " + origin + " fora do perfil da major");
      }
    }
  }
}

function aclsFinais(table: string, role: string, list: readonly string[]) {
  const literals = list.map((privilege) => "'" + privilege + "'").join(",");
  return jsonOfProbe<{ diretos: string[]; efetivos: string[] }>(
    [
      "with t as (select 'public." + table + "'::regclass::oid as oid),",
      "p(privilegio) as (select unnest(array[" + literals + "]::text[]))",
      "select 'SONDA|' || jsonb_build_object(",
      "'diretos', array(select distinct a.privilege_type from pg_class c, aclexplode(c.relacl) a",
      "where c.oid=t.oid and a.grantee='" + role + "'::regrole",
      "and a.privilege_type=any(array[" + literals + "]::text[]) order by a.privilege_type),",
      "'efetivos', array(select privilegio from p where",
      "has_table_privilege('" + role + "', t.oid, privilegio) order by privilegio))::text from t;",
    ].join("\n"),
  );
}

describe("Bootstrap ACL before baseline, independent of final REVOKEs (#3542)", () => {
  it("the receipt and the three papers actually exist in the catalog", () => {
    const catalog = jsonOfProbe<{ recibo: boolean; papeis: string[] }>(
      [
        "select 'SONDA|' || jsonb_build_object(",
        "'recibo', to_regclass('test_db.acl_do_bootstrap') is not null,",
        "'papeis', array(select rolname::text from pg_roles",
        "where rolname in ('anon','authenticated','service_role') order by rolname))::text;",
      ].join("\n"),
    );
    expect(catalog.recibo).toBe(true);
    expect(catalog.papeis).toEqual([...ROLES]);
  });

  it("the receipt has major, profile, instant and the nine complete ACLs", () => {
    expect(() => checkReceipt(readReceipt(), majorOfServer())).not.toThrow();
  });

  it.each(FAMILIAS.flatMap((family) => ROLES.map((role) => ({ familia: family, papel: role }))))(
    "$familia / $papel: direct and effective grants came from bootstrap",
    ({ familia: family, papel: role }) => {
      const major = majorOfServer();
      const receipt = readReceipt();
      checkReceipt(receipt, major);
      const row = receipt.find((item) => item.familia === family && item.papel === role);
      expect(row?.diretos).toEqual(privileges(family, major));
      expect(row?.efetivos).toEqual(privileges(family, major));
    },
  );

  it.each(["vazio", "família", "linha", "major", "instante", "limpeza", "duplicado"] as const)(
    "the consumer rejects receipt without the required proof: %s",
    (defect) => {
      const major = majorOfServer();
      const original = readReceipt();
      checkReceipt(original, major);
      let adulterado = structuredClone(original);
      if (defect === "vazio") adulterado = [];
      if (defect === "família")
        adulterado = adulterado.filter((row) => row.familia !== "functions");
      if (defect === "linha") adulterado.pop();
      if (defect === "major") delete (adulterado[0] as Partial<rowOfReceipt>).major;
      if (defect === "instante") adulterado[0]!.antes_do_baseline = false;
      if (defect === "limpeza") adulterado[0]!.sondas_removidas_antes_do_baseline = false;
      if (defect === "duplicado") adulterado[0] = structuredClone(adulterado[1]!);
      expect(() => checkReceipt(adulterado, major)).toThrow();
    },
  );

  it("the three probes were removed before copying the templates", () => {
    const absent = jsonOfProbe<boolean>(
      [
        "select 'SONDA|' || to_jsonb(",
        "to_regclass('public.sonda_fidelidade_do_harness') is null and",
        "to_regclass('public.sonda_fidelidade_do_harness_seq') is null and",
        "to_regprocedure('public.fn_sonda_fidelidade_do_harness()') is null)::text;",
      ].join("\n"),
    );
    expect(absent).toBe(true);
  });

  it.each(ROLES)("new receipt is inaccessible to API role %s", (role) => {
    const access = jsonOfProbe<boolean>(
      [
        "select 'SONDA|' || to_jsonb(exists(select 1 from unnest(array[",
        [...TABLE_PG_15, ...(majorOfServer() === 17 ? ["MAINTAIN"] : [])]
          .map((p) => "'" + p + "'")
          .join(","),
        "]::text[]) p(privilegio) where has_table_privilege('" + role + "',",
        "'test_db.acl_do_bootstrap', privilegio)))::text;",
      ].join("\n"),
    );
    expect(access).toBe(false);
    let error: unknown;
    try {
      sql("begin; set local role " + role + "; select * from test_db.acl_do_bootstrap; rollback;");
    } catch (err) {
      error = err;
    }
    expect(error).toBeDefined();
    expect(motivoDoErro(error)).toMatch(/permission denied/i);
  });

  it("a legitimate final REVOKE does not undo the previous proof; the control rolls back", () => {
    const acl = () =>
      jsonOfProbe<string>(
        "select 'SONDA|' || to_jsonb(coalesce(relacl::text,''))::text from pg_class " +
          "where oid='public.event_log'::regclass;",
      );
    const before = acl();
    const control = jsonOfProbe<{ revogado_direto: boolean; recibo: unknown }>(
      [
        "begin;",
        "revoke delete on public.event_log from authenticated;",
        "select 'SONDA|' || jsonb_build_object(",
        "'revogado_direto', not exists(select 1 from pg_class c, aclexplode(c.relacl) a",
        "where c.oid='public.event_log'::regclass and a.grantee='authenticated'::regrole",
        "and a.privilege_type='DELETE'), 'recibo', " + RECEIPT_JSON + ")::text;",
        "rollback;",
      ].join("\n"),
    );
    expect(control.revogado_direto).toBe(true);
    expect(() => checkReceipt(control.recibo, majorOfServer())).not.toThrow();
    expect(acl()).toBe(before);
  });

  it("the audit log maintains the denial of UPDATE, DELETE and TRUNCATE in the three roles", () => {
    for (const role of ROLES) {
      const access = aclsFinais("api_audit_log", role, ["UPDATE", "DELETE", "TRUNCATE"]);
      expect(access.diretos, role).toEqual([]);
      expect(access.efetivos, role).toEqual([]);
    }
  });

  it("idempotency_keys preserves the role-specific TRUNCATE contract", () => {
    for (const role of ROLES) {
      const expected = role === "service_role" ? ["TRUNCATE"] : [];
      const access = aclsFinais("idempotency_keys", role, ["TRUNCATE"]);
      expect(access.diretos, role).toEqual(expected);
      expect(access.efetivos, role).toEqual(expected);
    }
  });
});
