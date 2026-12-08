import { beforeAll, describe, expect, it } from "vitest";

import { columnExists, sql } from "./gov-helpers";
import { subscribe, asServer, createOrganization, createPlan, errorFrom, number, uuid, value } from "./cobranca-helpers";

const P = "c0b00001-0000-4000-8000";
const ORG = uuid(P, 1);
const ORG_2 = uuid(P, 2);
const ORG_APAGAVEL = uuid(P, 3);
const PLAN = uuid(P, 101);
const PADRAO_1 = uuid(P, 102);
const PADRAO_2 = uuid(P, 103);

beforeAll(() => {
  createOrganization(ORG, "cob-tabelas-1");
  createOrganization(ORG_2, "cob-tabelas-2");
  createOrganization(ORG_APAGAVEL, "cob-tabelas-3");
  createPlan({ id: PLAN, nome: "Básico" });
  subscribe(ORG, PLAN);
  subscribe(ORG_2, PLAN);
  subscribe(ORG_APAGAVEL, PLAN);
});

describe("cobranca_planos — the form of the plan", () => {
  it("price below R$5 is refused (minimum bill for both providers)", () => {
    const e = errorFrom(`insert into public.cobranca_planos (nome, preco_cents, intervalo) values ('Barato', 499, 'mes');`);
    expect(e).toContain("23514");
    expect(e).toContain("cobranca_planos_preco_cents_check");
    expect(errorFrom(`insert into public.cobranca_planos (nome, preco_cents, intervalo) values ('Piso', 500, 'mes');`)).toBe("");
  });

  it("currency only BRL|USD|EUR, range only month|year, free trial from 0 to 90 days", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      [`insert into public.cobranca_planos (nome, preco_cents, intervalo, moeda) values ('Iene', 900, 'mes', 'JPY')`, "cobranca_planos_moeda_check"],
      [`insert into public.cobranca_planos (nome, preco_cents, intervalo) values ('Semanal', 900, 'semana')`, "cobranca_planos_intervalo_check"],
      [`insert into public.cobranca_planos (nome, preco_cents, intervalo, trial_dias) values ('Longo', 900, 'mes', 91)`, "cobranca_planos_trial_dias_check"],
    ];
    for (const [command, restriction] of cases) {
      const e = errorFrom(`${command};`);
      expect(e, restriction).toContain("23514");
      expect(e, restriction).toContain(restriction);
    }
    for (const currency of ["USD", "EUR"]) {
      expect(errorFrom(`insert into public.cobranca_planos (nome, preco_cents, intervalo, moeda) values ('${currency}', 900, 'mes', '${currency}');`), currency).toBe("");
    }
  });

  it("⭐ one registration plan at a time; the archived person leaves the account", () => {
    sql(`insert into public.cobranca_planos (id, nome, preco_cents, intervalo, padrao_no_cadastro)
           values ('${PADRAO_1}', 'Cadastro 1', 900, 'mes', true);`);
    const second = `insert into public.cobranca_planos (id, nome, preco_cents, intervalo, padrao_no_cadastro)
                       values ('${PADRAO_2}', 'Cadastro 2', 900, 'mes', true);`;
    const e = errorFrom(second);
    expect(e).toContain("23505");
    expect(e).toContain("cobranca_planos_um_padrao");
    sql(`update public.cobranca_planos set arquivado_em = now() where id = '${PADRAO_1}';`);
    expect(errorFrom(second)).toBe("");
  });

  it("plan with subscriber does not delete (on delete restrict)", () => {
    expect(errorFrom(`delete from public.cobranca_planos where id = '${PLAN}';`)).toContain("23503");
    expect(number(`select count(*) from public.cobranca_planos where id = '${PLAN}';`)).toBe(1);
  });

  it("edit plan stamp updated_at", () => {
    sql(`update public.cobranca_planos set updated_at = '2020-01-01' where id = '${PLAN}';`);
    sql(`update public.cobranca_planos set nome = 'Básico renomeado' where id = '${PLAN}';`);
    expect(value(`select (updated_at > now() - interval '1 minute')::text from public.cobranca_planos where id = '${PLAN}';`)).toBe("true");
  });
});

