import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const DIR_MIGRATIONS = path.join(ROOT, "supabase", "migrations");
const BASELINE = fs.readFileSync(path.join(ROOT, "supabase", "baseline.sql"), "utf8");


function migration(number: string): string {
  const file = fs.readdirSync(DIR_MIGRATIONS).find((f) => f.includes(`_${number}_`));
  expect(file, `migration ${number} não está em supabase/migrations/`).toBeTruthy();
  return fs.readFileSync(path.join(DIR_MIGRATIONS, file!), "utf8");
}

const MIG_0480 = migration("0480");
const MIG_0485 = migration("0485");


function blockOfFunction(sql: string, name: string): string {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  if (start < 0) return "";
  const end = sql.indexOf("create or replace function", start + 10);
  return sql.slice(start, end < 0 ? sql.length : end);
}


function provisionadoras(sql: string): string[] {
  return [...sql.matchAll(/^create or replace function public\.(fn_[a-z0-9_]+_provisionar)\(\)/gm)].map(
    (m) => m[1]!,
  );
}

describe("D2 — the provisioning function is home to the module schema", () => {
  it("the scan finds the provisioner (without this the cases below would be empty)", () => {
    expect(provisionadoras(BASELINE).length).toBeGreaterThan(0);
    expect(provisionadoras(BASELINE)).toContain("fn_honorarios_provisionar");
    expect(provisionadoras(MIG_0480)).toContain("fn_honorarios_provisionar");
  });

  it("module tables are born INSIDE the function body, and never in the baseline body", () => {
    const body = blockOfFunction(BASELINE, "fn_honorarios_provisionar");
    expect(body).toContain("create table if not exists public.honorarios_contratos");
    expect(body).toContain("create table if not exists public.honorarios_parcelas");


    const outOfBody = BASELINE.replace(body, "");
    expect(outOfBody).not.toContain("create table if not exists public.honorarios_contratos");
    expect(outOfBody).not.toContain("create table if not exists public.honorarios_parcelas");
  });

  it("the triple is complete: the same body in the migration and in the baseline appendix", () => {
    expect(MIG_0480).toContain("create or replace function public.fn_honorarios_provisionar()");
    expect(BASELINE).toContain("create or replace function public.fn_honorarios_provisionar()");
    const man = fs.readFileSync(path.join(DIR_MIGRATIONS, "MANIFEST.md"), "utf8");
    expect(man).toMatch(/\|\s*`20260928150200`\s*\|\s*`0480_honorarios_modulo_oficial`/);
  });
});

describe("D4 — provisioner does not receive choice of caller", () => {
  it("no provisioner has PARAMETER (no table, SQL or organization comes from outside)", () => {
    expect(provisionadoras(BASELINE).length).toBeGreaterThan(0);
    for (const name of provisionadoras(BASELINE)) {

      expect(BASELINE, `${name} tem parâmetro`).toContain(
        `create or replace function public.${name}()`,
      );
      expect(MIG_0480, `${name} tem parâmetro na cadeia`).not.toContain(
        `function public.${name}(p_`,
      );
    }
  });

  it("execute revoked from BOTH grant sources and granted only to service_role", () => {
    for (const name of provisionadoras(BASELINE)) {


      const after = blockOfFunction(BASELINE, name);
      expect(after, `${name} sem security definer`).toMatch(/security definer/i);


      expect(after, `${name} precisa revogar public E anon`).toContain(
        `revoke execute on function public.${name}() from public, anon, authenticated`,
      );
      expect(after, `${name} precisa conceder só a service_role`).toContain(
        `grant execute on function public.${name}() to service_role`,
      );
    }
  });
});

describe("D5 — provisioner ends in protection routine", () => {
  it("the body calls fn_proteger_modulo_provisionado() at the end", () => {
    expect(blockOfFunction(BASELINE, "fn_honorarios_provisionar")).toContain(
      "perform public.fn_proteger_modulo_provisionado();",
    );
    expect(MIG_0480).toContain("perform public.fn_proteger_modulo_provisionado();");

    expect(BASELINE).toContain("create or replace function public.fn_proteger_modulo_provisionado()");
  });
});

describe("D6 — reapplying is explicit and fails high", () => {
  it("the two reapplication routines exist in the baseline", () => {
    expect(BASELINE).toContain("create or replace function public.fn_reaplicar_modulos_instalados()");
    expect(BASELINE).toContain("create or replace function public.fn_conferir_modulos_instalados()");
  });

  it("the conference does NOT repeat the original reason — otherwise the kit swallows the error as benign", () => {
    const check = blockOfFunction(BASELINE, "fn_conferir_modulos_instalados");
    expect(check).toContain("raise exception");
    expect(check).toContain("modulos_instalados.motivo_suspensao");


    expect(check).not.toContain("sqlerrm");
  });

  it("the chain calls both at the end of the baseline, as separate commands", () => {
    const REAPLICA = "do $f$ begin perform public.fn_reaplicar_modulos_instalados(); end $f$;";
    const CHECKS = "do $f$ begin perform public.fn_conferir_modulos_instalados(); end $f$;";
    const i = BASELINE.lastIndexOf(REAPLICA);
    const j = BASELINE.lastIndexOf(CHECKS);

    expect(i, "o reaplicar não é chamado ao fim do baseline").toBeGreaterThan(
      BASELINE.indexOf("create or replace function public.fn_reaplicar_modulos_instalados()"),
    );
    expect(j, "a conferência não é chamada ao fim do baseline").toBeGreaterThan(
      BASELINE.indexOf("create or replace function public.fn_conferir_modulos_instalados()"),
    );
    expect(i).not.toBe(j);
    expect(j).toBeGreaterThan(i);
    expect(BASELINE.split(REAPLICA).length - 1, "reaplicar chamado mais de uma vez").toBe(1);
    expect(BASELINE.split(CHECKS).length - 1, "conferência chamada mais de uma vez").toBe(1);
  });
});

