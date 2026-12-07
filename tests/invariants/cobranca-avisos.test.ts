import { beforeAll, describe, expect, it } from "vitest";

import { subscribe, asAnon as asAnon, asServer as asServidor, asUser as asUser, createOrganization as createOrg, createPlan as createPlano, errorFrom as errorDe, number, result, uuid, value as value } from "./cobranca-helpers";

const P = "c0b3a003-0000-4000-8000";
const PLAN = uuid(P, 101);
const ORG = uuid(P, 1);
const ORG_IA = uuid(P, 2);
const EXEMPT = uuid(P, 3);
const DEVEDORA = uuid(P, 4);

const yesterday = () => new Date(Date.now() - 86_400_000).toISOString();

function record(org: string, notice: string, since: string | null): string {
  return value(
    asServidor(
      `select public.fn_cobranca_registrar_aviso('${org}', '${notice}', ${since === null ? "null" : `'${since}'`}, 'Título ${notice}', 'Corpo', 'warn')::text`,
    ),
  );
}

const open = (org: string) =>
  number(`select count(*) from public.agent_inbox_items where organization_id = '${org}' and kind = 'cobranca' and ref_kind is null and status = 'open';`);

beforeAll(() => {
  createPlano({ id: PLAN, nome: "Warnings" });
  createOrg(ORG, "cob-avisos-1");
  createOrg(ORG_IA, "cob-avisos-2");
  createOrg(EXEMPT, "cob-avisos-3");
  createOrg(DEVEDORA, "cob-avisos-4");
  subscribe(ORG, PLAN);
  subscribe(ORG_IA, PLAN);
  subscribe(DEVEDORA, PLAN);
});

describe("fn_cobranca_registrar_aviso", () => {
  it("⭐ the same notice for the same debt is received only once, with only one item", () => {
    const since = yesterday();
    expect(record(ORG, "venceu", since)).toBe("true");
    expect(record(ORG, "venceu", since)).toBe("false");
    expect(open(ORG)).toBe(1);
    expect(value(`select ultimo_aviso from public.cobranca_assinaturas where organization_id = '${ORG}';`)).toBe("venceu");
  });

  it("⭐ the following notice closes the previous one in the Center: the company only sees the current situation", () => {
    expect(record(ORG, "suspende_em_breve", yesterday())).toBe("true");
    expect(open(ORG)).toBe(1);
    expect(
      number(`select count(*) from public.agent_inbox_items where organization_id = '${ORG}' and kind = 'cobranca' and status = 'resolved' and resolved_at is not null;`),
    ).toBe(1);
  });

  it("NEW debt after the warning: the same warning gets paid again", () => {
    const afterOfNotice = new Date(Date.now() + 60_000).toISOString();
    expect(record(ORG, "suspende_em_breve", afterOfNotice)).toBe("true");
  });

  it("Out-of-vocabulary warning is rejected by CHECK, and no item is born", () => {
    const before = open(ORG);
    const e = errorDe(asServidor(`select public.fn_cobranca_registrar_aviso('${ORG}', 'forjado', null, 'x', 'y', 'warn')`));
    expect(e).toContain("23514");
    expect(open(ORG)).toBe(before);
  });

  it("exempt company (no signature): false and no items", () => {
    expect(record(EXEMPT, "venceu", yesterday())).toBe("false");
    expect(open(EXEMPT)).toBe(0);
  });
});

describe("fn_cobranca_avisar_teto_de_ia", () => {
  it("⭐ one notice per month, with reference to the plan", () => {
    const call = () =>
      value(asServidor(`select public.fn_cobranca_avisar_teto_de_ia('${ORG_IA}', 'IA a 80%', 'corpo')::text`));
    expect(call()).toBe("true");
    expect(call()).toBe("false");
    expect(
      value(`select ref_kind || '|' || ref_id::text from public.agent_inbox_items where organization_id = '${ORG_IA}' and kind = 'cobranca';`),
    ).toBe(`plano|${ORG_IA}`);
  });
});

describe("fn_cobranca_suspender_se_devendo", () => {
  const state = (e: string) => value(`update public.cobranca_assinaturas set estado = '${e}' where organization_id = '${DEVEDORA}'; select 1;`);
  const suspend = () => result(`public.fn_cobranca_suspender_se_devendo('${DEVEDORA}', 'Falta de pagamento')`);

  it("⭐ anyone who has ALREADY paid between the ruler's decision and the suspension is not suspended", () => {
    state("ativa");
    expect(suspend()).toMatchObject({ changed: false });
    expect(value(`select status from public.organizations where id = '${DEVEDORA}';`)).toBe("active");
  });

  it("still in debt: suspended due to collection", () => {
    state("em_atraso");
    expect(suspend()).toMatchObject({ changed: true });
    expect(value(`select status || '|' || suspended_kind from public.organizations where id = '${DEVEDORA}';`)).toBe("suspended|cobranca");
  });
});

describe("the column and grants", () => {
  it("payment_link exists and is null", () => {
    expect(value(`select coalesce(link_de_pagamento, 'nulo') from public.cobranca_assinaturas where organization_id = '${ORG}';`)).toBe("nulo");
  });

  it("RUN only from the server in the three roles", () => {
    for (const callLocal of [
      `select public.fn_cobranca_registrar_aviso('${ORG}', 'venceu', null, 'x', 'y', 'warn')`,
      `select public.fn_cobranca_avisar_teto_de_ia('${ORG}', 'x', 'y')`,
      `select public.fn_cobranca_suspender_se_devendo('${ORG}', 'x')`,
    ]) {
      expect(errorDe(asUser(uuid(P, 99), callLocal))).toContain("42501");
      expect(errorDe(asAnon(callLocal))).toContain("42501");
    }
  });
});
