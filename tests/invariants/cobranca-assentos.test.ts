import { beforeAll, describe, expect, it } from "vitest";

import { sql, writeCountAs } from "./gov-helpers";
import {
  assentosOcupados, assinar, chaveDeCobranca, comoServidor as asServidor, comoUsuario as asUser, corrida, criarOrg as createOrg, criarPlano as createPlano,
  criarUsuarios as createUsuarios, erroDe as errorDe, insercaoDeVinculo, tornarPlatformAdmin, uuid, valor as value, vincular,
} from "./cobranca-helpers";

const P = "c0b00004-0000-4000-8000";
const org = (n: number) => uuid(P, n);
const person = (n: number) => uuid(P, 100 + n);
const PLAN_2 = uuid(P, 901);
const PLAN_1 = uuid(P, 902);
const PLANOWITHOUTTETO = uuid(P, 903);
const OWNER = uuid(P, 950);
const KEY_OF_TENANT = uuid(P, 960);

beforeAll(() => {
  const people: Array<readonly [string, string]> = [[OWNER, "dono-assentos-0510@invariant.test"]];
  for (let n = 1; n <= 30; n++) people.push([person(n), `pessoa-${n}-assentos-0510@invariant.test`]);
  createUsuarios(people);
  tornarPlatformAdmin(OWNER, "full", OWNER);
  createPlano({ id: PLAN_2, nome: "Duas pessoas", maxAssentos: 2 });
  createPlano({ id: PLAN_1, nome: "Uma pessoa", maxAssentos: 1 });
  createPlano({ id: PLANOWITHOUTTETO, nome: "Sem teto" });
  for (let n = 1; n <= 10; n++) createOrg(org(n), `cob-assentos-${n}`);
  chaveDeCobranca("ligado");
});

