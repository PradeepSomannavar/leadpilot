import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import {
  chaveDeCobranca, comoServidor as asServidor, criarOrg as createOrg, criarPlano as createPlano, criarUsuarios as createUsuarios, erroDe as errorDe, numero, tornarPlatformAdmin, uuid, valor as value,
} from "./cobranca-helpers";

const P = "c0b00660-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const CUSTOMER = uuid(P, 101);
const OWNER = uuid(P, 102);
const PADRAO = uuid(P, 901);
const OFFERED = uuid(P, 902);
const WITHOUTTESTE = uuid(P, 903);


function signature(orgId: string): string {
  return value(`select coalesce((select estado || '|' || plano_id || '|' || round(extract(epoch from (trial_ate - created_at)) / 86400)
                  from public.cobranca_assinaturas where organization_id = '${orgId}'), 'isenta');`);
}
const status = (orgId: string) =>
  value(`select status || '|' || coalesce(suspended_kind, '-') from public.organizations where id = '${orgId}';`);
const exists = (orgId: string) => numero(`select count(*) from public.organizations where id = '${orgId}';`);

function orgWithChoice(id: string, plan: string): string {
  return `insert into public.organizations (id, slug, legal_name, display_name, created_by, settings)
            values ('${id}', 'cob-entrada-${id.slice(-3)}', 'x', 'x', '${CUSTOMER}', '{"cobranca_signup_plan_id": "${plan}"}'::jsonb)`;
}


function withPlans(p: { padrao: string | null; oferecidos: string[] }, fn: () => void): void {

  sql(`update public.cobranca_planos set padrao_no_cadastro = false;
       update public.cobranca_planos set padrao_no_cadastro = true where id::text = '${p.padrao ?? ""}';
       update public.cobranca_planos
          set oferecido_ao_cliente = (id::text = any (array[${p.oferecidos.map((o) => `'${o}'`).join(",") || "''"}]::text[]));`);
  try {
    fn();
  } finally {
    sql(`update public.cobranca_planos set padrao_no_cadastro = false, oferecido_ao_cliente = true;
         update public.cobranca_planos set padrao_no_cadastro = true where id = '${PADRAO}';`);
  }
}

beforeAll(() => {
  createUsuarios([
    [CUSTOMER, "cliente-entrada-0660@invariant.test"],
    [OWNER, "dono-entrada-0660@invariant.test"],
  ]);
  tornarPlatformAdmin(OWNER, "full", OWNER);
  createPlano({ id: PADRAO, nome: "Sign-up", trialDias: 7, padrao: true });
  createPlano({ id: OFFERED, nome: "Oferecido", trialDias: 30 });
  createPlano({ id: WITHOUTTESTE, nome: "Sem teste grátis", trialDias: 0 });
  chaveDeCobranca("ligado");
});

describe("0679 — entry paid upon creation of the organization", () => {
  it("⭐ 0-day plan (standard): starts on an expired trial, SUSPENDED due to charges and pending entry", () => {
    withPlans({ padrao: WITHOUTTESTE, oferecidos: [WITHOUTTESTE] }, () => createOrg(org(1), "cob-entrada-1", CUSTOMER));
    expect(signature(org(1))).toBe(`trial|${WITHOUTTESTE}|0`);
    expect(status(org(1))).toBe("suspended|cobranca");
    expect(value(`select pagamento_inicial_pendente::text from public.cobranca_assinaturas where organization_id = '${org(1)}';`)).toBe("true");
  });

  it("plan with trial days: active, without pending entry (the control case above)", () => {
    createOrg(org(2), "cob-entrada-2", CUSTOMER);
    expect(signature(org(2))).toBe(`trial|${PADRAO}|7`);
    expect(status(org(2))).toBe("active|-");
    expect(value(`select pagamento_inicial_pendente::text from public.cobranca_assinaturas where organization_id = '${org(2)}';`)).toBe("false");
  });

  it("⭐ fn_create_tenant_with_owner with 0-day plan: the owner's org is also suspended", () => {
    const body = JSON.stringify({ display_name: "Entrada 3", slug: "cob-entrada-tenant-3", owner_email: "dono-real-3-0660@invariant.test", plano_id: WITHOUTTESTE });
    const id = value(asServidor(`select public.fn_create_tenant_with_owner('${OWNER}', '${uuid(P, 503)}', '${body}'::jsonb, 'abcd')->>'id'`));
    expect(signature(id)).toBe(`trial|${WITHOUTTESTE}|0`);
    expect(status(id)).toBe("suspended|cobranca");
  });

  it("⭐ plan chosen during registration: the chosen one applies, and the transitional field disappears from settings", () => {
    sql(`${orgWithChoice(org(4), OFFERED)};`);
    expect(signature(org(4))).toBe(`trial|${OFFERED}|30`);
    expect(value(`select (settings ? 'cobranca_signup_plan_id')::text from public.organizations where id = '${org(4)}';`)).toBe("false");
  });

  it("⭐ chosen plan that is (no longer) offered: it counts as no choice and the org is born in the STANDARD, without the field", () => {
    withPlans({ padrao: PADRAO, oferecidos: [PADRAO] }, () => sql(`${orgWithChoice(org(5), OFFERED)};`));
    expect(signature(org(5))).toBe(`trial|${PADRAO}|7`);
    expect(value(`select (settings ? 'cobranca_signup_plan_id')::text from public.organizations where id = '${org(5)}';`)).toBe("false");
  });

  it("plan chosen invalid and without standard (with offered): the same refusal as those who did not choose — mandatory_plan", () => {
    withPlans({ padrao: null, oferecidos: [OFFERED] }, () => {
      expect(errorDe(orgWithChoice(org(10), WITHOUTTESTE))).toContain("plano_obrigatorio");
      expect(errorDe(orgWithChoice(org(11), "nao-e-uuid"))).toContain("plano_obrigatorio");
    });
    expect(exists(org(10)) + exists(org(11))).toBe(0);
  });
});

describe("doc 146, option B — those who have no plan continue as before", () => {
  it("⭐ without any plan (neither standard nor offered): the client creates the org and it is born free", () => {
    withPlans({ padrao: null, oferecidos: [] }, () => createOrg(org(6), "cob-entrada-6", CUSTOMER));
    expect(exists(org(6))).toBe(1);
    expect(signature(org(6))).toBe("isenta");
    expect(status(org(6))).toBe("active|-");
  });

  it("⭐ plan offered and without standard: registration without choice is refused with obligatory_plan", () => {
    withPlans({ padrao: null, oferecidos: [OFFERED] }, () => {
      expect(errorDe(`insert into public.organizations (id, slug, legal_name, display_name, created_by)
        values ('${org(7)}', 'cob-entrada-7', 'x', 'x', '${CUSTOMER}')`)).toContain("plano_obrigatorio");
    });
    expect(exists(org(7))).toBe(0);
  });

  it("plan offered only ARCHIVED does not count: continues without any plan and is born exempt", () => {
    sql(`update public.cobranca_planos set arquivado_em = now() where id = '${OFFERED}';`);
    try {
      withPlans({ padrao: null, oferecidos: [OFFERED] }, () => createOrg(org(8), "cob-entrada-8", CUSTOMER));
    } finally {
      sql(`update public.cobranca_planos set arquivado_em = null where id = '${OFFERED}';`);
    }
    expect(signature(org(8))).toBe("isenta");
  });

  it("with pattern: born in the pattern", () => {
    createOrg(org(9), "cob-entrada-9", CUSTOMER);
    expect(signature(org(9))).toBe(`trial|${PADRAO}|7`);
  });
});
