import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const BASELINE = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const MIGRATION = readFileSync(
  join(process.cwd(), "supabase", "migrations", "20260923210000_0394_fluxos_de_atendimento_base.sql"),
  "utf8",
);
const REAPONTA =
  "update public.followup_enrollments t set contact_id = c.is_merged_into from public.contacts c where t.contact_id = c.id and c.is_merged_into is not null;";

describe("fusion by ninth digit × living script", () => {
  it("over live script is terminated BEFORE repointing followup_enrollments", () => {
    const dedup = BASELINE.indexOf("-- Roteiro de atendimento vivo ('coletando', 0394): UM por contato");
    const reaponta = BASELINE.indexOf(REAPONTA);
    expect(dedup).toBeGreaterThan(0);
    expect(reaponta).toBeGreaterThan(dedup);

    expect(BASELINE.lastIndexOf("update public.followup_enrollments t set contact_id", dedup)).toBe(-1);
  });
});

describe("immutable surface and manual-only script", () => {
  const scan = BASELINE.indexOf("-- ---- VARREDURA anon:");
  it.each([
    "add constraint followup_flow_pointers_roteiro_so_manual",
    "create trigger trg_superficie_do_fluxo_imutavel",
    "create trigger trg_enrollment_superficie_coerente",
  ])("%s — in migration and appendix, before anon scan", (excerpt) => {
    expect(MIGRATION).toContain(excerpt);
    const inBaseline = BASELINE.indexOf(excerpt);
    expect(inBaseline).toBeGreaterThan(0);
    expect(inBaseline).toBeLessThan(scan);
  });
});

describe("the script ends with human, no opt-out and on time (0397)", () => {
  const MIGRATION_0397 = readFileSync(
    join(process.cwd(), "supabase", "migrations", "20260923230000_0397_roteiro_encerra_com_humano_e_prazo.sql"),
    "utf8",
  );
  const scan = BASELINE.indexOf("-- ---- VARREDURA anon:");
  it.each([
    "create trigger trg_contato_encerra_roteiro_com_humano_ou_opt_out",
    "create or replace function public.fn_encerrar_roteiros_vencidos(",
    "revoke execute on function public.fn_encerrar_roteiros_vencidos(int) from anon;",
    "revoke execute on function public.fn_encerrar_roteiros_vencidos(int) from authenticated;",
  ])("%s — in migration and appendix, before anon scan", (excerpt) => {
    expect(MIGRATION_0397).toContain(excerpt);
    const inBaseline = BASELINE.indexOf(excerpt);
    expect(inBaseline).toBeGreaterThan(0);
    expect(inBaseline).toBeLessThan(scan);
  });
});

