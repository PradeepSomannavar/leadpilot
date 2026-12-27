import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "19070000-6666-4000-8000-0000000000c1";
const CWITHOUT = "19070000-5555-4000-8000-0000000000c1";
const C_WITH = "19070000-5555-4000-8000-0000000000c2";
const C_VIZ = "19070000-5555-4000-8000-0000000000c3";
const PIX = "19070000-4444-4000-8000-0000000000c1";

function cascata(contact: string): string {
  return sql(`select (public.fn_lgpd_cascade_redact_contact('${ORG}', '${contact}', gen_random_uuid()) -> 'counts')::text;`);
}

function attemptOperation(script: string): string {
  try {
    return `OK:${sql(script)}`;
  } catch (e) {
    return `ERRO:${(e as { stderr?: string }).stderr ?? String(e)}`;
  }
}

function audited(contact: string): string {
  return sql(`select (metadata -> 'cascaded_to')::text from public.api_audit_log
                where action = 'lgpd.redact_executed' and resource_id = '${contact}'
                order by created_at desc limit 1;`);
}

describe("LGPD cascade counts module sections", () => {
  it("WITHOUT the module: no section key and no error", () => {
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'tri-1907-cont', 'Tri 1907 cont', 'Tri 1907 cont') on conflict (id) do nothing;
      insert into public.contacts (id, organization_id, name) values
        ('${CWITHOUT}', '${ORG}', 'Sem Modulo'),
        ('${C_WITH}', '${ORG}', 'Com Modulo'),
        ('${C_VIZ}', '${ORG}', 'Vizinha')
        on conflict (id) do nothing;
    `);
    expect(sql(`select coalesce(to_regclass('public.sales')::text, 'ausente');`)).toBe("ausente");
    const counts = JSON.parse(cascata(CWITHOUT)) as Record<string, number>;
    expect(counts.contacts, "controle: a cascata rodou").toBe(1);
    expect(counts).not.toHaveProperty("sales");
  });

  it("WITH the module: sales = all commands from contact (3), like step 6c of main", () => {
    sql("select public.fn_financeiro_provisionar();");
    sql(`
      insert into public.payment_methods (id, organization_id, name) values ('${PIX}', '${ORG}', 'Pix');
      insert into public.sales (organization_id, number, contact_id, payment_method_id, status, total_cents, notes)
      values
        ('${ORG}', 1, '${C_WITH}', '${PIX}', 'finalized', 100, 'a'),
        ('${ORG}', 2, '${C_WITH}', null, 'cancelled', 200, null),
        ('${ORG}', 3, '${C_WITH}', '${PIX}', 'finalized', 300, 'c'),
        ('${ORG}', 4, '${C_VIZ}', '${PIX}', 'finalized', 400, 'vizinha');
    `);
    const counts = JSON.parse(cascata(C_WITH)) as Record<string, number>;
    expect(counts.sales, "comandas do contato, sem a vizinha").toBe(3);
    expect((JSON.parse(audited(C_WITH)) as Record<string, number>).sales, "a evidência no audit").toBe(3);
  });

  it("section with empty link: the error is still the NAME of the trigger (D8), not the count", () => {

    const r = attemptOperation(`
      begin;
      create table public.zz_sonda_1907 (organization_id uuid, contact_id uuid, t text);
      insert into public.modulo_secoes_lgpd (modulo, tabela, ligacao, colunas)
        values ('zz1907', 'zz_sonda_1907', '', '{t}');
      select public.fn_lgpd_cascade_redact_contact('${ORG}', '${C_VIZ}', gen_random_uuid());
      commit;
    `);
    expect(r).toContain("modulo_secao_invalida");
    expect(r).toContain("zz1907/zz_sonda_1907");
    expect(sql(`select coalesce(to_regclass('public.zz_sonda_1907')::text, 'ausente');`)).toBe("ausente");
  });
});