describe("inv. 5 — assentos", () => {
  it("⭐ ceiling 2: the third connection is refused with PT402, the message that the app reads, and the count stops at 2", () => {
    assinar(org(1), PLAN_2);
    vincular(person(1), org(1), "admin");
    vincular(person(2), org(1));
    const e = errorDe(`${insercaoDeVinculo(person(3), org(1))};`);
    expect(e).toContain("PT402");

    expect(e).toContain("limite_do_plano:assentos:2");
    expect(e).toContain(`"recurso": "assentos"`);
    expect(e).toContain(`"limite": 2`);
    expect(assentosOcupados(org(1))).toBe(2);
  });

  it("revoked does not occupy a vacancy; reactivating it above the ceiling is declined, including by the session (Team route)", () => {
    assinar(org(2), PLAN_2);
    vincular(person(4), org(2), "admin");
    vincular(person(5), org(2));
    sql(`update public.user_organizations set revoked_at = now() where organization_id = '${org(2)}' and user_id = '${person(5)}';`);
    vincular(person(6), org(2));
    const reactivate = `update public.user_organizations set revoked_at = null where organization_id = '${org(2)}' and user_id = '${person(5)}'`;
    expect(errorDe(`${reactivate};`)).toContain("PT402");
    expect(errorDe(asUser(person(4), reactivate))).toContain("PT402");
    expect(assentosOcupados(org(2))).toBe(2);
  });

  it("⭐ acceptance of invitation above the ceiling is refused — the real lock is on acceptance (D-10)", () => {
    assinar(org(3), PLAN_1);
    vincular(person(7), org(3), "admin");
    const e = errorDe(asServidor(
      `select public.fn_accept_team_invite('${person(8)}', '${org(3)}', 'agent', null, null, now(), '{"preset":"completa"}'::jsonb)`,
    ));
    expect(e).toContain("PT402");
    expect(value(`select count(*) from public.user_organizations where organization_id = '${org(3)}' and user_id = '${person(8)}';`)).toBe("0");
  });

  it("⭐ the provisional fn_create_tenant_with_owner does not occupy a vacancy; make it definitive above the ceiling is refused", () => {
    const newValue = value(asServidor(`select public.fn_create_tenant_with_owner('${OWNER}', '${KEY_OF_TENANT}',
      '{"display_name":"Cob Assentos Provisorio","slug":"cob-assentos-provisorio","owner_email":"dono-real-0510@invariant.test"}'::jsonb,
      'abcd')->>'id'`));
    expect(value(`select provisional_until_handover::text from public.user_organizations where organization_id = '${newValue}' and user_id = '${OWNER}';`)).toBe("true");
    assinar(newValue, PLAN_1);
    vincular(person(9), newValue, "admin");
    expect(errorDe(`${insercaoDeVinculo(person(10), newValue)};`)).toContain("PT402");
    expect(errorDe(`update public.user_organizations set provisional_until_handover = false
                    where organization_id = '${newValue}' and user_id = '${OWNER}';`)).toContain("PT402");
  });

  it("⭐ the session does not create a temporary link, nor does the tenant admin via PostgREST", () => {
    vincular(person(11), org(5), "admin");
    const insertion = errorDe(asUser(person(11),
      `insert into public.user_organizations (user_id, organization_id, role, accepted_at, provisional_until_handover)
         values ('${person(12)}', '${org(5)}', 'agent', now(), true)`));
    expect(insertion).toContain("42501");
    expect(insertion).toContain("membro_provisorio_so_pelo_servidor");
    vincular(person(13), org(5));
    const promotion = errorDe(asUser(person(11),
      `update public.user_organizations set provisional_until_handover = true where organization_id = '${org(5)}' and user_id = '${person(13)}'`));
    expect(promotion).toContain("membro_provisorio_so_pelo_servidor");
    expect(value(`select count(*) from public.user_organizations where organization_id = '${org(5)}' and provisional_until_handover;`)).toBe("0");
  });

  it("control: through the session the admin still includes common member and revokes the existing provisional (Team routes)", () => {
    expect(writeCountAs(person(11), insercaoDeVinculo(person(14), org(5)))).toBe(1);
    sql(`insert into public.user_organizations (user_id, organization_id, role, accepted_at, provisional_until_handover)
           values ('${person(15)}', '${org(5)}', 'admin', now(), true);`);
    expect(writeCountAs(person(11),
      `update public.user_organizations set revoked_at = now() where organization_id = '${org(5)}' and user_id = '${person(15)}'`)).toBe(1);
  });

  it("change the organization of an active account link in the target", () => {
    assinar(org(6), PLAN_1);
    vincular(person(16), org(6), "admin");
    vincular(person(17), org(7));
    expect(errorDe(`update public.user_organizations set organization_id = '${org(6)}'
                    where organization_id = '${org(7)}' and user_id = '${person(17)}';`)).toContain("PT402");
    expect(assentosOcupados(org(6))).toBe(1);
  });

  it("⭐ two entries at the same time with a vacancy: exactly one passes", async () => {
    assinar(org(8), PLAN_2);
    vincular(person(18), org(8), "admin");
    const [first, second] = await corrida(insercaoDeVinculo(person(19), org(8)), insercaoDeVinculo(person(20), org(8)));
    expect(first.ok, first.saida).toBe(true);
    expect(second.ok, "a segunda entrou junto: a trava consultiva sumiu").toBe(false);
    expect(second.saida).toContain("PT402");
    expect(assentosOcupados(org(8))).toBe(2);
  });

  it("no cap with key off/absent, exempt org or no cap plan; above the ceiling, it just doesn't grow (D-4)", () => {
    assinar(org(9), PLAN_1);
    vincular(person(21), org(9), "admin");
    try {
      chaveDeCobranca("desligado");
      vincular(person(22), org(9));
      chaveDeCobranca("ausente");
      vincular(person(23), org(9));
    } finally {
      chaveDeCobranca("ligado");
    }
    expect(assentosOcupados(org(9))).toBe(3);
    expect(errorDe(`${insercaoDeVinculo(person(30), org(9))};`)).toContain("PT402");
    for (const n of [24, 25, 26]) vincular(person(n), org(7));
    assinar(org(10), PLANOWITHOUTTETO);
    for (const n of [27, 28, 29]) vincular(person(n), org(10));
    expect(assentosOcupados(org(10))).toBe(3);
  });
});
