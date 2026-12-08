import { beforeAll, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { asUser as asUser, createOrganization as createOrg, createPlan as createPlano, createUsers as createUsuarios, errorFrom as errorDe, number, makePlatformAdmin, uuid, value as value } from "./cobranca-helpers";

const P = "c0b3a005-0000-4000-8000";
const PLAN = uuid(P, 101);
const ACTOR = uuid(P, 99);
const LIVE = uuid(P, 1);
const TWOVIVAS = uuid(P, 2);
const CANCELS_IN_END = uuid(P, 3);
const WITHOUTPROVEDOR = uuid(P, 4);
const NADA_ALIVE = uuid(P, 5);
const BY_FUNCTION = uuid(P, 6);
const PELASESSION = uuid(P, 7);

function signature(org: string, n: number, o: { provedor?: boolean; vivas?: number; cancelaNoFim?: boolean } = {}): void {
  const withProvider = o.provedor ?? true;
  sql(`insert into public.cobranca_assinaturas
         (organization_id, plano_id, estado, provedor, provedor_cliente_id, modo, assinaturas_vivas, cancela_no_fim)
       values ('${org}', '${PLAN}', 'ativa', ${withProvider ? "'stripe'" : "null"},
               ${withProvider ? `'cus_exc_${n}'` : "null"}, ${withProvider ? "'teste'" : "null"},
               ${o.vivas ?? 0}, ${o.cancelaNoFim ?? false});`);
}
const clear = (org: string) => errorDe(`delete from public.organizations where id = '${org}';`);
const exists = (org: string) => number(`select count(*) from public.organizations where id = '${org}';`);

beforeAll(() => {
  createUsuarios([[ACTOR, "ator-exc-0601@invariant.test"]]);
  makePlatformAdmin(ACTOR, "full", ACTOR);
  createPlano({ id: PLAN, nome: "Exclusão" });
  [LIVE, TWOVIVAS, CANCELS_IN_END, WITHOUTPROVEDOR, NADA_ALIVE, BY_FUNCTION, PELASESSION].forEach((org, i) => createOrg(org, `cob-exc-${i + 1}`));
  signature(LIVE, 1, { vivas: 1 });
  signature(TWOVIVAS, 2, { vivas: 2, cancelaNoFim: true });
  signature(CANCELS_IN_END, 3, { vivas: 1, cancelaNoFim: true });
  signature(WITHOUTPROVEDOR, 4, { provedor: false });
  signature(NADA_ALIVE, 5, { vivas: 0 });
  signature(BY_FUNCTION, 6, { vivas: 1 });
  signature(PELASESSION, 7, { vivas: 1 });
});

describe("exclusion refuses company with live subscription to the provider", () => {
  it("⭐ a live subscription that doesn't cancel at the end: PT409 and the company stays", () => {
    const e = clear(LIVE);
    expect(e).toContain("PT409");
    expect(e).toContain("organizacao_com_assinatura_viva");
    expect(exists(LIVE)).toBe(1);
  });

  it("⭐ two cheers (double charge), even with the main one canceling at the end: refusal", () => {
    expect(clear(TWOVIVAS)).toContain("organizacao_com_assinatura_viva");
    expect(exists(TWOVIVAS)).toBe(1);
  });

  it("control: the only viva cancels at the end of the period — the company leaves, and the subscription goes with it", () => {
    expect(clear(CANCELS_IN_END)).toBe("");
    expect(exists(CANCELS_IN_END)).toBe(0);
    expect(number(`select count(*) from public.cobranca_assinaturas where organization_id = '${CANCELS_IN_END}';`)).toBe(0);
  });

  it("control: without provider (free trial without checkout), or with zero cheers: exit", () => {
    expect(clear(WITHOUTPROVEDOR)).toBe("");
    expect(clear(NADA_ALIVE)).toBe("");
    expect(exists(WITHOUTPROVEDOR) + exists(NADA_ALIVE)).toBe(0);
  });

  it("⭐ by the panel deletion function (#1967), when it exists on this basis", (ctx) => {
    const hasFunction =
      value(`select (to_regprocedure('public.fn_excluir_organizacao(uuid,uuid,text,text,text)') is not null)::text;`) === "true";

    if (!hasFunction) ctx.skip();
    sql(`update public.organizations set status = 'suspended', suspended_kind = 'administrativa', suspended_at = now()
          where id = '${BY_FUNCTION}';`);
    const e = errorDe(
      `select public.fn_excluir_organizacao('${BY_FUNCTION}', '${ACTOR}', 'cob-exc-6', 'contrato encerrado pelo cliente');`,
    );
    expect(e).toContain("organizacao_com_assinatura_viva");
    expect(exists(BY_FUNCTION)).toBe(1);
  });

  it("⭐ platform admin deleting via SESSION (PostgREST, RLS on): the lock sees the signature and refuses", () => {
    const e = errorDe(asUser(ACTOR, `delete from public.organizations where id = '${PELASESSION}'`));
    expect(e).toContain("organizacao_com_assinatura_viva");
    expect(exists(PELASESSION)).toBe(1);
  });

  it("the trigger function is only for the server", () => {
    expect(
      value(`select has_function_privilege('anon', 'public.fn_cobranca_trava_exclusao_com_assinatura_viva()', 'execute')::text;`),
    ).toBe("false");
  });
});
