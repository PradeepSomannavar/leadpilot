import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

const MIGRATION = "supabase/migrations/20260915213849_0264_vocabulario_de_tags.sql";
const FUNCTIONS_OF_0264 = [
  "public.fn_vocabulario_de_tags(uuid)",
  "public.fn_tags_normalizar(text[], text, text, boolean)",
  "public.fn_vocabulario_de_tags_operar(uuid, text, text, text)",
] as const;

const OPERATE_IN_0336 = "public.fn_vocabulario_de_tags_operar(uuid, text, text, text, text)";
const COLOR = "supabase/migrations/20260919190000_0336_cor_das_etiquetas.sql";


const escapar = (fn: string) => fn.replace(/[[\]()]/g, (c) => `\\${c}`);

describe("slice S4 — tag vocabulary (contract of what was written)", () => {
  it("the migration exists and creates the three functions", () => {
    expect(existsSync(join(root, MIGRATION))).toBe(true);
    const sql = read(MIGRATION);
    expect(sql).toMatch(/create or replace function public\.fn_vocabulario_de_tags\(/);
    expect(sql).toMatch(/create or replace function public\.fn_tags_normalizar\(/);
    expect(sql).toMatch(/create or replace function public\.fn_vocabulario_de_tags_operar\(/);
  });

  it("BOTH EXECUTE origins are revoked for each new function", () => {
    const sql = read(MIGRATION);
    for (const fn of FUNCTIONS_OF_0264) {
      const escapada = escapar(fn);
      expect(sql).toMatch(new RegExp(`revoke execute on function ${escapada} from public, anon;`));
    }
  });

  it("no new roles are granted to anon", () => {
    const sql = read(MIGRATION);
    expect(sql).not.toMatch(/grant\s+execute\s+on\s+function[\s\S]{0,120}?\bto\b[^;]*\banon\b/);
    for (const fn of FUNCTIONS_OF_0264) {
      const escapada = escapar(fn);
      expect(sql).toMatch(
        new RegExp(`grant\\s+execute on function ${escapada} to authenticated, service_role;`),
      );
    }
  });

  it("0336 reaffirms the privileges in signing FIVE arguments", () => {
    const sql = read(COLOR);
    const escapada = escapar(OPERATE_IN_0336);
    expect(sql).toMatch(new RegExp(`revoke execute on function ${escapada} from public, anon;`));
    expect(sql).toMatch(
      new RegExp(`grant\\s+execute on function ${escapada} to authenticated, service_role;`),
    );
    expect(sql).not.toMatch(/grant\s+execute\s+on\s+function[\s\S]{0,120}?\bto\b[^;]*\banon\b/);


    expect(sql).toMatch(/drop function if exists public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text\);/);
    expect(read("supabase/baseline.sql")).not.toMatch(
      /revoke execute on function public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text\) from/,
    );
  });

  it("reading returns usage per table (contacts/leads/conversations)", () => {
    const sql = read(MIGRATION);
    for (const field of ["uso_em_contatos", "uso_em_leads", "uso_em_conversas"]) {
      expect(sql).toMatch(new RegExp(`${field} bigint`));
    }

    expect(sql).toMatch(/from public\.contacts c, unnest\(coalesce\(c\.tags/);
    expect(sql).toMatch(/from public\.crm_leads l, unnest\(coalesce\(l\.tags/);
    expect(sql).toMatch(/from public\.conversations v, unnest\(coalesce\(v\.tags/);
  });

  it("reading includes seeds and add_tag rules, not just what is in use", () => {
    const sql = read(MIGRATION);
    expect(sql).toMatch(/settings -> 'canonical_conversation_tags'/);
    expect(sql).toMatch(/acao\.valor ->> 'type' = 'add_tag'/);
    expect(sql).toMatch(/em_regras bigint/);
  });

  it("rename/join/delete update add_tag rules IN THE SAME function (single transaction)", () => {
    const sql = read(MIGRATION);
    const operate = sql.slice(sql.indexOf("create or replace function public.fn_vocabulario_de_tags_operar("));
    expect(operate).toMatch(/update public\.automation_rules r/);
    expect(operate).toMatch(/'\{config,tags\}'/);
    expect(operate).toMatch(/jsonb_set\(/);
  });

  it("delete tells you how many rules write the tag and does not delete any", () => {
    const sql = read(MIGRATION);
    const operate = sql.slice(sql.indexOf("create or replace function public.fn_vocabulario_de_tags_operar("));

    const postIf = operate.indexOf("if not v_remover then");
    const postUpdate = operate.indexOf("update public.automation_rules r");
    const postElse = operate.indexOf("-- Exclusão:");
    expect(postIf).toBeGreaterThan(-1);
    expect(postUpdate).toBeGreaterThan(postIf);
    expect(postElse).toBeGreaterThan(postUpdate);
  });

  it("writing is defining and requires a manager BEFORE any update", () => {
    const sql = read(MIGRATION);
    const operate = sql.slice(sql.indexOf("create or replace function public.fn_vocabulario_de_tags_operar("));
    expect(operate).toMatch(/security definer/);
    const postGuard = operate.indexOf("fn_role_at_least(p_org, 'manager')");
    const postFirstUpdate = operate.indexOf("update public.contacts");
    expect(postGuard).toBeGreaterThan(-1);
    expect(postGuard).toBeLessThan(postFirstUpdate);

    const reading = sql.slice(sql.indexOf("create or replace function public.fn_vocabulario_de_tags("));
    expect(reading.slice(0, 1200)).toMatch(/security invoker/);
  });

  it("baseline.sql receives the idempotent appendix of the same functions", () => {
    const baseline = read("supabase/baseline.sql");
    expect(baseline).toMatch(/create or replace function public\.fn_vocabulario_de_tags_operar\(/);
    const signatures = [
      ...baseline.matchAll(
        /revoke execute on function public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text, text\) from public, anon;/g,
      ),
    ];
    expect(signatures.at(-1)).not.toBeUndefined();
    expect(baseline).not.toMatch(/fn_vocabulario_de_tags_operar\(uuid, text, text, text\)/);
  });

  it("0336 adds the color: drop of the old signature, action and validation", () => {
    const color = "supabase/migrations/20260919190000_0336_cor_das_etiquetas.sql";
    expect(existsSync(join(root, color))).toBe(true);
    const sql = read(color);
    expect(sql).toMatch(/drop function if exists public\.fn_vocabulario_de_tags_operar\(uuid, text, text, text\);/);
    expect(sql).toMatch(/p_cor text default null/);
    expect(sql).toMatch(/'definir_cor'/);
    expect(sql).toMatch(/cor_invalida/);
    const baseline = read("supabase/baseline.sql");
    expect(baseline).toMatch(/p_cor text default null/);
    expect(baseline).toMatch(/'definir_cor'/);
  });

  it("MANIFEST points to migration, like the sisters", () => {
    const manifest = read("supabase/migrations/MANIFEST.md");

    expect(manifest).toContain("20260915213849");
    expect(manifest).toContain("0264_vocabulario_de_tags");
  });

  it("the screen is in NAV_CATALOG, for manager, and the page exists", () => {
    const catalog = read("lib/navigation/catalogo.ts");
    expect(catalog).toMatch(/href: "\/app\/settings\/tags"/);
    expect(catalog).toMatch(/minRole: "manager"/);
    expect(existsSync(join(root, "app/app/settings/tags/page.tsx"))).toBe(true);
  });

  it("the screen ceiling is the SAME `limit` as in SQL — and the screen warns you when you hit it", () => {
    const sql = read(MIGRATION);
    const ceiling = /limit (\d+);/.exec(sql)?.[1];
    expect(ceiling, "a função precisa ter um `limit` explícito").toBeDefined();

    const panel = read("app/app/settings/tags/_dashboard.tsx");
    expect(panel).toContain(`const TETO_DA_LISTA = ${ceiling};`);
    expect(panel).toContain("tags.length >= TETO_DA_LISTA");

    expect(panel).toContain(`Showing the first ${ceiling} tags`);
  });

  it("the route uses ok()/fail(), requires manager and calls the transactional operation", () => {
    const route = read("app/api/v1/tags/vocabulario/route.ts");
    expect(route).toMatch(/from "@\/lib\/api\/wrappers"/);
    expect(route).toContain('requireRole("manager"');
    expect(route).toContain('rpc("fn_vocabulario_de_tags", {');
    expect(route).toContain('rpc("fn_vocabulario_de_tags_operar"');
  });
});
