import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

const ORG = "19070000-6666-4000-8000-000000000001";
const CWITHOUT = "19070000-5555-4000-8000-000000000001";
const C_WITH = "19070000-5555-4000-8000-000000000002";
const C_VIZ = "19070000-5555-4000-8000-000000000003";
const PIX = "19070000-4444-4000-8000-000000000001";

const V_REASONS = "19070000-3333-4000-8000-000000000001";
const V_NULOS = "19070000-3333-4000-8000-000000000002";
const V_NOTES = "19070000-3333-4000-8000-000000000004";
const VV = "19070000-3333-4000-8000-000000000003";

const BEFORE = "2020-01-01T00:00:00Z";

const FIN = 1767348000;
const CANC = 1767434400;
const EST = 1767520800;
const CREATED = 1577836800;


function texts(id: string): string {
  return sql(`select concat_ws('|', coalesce(notes,'NULL'), coalesce(cancel_reason,'NULL'),
                                coalesce(reverse_reason,'NULL'))
                from public.sales where id = '${id}';`);
}


function preserved(id: string): string {
  return sql(`select concat_ws('|', total_cents, status, contact_id, currency,
                                coalesce(extract(epoch from finalized_at)::bigint::text, 'NULL'),
                                coalesce(extract(epoch from cancelled_at)::bigint::text, 'NULL'),
                                coalesce(extract(epoch from reversed_at)::bigint::text, 'NULL'),
                                extract(epoch from created_at)::bigint)
                from public.sales where id = '${id}';`);
}

function stampChanged(id: string): string {
  return sql(`select (updated_at > '${BEFORE}'::timestamptz)::text from public.sales where id = '${id}';`);
}

describe("command and anonymization", () => {
  it("WITHOUT the module: sales does not exist and anonymizing the contact works", () => {
    sql(`
      insert into public.organizations (id, slug, legal_name, display_name)
        values ('${ORG}', 'tri-1907', 'Tri 1907', 'Tri 1907') on conflict (id) do nothing;
      insert into public.contacts (id, organization_id, name) values
        ('${CWITHOUT}', '${ORG}', 'Sem Modulo'),
        ('${C_WITH}', '${ORG}', 'Com Modulo'),
        ('${C_VIZ}', '${ORG}', 'Vizinha')
        on conflict (id) do nothing;
    `);
    expect(sql(`select coalesce(to_regclass('public.sales')::text, 'ausente');`)).toBe("ausente");
    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${CWITHOUT}', gen_random_uuid());`);
    expect(sql(`select is_anonymized::text from public.contacts where id = '${CWITHOUT}';`)).toBe("true");
  });

  it("WITH the module: the effect is that of step 6c of main — notes NULL, filled motif becomes '[redacted]', null becomes null", () => {
    sql("select public.fn_financeiro_provisionar();");
    sql(`
      insert into public.payment_methods (id, organization_id, name)
        values ('${PIX}', '${ORG}', 'Pix') on conflict (id) do nothing;
      insert into public.sales (id, organization_id, number, contact_id, payment_method_id, status,
                                total_cents, notes, cancel_reason, reverse_reason,
                                finalized_at, cancelled_at, reversed_at, created_at, updated_at)
      values
        ('${V_REASONS}', '${ORG}', 1, '${C_WITH}', null, 'cancelled', 12345, 'Maria alergica a X',
         'Maria desistiu', 'Maria pediu estorno',
         '2026-01-02T10:00:00Z', '2026-01-03T10:00:00Z', '2026-01-04T10:00:00Z', '${BEFORE}', '${BEFORE}'),
        ('${V_NULOS}', '${ORG}', 2, '${C_WITH}', '${PIX}', 'finalized', 500, null, null, null,
         '2026-01-02T10:00:00Z', null, null, '${BEFORE}', '${BEFORE}'),
        ('${V_NOTES}', '${ORG}', 4, '${C_WITH}', '${PIX}', 'finalized', 777, 'Maria prefere manha', null, null,
         '2026-01-02T10:00:00Z', null, null, '${BEFORE}', '${BEFORE}'),
        ('${VV}', '${ORG}', 3, '${C_VIZ}', '${PIX}', 'finalized', 999, 'nota da vizinha', 'motivo da vizinha', null,
         '2026-01-02T10:00:00Z', null, null, '${BEFORE}', '${BEFORE}')
      on conflict (id) do nothing;
    `);

    expect(texts(V_REASONS)).toBe("Maria alergica a X|Maria desistiu|Maria pediu estorno");
    expect(stampChanged(V_REASONS)).toBe("false");

    sql(`select public.fn_lgpd_cascade_redact_contact('${ORG}', '${C_WITH}', gen_random_uuid());`);

    expect(texts(V_REASONS), "motivos preenchidos viram '[redigido]' (main 6c)").toBe(
      "NULL|[redigido]|[redigido]",
    );
    expect(texts(V_NULOS), "motivo nulo continua nulo — nada é inventado").toBe("NULL|NULL|NULL");
    expect(texts(V_NOTES)).toBe("NULL|NULL|NULL");

    expect(preserved(V_REASONS)).toBe(`12345|cancelled|${C_WITH}|BRL|${FIN}|${CANC}|${EST}|${CREATED}`);
    expect(preserved(V_NULOS)).toBe(`500|finalized|${C_WITH}|BRL|${FIN}|NULL|NULL|${CREATED}`);
    expect(preserved(V_NOTES)).toBe(`777|finalized|${C_WITH}|BRL|${FIN}|NULL|NULL|${CREATED}`);

    for (const v of [V_REASONS, V_NULOS, V_NOTES]) {
      expect(stampChanged(v), `updated_at da comanda ${v} recebe now() (main 6c)`).toBe("true");
    }


    expect(texts(VV)).toBe("nota da vizinha|motivo da vizinha|NULL");
    expect(stampChanged(VV)).toBe("false");
  });
});