describe("D7 — the module's function chain does not depend on tables", () => {
  it("the business function exists in BOTH sources (migration and baseline)", () => {
    const name = "fn_honorarios_parcela_pagar";
    expect(MIG_0480).toContain(`create or replace function public.${name}(`);
    expect(BASELINE).toContain(`create or replace function public.${name}(`);
  });

  it("no module function declares `%rowtype` from module table", () => {
    const nomos = ["fn_honorarios_parcela_pagar", "fn_honorarios_provisionar"];
    for (const name of nomos) {
      for (const origin of [MIG_0480, blockOfFunction(BASELINE, name)]) {
        expect(origin, `${name} usa %rowtype de tabela do módulo`).not.toMatch(
          /public\.honorarios_[a-z]+%rowtype/i,
        );
      }
    }
  });
});

describe("D8 — anonymization reaches declared module sections", () => {
  it("record table and trigger function exist in BOTH sources (triple)", () => {
    for (const origin of [BASELINE, MIG_0485]) {
      expect(origin).toContain("create table if not exists public.modulo_secoes_lgpd");
      expect(origin).toContain("create or replace function public.fn_lgpd_redigir_secoes_de_modulo()");
      expect(origin).toContain("create trigger trg_lgpd_secoes_de_modulo");
      expect(origin).toContain(
        "revoke execute on function public.fn_lgpd_redigir_secoes_de_modulo() from public, anon, authenticated",
      );
    }
    const man = fs.readFileSync(path.join(DIR_MIGRATIONS, "MANIFEST.md"), "utf8");
    expect(man).toMatch(/\|\s*`20260928214705`\s*\|\s*`0485_lgpd_alcanca_secoes_de_modulo`/);
  });

  it("each section goes through to_regclass BEFORE any command — missing module skips", () => {


    for (const origin of [BASELINE, MIG_0485]) {
      const body = blockOfFunction(origin, "fn_lgpd_redigir_secoes_de_modulo");
      expect(body, "corpo da função não encontrado").not.toBe("");
      expect(body).toContain("to_regclass(");
      expect(body).toContain("continue;");

      expect(body).toContain("execute format(");
      expect(body).toContain("using new.organization_id, new.id");

      expect(body).toContain("modulo_secao_invalida");
    }
  });

  it("the trigger is the turn of is_anonymized in contacts, and without parameter (D4)", () => {
    for (const origin of [BASELINE, MIG_0485]) {
      const trigger = /create trigger trg_lgpd_secoes_de_modulo[\s\S]{0,400}?fn_lgpd_redigir_secoes_de_modulo/.exec(
        origin,
      )?.[0];
      expect(trigger, "trigger não encontrado").toBeTruthy();
      expect(trigger).toContain("after update of is_anonymized on public.contacts");
      expect(trigger).toContain("when (new.is_anonymized and not old.is_anonymized)");
      expect(origin).toContain("create or replace function public.fn_lgpd_redigir_secoes_de_modulo()");
      expect(origin).not.toContain("function public.fn_lgpd_redigir_secoes_de_modulo(p_");
    }
  });

  it("the function enters BEFORE the anon SCAN block — after it, no function is created", () => {
    const postFunction = BASELINE.indexOf(
      "create or replace function public.fn_lgpd_redigir_secoes_de_modulo()",
    );
    const postScan = BASELINE.indexOf("-- ---- VARREDURA anon:");
    expect(postFunction).toBeGreaterThan(0);
    expect(postScan).toBeGreaterThan(postFunction);
  });
});

describe("#1906 — module rule is not visible to the old update.sh conference", () => {
  const RULE_OF_CHECK_OLD = /create policy "?[a-zA-Z0-9_]+"? on public\.[a-zA-Z0-9_]+/;

  function bodyUntilDelimitador(sql: string, name: string): string {
    const start = sql.indexOf(`create or replace function public.${name}()`);
    const end = sql.indexOf("\n$f$;", start);
    return start < 0 || end < 0 ? "" : sql.slice(start, end);
  }

  it("no line in the provisioner body matches the old conference regex", () => {
    expect(provisionadoras(BASELINE).length).toBeGreaterThan(0);
    for (const name of provisionadoras(BASELINE)) {
      const body = bodyUntilDelimitador(BASELINE, name);
      expect(body, `corpo de ${name} não encontrado`).toContain("create policy");
      const visible = body.split("\n").filter((l) => RULE_OF_CHECK_OLD.test(l));
      expect(visible, `${name}: parta em duas linhas (create policy X / on public.Y)`).toEqual([]);
    }
  });
});
