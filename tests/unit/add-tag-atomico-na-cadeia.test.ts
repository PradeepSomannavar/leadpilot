import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");
const MIGRATION = "supabase/migrations/20261019000001_0682_add_tag_atomico_entre_eventos.sql";
const CABECALHO = "-- ---- o add_tag junta no UPDATE, sob a trava da linha (migration 0682, #2888) ----";
const VARREDURA = "-- ---- VARREDURA anon: função nova nasce exposta em quem ATUALIZA (migration 0116) ----";

const lerMigration = () => readFileSync(join(RAIZ, MIGRATION), "utf8");
const lerBaseline = () => readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");

describe("o add_tag atômico (#2888) no schema", () => {
  it("controle: a migration existe e não está vazia", () => {
    expect(existsSync(join(RAIZ, MIGRATION))).toBe(true);
    expect(lerMigration().length).toBeGreaterThan(2000);
  });

  it("⭐ as DUAS funções de junção nascem na migration, uma por tabela", () => {
    const sql = lerMigration();
    expect(sql).toMatch(/-- manifest: \S/);
    for (const assinatura of [
      "create or replace function public.fn_lead_adicionar_etiquetas(\n  p_org uuid,\n  p_lead uuid,\n  p_etiquetas text[]\n)",
      "create or replace function public.fn_contato_adicionar_etiquetas(\n  p_org uuid,\n  p_contato uuid,\n  p_etiquetas text[]\n)",
    ]) {
      expect(sql).toContain(assinatura);
    }
  });

  it("⭐ a junção é DENTRO do UPDATE, com RETURNING — não uma lista montada fora", () => {
    const sql = lerMigration();
    // A instrução que decide: duas ocorrências (uma por tabela).
    expect(sql.match(/set tags = coalesce\(tags, '\{\}'::text\[\]\)\n\s*\|\| array\(select unnest\(p_etiquetas\) except select unnest\(coalesce\(tags, '\{\}'::text\[\]\)\)\),/g)).toHaveLength(2);
    expect(sql.match(/returning tags into v_depois;/g)).toHaveLength(2);
    // E os dois ramos de escrita batem no filtro de organização da própria linha.
    expect(sql.match(/where organization_id = p_org and id = p_(lead|contato)\n\s*returning tags/g)).toHaveLength(2);
  });

  it("⭐ EXECUTE só para service_role, e revogado de public/anon/authenticated", () => {
    const sql = lerMigration();
    // Uma linha `security definer` por cabeçalho de função — o texto do
    // `-- manifest:` também cita a expressão, e não conta como definição.
    expect(sql.match(/^security definer$/gm)).toHaveLength(2);
    expect(sql).toContain("from public, anon, authenticated;");
    for (const f of ["fn_lead_adicionar_etiquetas", "fn_contato_adicionar_etiquetas"]) {
      expect(sql).toContain(`revoke all on function public.${f}(uuid, uuid, text[]) from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${f}(uuid, uuid, text[]) to service_role;`);
    }
  });

  it("⭐ o apêndice do baseline espelha a migration, sem uma única diferença", () => {
    const migration = lerMigration();
    const baseline = lerBaseline();

    const corpo = migration.slice(migration.indexOf(CABECALHO));
    expect(corpo.length).toBeGreaterThan(2000);
    expect(
      baseline.includes(corpo),
      "o corpo da migration não aparece inteiro no baseline — o self-host aplica só o baseline e ficaria sem a junção atômica",
    ).toBe(true);
    // Uma vez só: cópia dupla significaria bloco velho esquecido no arquivo.
    expect(baseline.split(corpo)).toHaveLength(2);
  });

  it("⭐ o bloco vem ANTES da varredura anon — função nova nasce exposta", () => {
    const baseline = lerBaseline();
    const bloco = baseline.indexOf(CABECALHO);
    const varredura = baseline.indexOf(VARREDURA);
    expect(bloco).toBeGreaterThan(-1);
    expect(varredura).toBeGreaterThan(-1);
    expect(bloco).toBeLessThan(varredura);
  });

  it("⭐ a ação usa as duas funções — e não grava mais uma lista montada no app", () => {
    const acao = readFileSync(join(RAIZ, "lib", "automation", "actions", "add-tag.ts"), "utf8");
    expect(acao).toContain('"fn_lead_adicionar_etiquetas"');
    expect(acao).toContain('"fn_contato_adicionar_etiquetas"');
    // O que a #2888 tirou de lá: a releitura + o `update({ tags: ... })` do
    // PostgREST, que mandava um valor pronto calculado a partir da leitura.
    expect(acao).not.toMatch(/\.from\([^)]*\)\s*\n?\s*\.update\(\{\s*tags/);
  });
});
