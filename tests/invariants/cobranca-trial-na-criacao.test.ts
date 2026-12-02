import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import {
  chaveDeCobranca, comoServidor, criarOrg, criarPlano, criarUsuarios, erroDe, numero, tornarPlatformAdmin, uuid, valor,
} from "./cobranca-helpers";

const P = "c0b00006-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const key = (n: number) => uuid(P, 500 + n);
const CUSTOMER = uuid(P, 101);
const OWNER = uuid(P, 102);
const SUPPORT = uuid(P, 103);
const EX_ADMIN = uuid(P, 104);
const PADRAO = uuid(P, 901);
const OTHER = uuid(P, 902);
const ARCHIVED = uuid(P, 903);
const TODAY = uuid(P, 904);


function signature(orgId: string): string {
  return valor(`select coalesce((select estado || '|' || plano_id || '|' || round(extract(epoch from (trial_ate - created_at)) / 86400)
                  from public.cobranca_assinaturas where organization_id = '${orgId}'), 'isenta');`);
}

function tenant(n: number, extra: Record<string, string>): string {
  const body = JSON.stringify({
    display_name: `Cob Trial ${n}`, slug: `cob-trial-tenant-${n}`, owner_email: `dono-real-${n}-0510@invariant.test`, ...extra,
  });
  return `public.fn_create_tenant_with_owner('${OWNER}', '${key(n)}', '${body}'::jsonb, 'abcd')`;
}

function switchPadrao(from: string, to: string): void {
  sql(`update public.cobranca_planos set padrao_no_cadastro = false where id = '${from}';
       update public.cobranca_planos set padrao_no_cadastro = true where id = '${to}';`);
}

beforeAll(() => {
  criarUsuarios([
    [CUSTOMER, "cliente-trial-0510@invariant.test"],
    [OWNER, "dono-trial-0510@invariant.test"],
    [SUPPORT, "suporte-trial-0510@invariant.test"],
    [EX_ADMIN, "ex-admin-trial-0510@invariant.test"],
  ]);
  tornarPlatformAdmin(OWNER, "full", OWNER);
  tornarPlatformAdmin(SUPPORT, "support_readonly", OWNER);
  tornarPlatformAdmin(EX_ADMIN, "full", OWNER);
  sql(`update public.platform_admins set revoked_at = now(), revoked_by = '${OWNER}', revoke_reason = 'fixture 0510'
        where user_id = '${EX_ADMIN}';`);
  criarPlano({ id: PADRAO, nome: "Sign-up", trialDias: 7, padrao: true });
  criarPlano({ id: OTHER, nome: "Escolhido pelo dono", trialDias: 30 });
  criarPlano({ id: ARCHIVED, nome: "Archived", trialDias: 10 });
  criarPlano({ id: TODAY, nome: "Sem teste grátis", trialDias: 0 });
  sql(`update public.cobranca_planos set arquivado_em = now() where id = '${ARCHIVED}';`);
});

