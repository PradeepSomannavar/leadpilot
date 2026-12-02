import { beforeAll, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  lastLine,
  seedGov,
  sql,
  writeCountAs,
} from "./gov-helpers";

const ORG_B = "cccccccc-9999-4000-8000-00000000d0b0";
const CONTRACT = "cccccccc-9999-4000-8000-00000000d001";
const CONTRACT_WITH_PAID = "cccccccc-9999-4000-8000-00000000d002";
const CONTRACT_DISCARD = "cccccccc-9999-4000-8000-00000000d003";
const CONTRATOOTHERORG = "cccccccc-9999-4000-8000-00000000d004";
const PENDING = "cccccccc-9999-4000-8000-00000000d011";
const PAID = "cccccccc-9999-4000-8000-00000000d012";
const PENDING_DISCARD = "cccccccc-9999-4000-8000-00000000d013";

function exists(table: string, id: string): boolean {
  return lastLine(sql(`select exists(select 1 from public.${table} where id = '${id}')::text;`)) === "true";
}

function statusOf(installment: string): string {
  return lastLine(sql(`select status from public.honorarios_parcelas where id = '${installment}';`));
}

beforeAll(() => {
  seedGov();
  sql(`
    select public.fn_honorarios_provisionar();

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_B}', 'honorarios-rls-b', 'Honorarios RLS B', 'Hon RLS B')
      on conflict (id) do nothing;
    insert into public.honorarios_contratos (id, organization_id, modelo, valor_fixo_cents) values
      ('${CONTRACT}', '${GOV_ORG}', 'fixo', 300000),
      ('${CONTRACT_WITH_PAID}', '${GOV_ORG}', 'fixo', 300000),
      ('${CONTRACT_DISCARD}', '${GOV_ORG}', 'fixo', 300000),
      ('${CONTRATOOTHERORG}', '${ORG_B}', 'fixo', 300000)
      on conflict (id) do nothing;
    insert into public.honorarios_parcelas (id, organization_id, contrato_id, numero, vencimento, valor_cents, status) values
      ('${PENDING}', '${GOV_ORG}', '${CONTRACT}', 1, '2026-10-01', 100000, 'pendente'),
      ('${PENDING_DISCARD}', '${GOV_ORG}', '${CONTRACT}', 2, '2026-11-01', 100000, 'pendente'),
      ('${PAID}', '${GOV_ORG}', '${CONTRACT_WITH_PAID}', 1, '2026-10-01', 100000, 'pago')
      on conflict (id) do nothing;
  `);
});

describe("viewer and agent don't delete anything", () => {
  for (const [role, user] of [
    ["viewer", GOV_VIEWER],
    ["agent", GOV_AGENT_A],
  ] as const) {
    it(`⭐ ${role} does not delete contracts, pending installments, or paid installments`, () => {
      expect(writeCountAs(user, `delete from public.honorarios_contratos where id = '${CONTRACT}'`)).toBe(0);
      expect(writeCountAs(user, `delete from public.honorarios_contratos where id = '${CONTRACT_WITH_PAID}'`)).toBe(0);
      expect(writeCountAs(user, `delete from public.honorarios_parcelas where id = '${PENDING}'`)).toBe(0);
      expect(writeCountAs(user, `delete from public.honorarios_parcelas where id = '${PAID}'`)).toBe(0);

      expect(exists("honorarios_contratos", CONTRACT)).toBe(true);
      expect(exists("honorarios_contratos", CONTRACT_WITH_PAID)).toBe(true);
      expect(exists("honorarios_parcelas", PENDING)).toBe(true);
      expect(exists("honorarios_parcelas", PAID)).toBe(true);
    });

    it(`${role} does not create or edit`, () => {
      expect(
        writeCountAs(user, `insert into public.honorarios_contratos (organization_id, modelo, valor_fixo_cents) values ('${GOV_ORG}', 'fixo', 1)`),
      ).toBe(0);
      expect(writeCountAs(user, `update public.honorarios_parcelas set valor_cents = 1 where id = '${PENDING}'`)).toBe(0);
    });

    it(`${role} reads (GET is viewer) — positive control`, () => {
      expect(
        Number(
          lastLine(
            sql(`
              set role authenticated;
              select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
              select count(*) from public.honorarios_parcelas where id in ('${PENDING}', '${PAID}');
            `),
          ),
        ),
      ).toBe(2);
    });
  }
});

describe("installment paid: neither manager deletes or rewrites the session", () => {
  it("⭐ manager does not delete the installment paid nor the contract that has it", () => {
    expect(writeCountAs(GOV_MANAGER, `delete from public.honorarios_parcelas where id = '${PAID}'`)).toBe(0);
    expect(writeCountAs(GOV_MANAGER, `delete from public.honorarios_contratos where id = '${CONTRACT_WITH_PAID}'`)).toBe(0);
    expect(exists("honorarios_parcelas", PAID)).toBe(true);
    expect(exists("honorarios_contratos", CONTRACT_WITH_PAID)).toBe(true);
  });

  it("⭐ manager does not return the pending payment (it would be paying twice)", () => {
    expect(writeCountAs(GOV_MANAGER, `update public.honorarios_parcelas set status = 'pendente' where id = '${PAID}'`)).toBe(0);
    expect(statusOf(PAID)).toBe("pago");
  });

  it("⭐ manager does not mark installment as paid by hand (no cash entry)", () => {
    expect(writeCountAs(GOV_MANAGER, `update public.honorarios_parcelas set status = 'pago' where id = '${PENDING}'`)).toBe(0);
    expect(
      writeCountAs(
        GOV_MANAGER,
        `insert into public.honorarios_parcelas (organization_id, contrato_id, numero, vencimento, valor_cents, status) values ('${GOV_ORG}', '${CONTRACT}', 9, '2026-12-01', 1, 'pago')`,
      ),
    ).toBe(0);
    expect(statusOf(PENDING)).toBe("pendente");
  });

  it("⭐ manager does not suspend installments in another organization’s contract", () => {
    expect(
      writeCountAs(
        GOV_MANAGER,
        `insert into public.honorarios_parcelas (organization_id, contrato_id, numero, vencimento, valor_cents) values ('${GOV_ORG}', '${CONTRATOOTHERORG}', 1, '2026-12-01', 1)`,
      ),
    ).toBe(0);
  });
});

describe("manager writes (routes are manager) — positive control", () => {
  it("creates contract and installment, edits the pending one, deletes the pending one and the contract with no installment paid", () => {
    expect(
      writeCountAs(GOV_MANAGER, `insert into public.honorarios_contratos (organization_id, modelo, valor_fixo_cents) values ('${GOV_ORG}', 'fixo', 1)`),
    ).toBe(1);
    expect(
      writeCountAs(
        GOV_MANAGER,
        `insert into public.honorarios_parcelas (organization_id, contrato_id, numero, vencimento, valor_cents) values ('${GOV_ORG}', '${CONTRACT}', 3, '2026-12-01', 1)`,
      ),
    ).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `update public.honorarios_parcelas set status = 'atrasado' where id = '${PENDING}'`)).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `delete from public.honorarios_parcelas where id = '${PENDING_DISCARD}'`)).toBe(1);
    expect(writeCountAs(GOV_MANAGER, `delete from public.honorarios_contratos where id = '${CONTRACT_DISCARD}'`)).toBe(1);
  });
});
