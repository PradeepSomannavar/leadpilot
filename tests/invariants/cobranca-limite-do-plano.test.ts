import { beforeAll, describe, expect, it } from "vitest";

import { RECURSOS_DO_PLANO } from "@/lib/cobranca/vocabulario";

import { sql } from "./gov-helpers";
import {
  assinar, chaveDeCobranca, comoAnon, comoServidor, comoUsuario, criarOrg, criarPlano, criarUsuarios, erroDe, uuid, valor, vincular,
} from "./cobranca-helpers";

const P = "c0b00003-0000-4000-8000";
const ORG_WITH_CEILING = uuid(P, 1);
const ORGWITHOUTTETO = uuid(P, 2);
const ORG_EXEMPT = uuid(P, 3);
const ADMIN = uuid(P, 11);
const PLAN_WITH_CEILING = uuid(P, 101);
const PLANOWITHOUTTETO = uuid(P, 102);
const PLAN_MAIOR = uuid(P, 103);

function limit(org: string, resource: string): string {
  return valor(comoServidor(`select coalesce(public.fn_limite_do_plano('${org}', '${resource}')::text, 'sem limite')`));
}

function enabled(): string {
  return valor(comoServidor(`select public.fn_cobranca_ligada()::text`));
}

beforeAll(() => {
  criarUsuarios([[ADMIN, "admin-limite-0510@invariant.test"]]);
  criarOrg(ORG_WITH_CEILING, "cob-limite-1");
  criarOrg(ORGWITHOUTTETO, "cob-limite-2");
  criarOrg(ORG_EXEMPT, "cob-limite-3");
  vincular(ADMIN, ORG_WITH_CEILING, "admin");
  criarPlano({ id: PLAN_WITH_CEILING, nome: "Com teto", maxAssentos: 3, maxCanais: 2, tetoIaUsdCents: 500 });
  criarPlano({ id: PLANOWITHOUTTETO, nome: "Sem teto" });
  criarPlano({ id: PLAN_MAIOR, nome: "Maior", maxAssentos: 30, maxCanais: 20, tetoIaUsdCents: 50000 });
  assinar(ORG_WITH_CEILING, PLAN_WITH_CEILING);
  assinar(ORGWITHOUTTETO, PLANOWITHOUTTETO);
});

describe("fn_cobranca_ligada and fn_limite_do_plano", () => {
  it("fn_cobranca_connected: only the value `ligado` turns on", () => {
    chaveDeCobranca("ausente");
    expect(enabled()).toBe("false");
    chaveDeCobranca("desligado");
    expect(enabled()).toBe("false");
    sql(`update public.platform_config set valor = 'LIGADO' where chave = 'MODULO_COBRANCA';`);
    expect(enabled()).toBe("false");
    chaveDeCobranca("ligado");
    expect(enabled()).toBe("true");
  });

  it("⭐ key off or missing: no limit even with subscription", () => {
    for (const state of ["ausente", "desligado"] as const) {
      chaveDeCobranca(state);
      for (const resource of RECURSOS_DO_PLANO) expect(limit(ORG_WITH_CEILING, resource), `${state}/${resource}`).toBe("sem limite");
    }
  });

  it("key on: the limit is that of the subscription plan", () => {
    chaveDeCobranca("ligado");
    expect(limit(ORG_WITH_CEILING, "assentos")).toBe("3");
    expect(limit(ORG_WITH_CEILING, "canais")).toBe("2");
    expect(limit(ORG_WITH_CEILING, "ia_usd_cents")).toBe("500");
  });

  it("no-ceiling plan and no-subscription (exempt) org: no limit", () => {
    chaveDeCobranca("ligado");
    for (const resource of RECURSOS_DO_PLANO) {
      expect(limit(ORGWITHOUTTETO, resource), resource).toBe("sem limite");
      expect(limit(ORG_EXEMPT, resource), resource).toBe("sem limite");
    }
  });

  it("the SCHEDULED plan is not valid before the paid turnaround (D-3)", () => {
    chaveDeCobranca("ligado");
    sql(`update public.cobranca_assinaturas set plano_agendado_id = '${PLAN_MAIOR}' where organization_id = '${ORG_WITH_CEILING}';`);
    try {
      expect(limit(ORG_WITH_CEILING, "assentos")).toBe("3");
    } finally {
      sql(`update public.cobranca_assinaturas set plano_agendado_id = null where organization_id = '${ORG_WITH_CEILING}';`);
    }
  });

  it("⭐ Out of vocabulary resource is 22023, key on or away", () => {
    for (const state of ["ligado", "ausente"] as const) {
      chaveDeCobranca(state);
      for (const call of [`'contatos'`, `null`]) {
        const e = erroDe(comoServidor(`select public.fn_limite_do_plano('${ORG_WITH_CEILING}', ${call})`));
        expect(e, `${state}/${call}`).toContain("22023");
        expect(e, `${state}/${call}`).toContain("recurso_do_plano_invalido");
      }
    }
  });

  it("⭐ SQL and TypeScript support the same resources (PLAN_RESOURCES)", () => {
    const def = sql(`select pg_get_functiondef('public.fn_limite_do_plano(uuid, text)'::regprocedure);`);
    const m = /p_recurso not in \(([^)]*)\)/.exec(def);
    expect(m, "o corpo da função mudou de forma: ensine esta sonda").not.toBeNull();
    const ofDatabase = [...(m?.[1] ?? "").matchAll(/'([^']+)'/g)].map((x) => x[1]!).sort();
    expect(ofDatabase).toEqual([...RECURSOS_DO_PLANO].sort());
    chaveDeCobranca("ligado");
    for (const resource of RECURSOS_DO_PLANO) {
      expect(erroDe(comoServidor(`select public.fn_limite_do_plano('${ORG_WITH_CEILING}', '${resource}')`)), resource).toBe("");
    }
  });

  it("no session performs both functions; the server yes", () => {
    const calls = [`select public.fn_cobranca_ligada()`, `select public.fn_limite_do_plano('${ORG_WITH_CEILING}', 'assentos')`];
    for (const call of calls) {
      for (const script of [comoUsuario(ADMIN, call), comoAnon(call)]) {
        expect(erroDe(script), call).toContain("permission denied for function");
      }
      expect(erroDe(comoServidor(call)), call).toBe("");
    }
  });
});