describe("inv. 7 — free trial when creating the organization", () => {
  it("⭐ key on + registration plan: the customer's org is launched on a free trial with the days of the plan", () => {
    chaveDeCobranca("ligado");
    criarOrg(org(1), "cob-trial-1", CUSTOMER);
    expect(signature(org(1))).toBe(`trial|${PADRAO}|7`);
  });

  it("org created by active platform admin (full or support) does not receive a free trial; the revoked counts as a customer", () => {
    chaveDeCobranca("ligado");
    criarOrg(org(2), "cob-trial-2", OWNER);
    criarOrg(org(3), "cob-trial-3", SUPPORT);
    criarOrg(org(4), "cob-trial-4", EX_ADMIN);
    expect(signature(org(2))).toBe("isenta");
    expect(signature(org(3))).toBe("isenta");
    expect(signature(org(4))).toBe(`trial|${PADRAO}|7`);
  });

  it("⭐ key off or missing: nothing is born", () => {
    chaveDeCobranca("desligado");
    criarOrg(org(5), "cob-trial-5", CUSTOMER);
    chaveDeCobranca("ausente");
    criarOrg(org(6), "cob-trial-6", CUSTOMER);
    expect(signature(org(5))).toBe("isenta");
    expect(signature(org(6))).toBe("isenta");
  });

  it("without a CURRENT registration plan, the client does not create an organization; without an author, no signature is born", () => {
    chaveDeCobranca("ligado");
    switchPadrao(PADRAO, ARCHIVED);
    try {
      const error = erroDe(`insert into public.organizations (id, slug, legal_name, display_name, created_by)
        values ('${org(7)}', 'cob-trial-7', 'cob-trial-7', 'cob-trial-7', '${CUSTOMER}')`);
      expect(error).toContain("plano_obrigatorio");
      expect(numero(`select count(*) from public.organizations where id = '${org(7)}';`)).toBe(0);
    } finally {
      switchPadrao(ARCHIVED, PADRAO);
    }
    criarOrg(org(8), "cob-trial-8", null);
    expect(signature(org(7))).toBe("isenta");
    expect(signature(org(8))).toBe("isenta");
  });

  it("0-day registration plan: starts on a trial that has already expired (the PR 3rd rule charges)", () => {
    chaveDeCobranca("ligado");
    switchPadrao(PADRAO, TODAY);
    try {
      criarOrg(org(9), "cob-trial-9", CUSTOMER);
    } finally {
      switchPadrao(TODAY, PADRAO);
    }
    expect(signature(org(9))).toBe(`trial|${TODAY}|0`);
  });

  it("⭐ fn_create_tenant_with_owner with plano_id: free trial with the form plan, even if the author is the owner", () => {
    chaveDeCobranca("ligado");
    const id = valor(comoServidor(`select ${tenant(1, { plano_id: OTHER })}->>'id'`));
    expect(signature(id)).toBe(`trial|${OTHER}|30`);

    expect(valor(`select (settings ? 'plan')::text from public.organizations where id = '${id}';`)).toBe("false");
  });

  it("no plan_id and missing key: settings.plan saved as today and no subscription", () => {
    chaveDeCobranca("ausente");
    const id = valor(comoServidor(`select ${tenant(2, { plan: "pro" })}->>'id'`));
    expect(valor(`select settings->>'plan' from public.organizations where id = '${id}';`)).toBe("pro");
    expect(signature(id)).toBe("isenta");
  });

  it("⭐ plan_id with the switch turned off is rejected, and no organization is born", () => {
    chaveDeCobranca("desligado");
    const e = erroDe(comoServidor(`select ${tenant(3, { plano_id: OTHER })}`));
    expect(e).toContain("22023");
    expect(e).toContain("cobranca_desligada");
    expect(numero(`select count(*) from public.organizations where slug = 'cob-trial-tenant-3';`)).toBe(0);
  });

  it("archived or non-existent plan is rejected", () => {
    chaveDeCobranca("ligado");
    for (const [n, plan] of [[4, ARCHIVED], [5, uuid(P, 999)]] as const) {
      const e = erroDe(comoServidor(`select ${tenant(n, { plano_id: plan })}`));
      expect(e, plan).toContain("plano_invalido");
      expect(numero(`select count(*) from public.organizations where slug = 'cob-trial-tenant-${n}';`)).toBe(0);
    }
  });

  it("idempotent replay with plano_id does not create second subscription", () => {
    chaveDeCobranca("ligado");
    const first = JSON.parse(valor(comoServidor(`select ${tenant(6, { plano_id: OTHER })}`))) as { id: string };
    const second = JSON.parse(valor(comoServidor(`select ${tenant(6, { plano_id: OTHER })}`))) as { id: string; created: boolean };
    expect(second).toMatchObject({ id: first.id, created: false });
    expect(numero(`select count(*) from public.cobranca_assinaturas where organization_id = '${first.id}';`)).toBe(1);
  });

  it("the session does not perform the trigger function", () => {
    expect(valor(`select has_function_privilege('anon', 'public.fn_trial_na_criacao_da_org()', 'EXECUTE')::text || '|' ||
                         has_function_privilege('authenticated', 'public.fn_trial_na_criacao_da_org()', 'EXECUTE')::text;`)).toBe("false|false");
  });
});
