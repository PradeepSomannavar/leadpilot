import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "a4a4a4a4-0000-4000-8000-000000000001";
const ORG_B = "a4a4a4a4-0000-4000-8000-000000000002";
const MANAGER = "a4a4a4a4-1111-4000-8000-000000000001";
const ACCOUNT = "a4a4a4a4-2222-4000-8000-000000000001";
const ACCOUNT_B = "a4a4a4a4-2222-4000-8000-000000000002";
const CONTRACT = "a4a4a4a4-3333-4000-8000-000000000001";
const INSTALLMENT_SEQ = "a4a4a4a4-4444-4000-8000-000000000001";
const INSTALLMENT_RACE = "a4a4a4a4-4444-4000-8000-000000000002";
const PARCELAOTHERCONTA = "a4a4a4a4-4444-4000-8000-000000000003";

const execFileP = promisify(execFile);
const container = process.env.TEST_DB_CONTAINER ?? "";

const ASGERENTE = `
  set role authenticated;
  select set_config('request.jwt.claims', '{"sub":"${MANAGER}","role":"authenticated"}', false);
`;

function pay(installment: string, account: string): string {
  return `select public.fn_honorarios_parcela_pagar('${ORG}'::uuid, '${installment}'::uuid, '${account}'::uuid)::text;`;
}


async function session(script: string): Promise<{ ok: boolean; saida: string }> {
  try {
    const { stdout } = await execFileP(
      "docker",
      ["exec", "-i", container, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-tA", "-c", script],
      { encoding: "utf8" },
    );
    return { ok: true, saida: stdout };
  } catch (error) {
    const e = error as { stderr?: string; message?: string };
    return { ok: false, saida: e.stderr ?? e.message ?? "" };
  }
}

function releasesOf(installment: string): number {
  return Number(
    lastLine(
      sql(`
        select count(*) from public.financial_entries fe
         where fe.organization_id = '${ORG}'
           and fe.description = (select format('Parcela %s de honorários', numero)
                                   from public.honorarios_parcelas where id = '${installment}');
      `),
    ),
  );
}

beforeAll(() => {
  sql(`
    select public.fn_honorarios_provisionar();

    insert into auth.users (id, email) values
      ('${MANAGER}', 'honorarios-pagar@invariant.test') on conflict (id) do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'honorarios-pagar-a', 'Honorarios Pagar A', 'Hon A'),
      ('${ORG_B}', 'honorarios-pagar-b', 'Honorarios Pagar B', 'Hon B')
      on conflict (id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${MANAGER}', '${ORG}', 'manager', now()) on conflict do nothing;
    insert into public.financial_accounts (id, organization_id, name) values
      ('${ACCOUNT}', '${ORG}', 'Caixa A'),
      ('${ACCOUNT_B}', '${ORG_B}', 'Caixa B')
      on conflict (id) do nothing;
    insert into public.honorarios_contratos (id, organization_id, modelo, valor_fixo_cents) values
      ('${CONTRACT}', '${ORG}', 'fixo', 300000) on conflict (id) do nothing;
    insert into public.honorarios_parcelas (id, organization_id, contrato_id, numero, vencimento, valor_cents) values
      ('${INSTALLMENT_SEQ}', '${ORG}', '${CONTRACT}', 1, '2026-10-01', 100000),
      ('${INSTALLMENT_RACE}', '${ORG}', '${CONTRACT}', 2, '2026-11-01', 100000),
      ('${PARCELAOTHERCONTA}', '${ORG}', '${CONTRACT}', 3, '2026-12-01', 100000)
      on conflict (id) do nothing;
  `);
});

describe("fn_honorarios_parcela_pagar — one installment, one release", () => {
  it("pay once; the second call is refused and does not launch again", () => {
    const first = JSON.parse(lastLine(sql(`${ASGERENTE} ${pay(INSTALLMENT_SEQ, ACCOUNT)}`)));
    expect(first).toMatchObject({ id: INSTALLMENT_SEQ, status: "pago" });
    expect(releasesOf(INSTALLMENT_SEQ)).toBe(1);

    expect(() => sql(`${ASGERENTE} ${pay(INSTALLMENT_SEQ, ACCOUNT)}`)).toThrow(/parcela_ja_paga/);
    expect(releasesOf(INSTALLMENT_SEQ)).toBe(1);
  });

  it("two simultaneous payments (double click) launch ONE time", async () => {
    const first = session(`begin; ${ASGERENTE} ${pay(INSTALLMENT_RACE, ACCOUNT)} select pg_sleep(2); commit;`);
    await new Promise((r) => setTimeout(r, 600));
    const second = session(`${ASGERENTE} ${pay(INSTALLMENT_RACE, ACCOUNT)}`);

    const [r1, r2] = await Promise.all([first, second]);
    expect(r1.ok, r1.saida).toBe(true);
    expect(r2.ok).toBe(false);
    expect(r2.saida).toMatch(/parcela_ja_paga/);
    expect(releasesOf(INSTALLMENT_RACE)).toBe(1);
  });

  it("account from another organization is declined, and nothing enters the cash register", () => {
    expect(() => sql(`${ASGERENTE} ${pay(PARCELAOTHERCONTA, ACCOUNT_B)}`)).toThrow(/conta_invalida/);
    expect(releasesOf(PARCELAOTHERCONTA)).toBe(0);
    expect(
      lastLine(sql(`select status from public.honorarios_parcelas where id = '${PARCELAOTHERCONTA}';`)),
    ).toBe("pendente");
  });
});