describe("cobranca_assinaturas — one line per organization", () => {
  it("born in free trial, without provider, without warning and without double billing", () => {
    expect(
      value(`select estado || '|' || coalesce(provedor, '-') || '|' || coalesce(ultimo_aviso, '-') || '|' || assinaturas_vivas || '|' || cancela_no_fim
               from public.cobranca_assinaturas where organization_id = '${ORG}';`),
    ).toBe("trial|-|-|0|false");
  });

  it("one organization, one subscription", () => {
    const e = errorFrom(`insert into public.cobranca_assinaturas (organization_id, plano_id) values ('${ORG}', '${PLAN}');`);
    expect(e).toContain("23505");
    expect(e).toContain("cobranca_assinaturas_pkey");
  });

  it("⭐ provider and provider's client go together (the Publication zeroes in on both)", () => {
    const e = errorFrom(`update public.cobranca_assinaturas set provedor = 'stripe' where organization_id = '${ORG}';`);
    expect(e).toContain("23514");
    expect(e).toContain("cobranca_assinaturas_provedor_e_cliente_juntos");
    expect(
      errorFrom(`update public.cobranca_assinaturas set provedor = 'stripe', provedor_cliente_id = 'cus_0510', modo = 'teste'
                where organization_id = '${ORG}';`),
    ).toBe("");
  });

  it("⭐ the same provider client does not serve two organizations (the client → org map is ours)", () => {
    const e = errorFrom(`update public.cobranca_assinaturas set provedor = 'stripe', provedor_cliente_id = 'cus_0510'
                        where organization_id = '${ORG_2}';`);
    expect(e).toContain("23505");
    expect(e).toContain("cobranca_assinaturas_cliente");
    expect(
      errorFrom(`update public.cobranca_assinaturas set provedor = 'asaas', provedor_cliente_id = 'cus_0510'
                where organization_id = '${ORG_2}';`),
    ).toBe("");
  });

  it("closed vocabulary in state, provider, mode, last warning and last error", () => {
    for (const column of ["estado", "modo", "ultimo_aviso", "ultimo_erro"]) {
      const e = errorFrom(`update public.cobranca_assinaturas set ${column} = 'forjado' where organization_id = '${ORG}';`);
      expect(e, column).toContain("23514");
      expect(e, column).toContain(`cobranca_assinaturas_${column}_check`);
    }
    const e = errorFrom(`update public.cobranca_assinaturas set provedor = 'mercadopago' where organization_id = '${ORG_2}';`);
    expect(e).toContain("cobranca_assinaturas_provedor_check");
  });

  it("deleting the organization takes the signature along with it", () => {
    sql(`delete from public.organizations where id = '${ORG_APAGAVEL}';`);
    expect(number(`select count(*) from public.cobranca_assinaturas where organization_id = '${ORG_APAGAVEL}';`)).toBe(0);
  });
});

describe("RLS, grants and what comes out of organizations", () => {
  it("both tables have RLS turned on", () => {
    expect(
      value(`select string_agg(relname || ':' || relrowsecurity, ',' order by relname) from pg_class
              where relnamespace = 'public'::regnamespace and relname in ('cobranca_assinaturas', 'cobranca_planos');`),
    ).toBe("cobranca_assinaturas:true,cobranca_planos:true");
  });

  it("plans without policy; signatures with one policy, read-only, for authenticated", () => {
    expect(number(`select count(*) from pg_policy where polrelid = 'public.cobranca_planos'::regclass;`)).toBe(0);
    expect(
      value(`select string_agg(p.polname || '|' || p.polcmd::text || '|' ||
                     (select string_agg(r.rolname, ',') from pg_roles r where r.oid = any(p.polroles)), ' ## ')
               from pg_policy p where p.polrelid = 'public.cobranca_assinaturas'::regclass;`),
    ).toBe("tenant_isolation_cobranca_assinaturas_select|r|authenticated");
  });

  it("⭐ anon and authenticated do not write to either (nor TRUNCATE)", () => {
    expect(
      value(`select coalesce(string_agg(table_name || ':' || grantee || ':' || privilege_type, ','
                                        order by table_name, grantee, privilege_type), '-')
               from information_schema.role_table_grants
              where table_schema = 'public' and table_name in ('cobranca_assinaturas', 'cobranca_planos')
                and grantee in ('anon', 'authenticated', 'PUBLIC');`),
    ).toBe("cobranca_assinaturas:authenticated:SELECT");
  });

  it("control: service_role reads and writes both", () => {
    expect(number(asServer(`select count(*) from public.cobranca_planos`))).toBeGreaterThanOrEqual(1);
    expect(errorFrom(asServer(`update public.cobranca_assinaturas set relida_em = now() where organization_id = '${ORG}'`))).toBe("");
  });

  it("organizations loses ai_budget_cents and rate_limit_rps (no readers)", () => {
    expect(columnExists("organizations", "ai_budget_cents")).toBe(false);
    expect(columnExists("organizations", "rate_limit_rps")).toBe(false);
  });
});
