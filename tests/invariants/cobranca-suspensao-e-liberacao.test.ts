import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import {
  assinar, comoAnon, comoServidor, comoUsuario, criarOrg, criarPlano, criarUsuarios, erroDe, eventos, numero, resultado,
  uuid, valor, vincular,
} from "./cobranca-helpers";

const P = "c0b00007-0000-4000-8000";
const EXEMPT = uuid(P, 1);
const PAYING = uuid(P, 2);
const PAYING_2 = uuid(P, 3);
const ADMINISTRATIVE = uuid(P, 4);
const WITH_NOTICE = uuid(P, 5);
const ALL = [EXEMPT, PAYING, PAYING_2, ADMINISTRATIVE, WITH_NOTICE];
const OWNER = uuid(P, 101);
const ADMIN = uuid(P, 102);
const PLAN = uuid(P, 901);
const CONTACT = uuid(P, 201);
const CONTACT_2 = uuid(P, 202);
const REASON = "motivo de teste do invariante 0510";

const suspend = (org: string, type: string) =>
  resultado(`public.fn_suspender_organizacao('${org}', '${type}', '${REASON}', '${OWNER}')`);
const reactivate = (org: string, type: string) =>
  resultado(`public.fn_reativar_organizacao('${org}', '${type}', '${OWNER}')`);
const state = (org: string) =>
  valor(`select status || '/' || coalesce(suspended_kind, '-') from public.organizations where id = '${org}';`);
const notice = (org: string) =>
  valor(`select coalesce(ultimo_aviso, '-') || '|' || (ultimo_aviso_em is null)::text
           from public.cobranca_assinaturas where organization_id = '${org}';`);
const release = () => numero(comoServidor(`select public.fn_cobranca_liberar_suspensoes('${OWNER}')`));
const list = ALL.map((o) => `'${o}'`).join(", ");
const bodyOfNotice = (org: string) =>
  valor(`select coalesce((select body from public.agent_inbox_items
                          where organization_id = '${org}' and kind = 'org_reativada'
                          order by created_at desc limit 1), '-');`);
const countsOfReturns = (org: string) =>
  valor(`select coalesce(payload->>'agendamentos_desligados', '?') || '|' || coalesce(payload->>'passos_descartados', '?')
           from public.event_log where organization_id = '${org}' and event_type = 'tenant.reactivated'
          order by created_at desc limit 1;`);

const appointmentDisabled = (org: string, contact: string) =>
  `insert into public.cron_jobs (organization_id, contact_id, kind, next_run_at, enabled, last_error)
     values ('${org}', '${contact}', 'at', now(), false, 'org_nao_operante');`;

const stepDiscarded = (org: string, contact: string, purpose: string) =>
  `insert into public.job_queue (organization_id, contact_id, kind, payload, status, last_error)
     values ('${org}', '${contact}', 'followup_turn', '{"purpose":"${purpose}"}', 'failed', 'org_nao_operante');`;

beforeAll(() => {
  criarUsuarios([[OWNER, "dono-suspensao-0510@invariant.test"], [ADMIN, "admin-suspensao-0510@invariant.test"]]);
  for (const [i, o] of ALL.entries()) criarOrg(o, `cob-suspensao-${i + 1}`);
  vincular(ADMIN, EXEMPT, "admin");
  criarPlano({ id: PLAN, nome: "Suspensão" });
  for (const o of [PAYING, PAYING_2, ADMINISTRATIVE, WITH_NOTICE]) assinar(o, PLAN);
  sql(`insert into public.contacts (id, organization_id, display_name) values
         ('${CONTACT}', '${PAYING}', 'Contato 0510'), ('${CONTACT_2}', '${PAYING_2}', 'Contato 0510 2')
         on conflict (id) do nothing;`);
});

beforeEach(() => {
  sql(`update public.organizations
          set status = 'active', suspended_kind = null, suspended_at = null, suspended_reason = null, suspended_by = null
        where id in (${list});
       update public.cobranca_assinaturas set ultimo_aviso = null, ultimo_aviso_em = null where organization_id in (${list});`);
});

describe("suspension due to charge and release", () => {
  it("⭐ org without subscription is exempt: request for suspension due to charges does not suspend", () => {
    const before = eventos(EXEMPT, "tenant.suspended");
    expect(suspend(EXEMPT, "cobranca")).toEqual({ changed: false, motivo: "org_isenta" });
    expect(state(EXEMPT)).toBe("active/-");
    expect(eventos(EXEMPT, "tenant.suspended")).toBe(before);
  });

  it("org with subscription is suspended due to charge; administrative does not depend on signature", () => {
    expect(suspend(PAYING, "cobranca")).toEqual({ changed: true });
    expect(state(PAYING)).toBe("suspended/cobranca");
    expect(suspend(EXEMPT, "administrativa")).toEqual({ changed: true });
    expect(state(EXEMPT)).toBe("suspended/administrativa");
  });

  it("⭐ reactivating resets the last ruler warning (step 7)", () => {
    sql(`update public.cobranca_assinaturas set ultimo_aviso = 'suspende_em_breve', ultimo_aviso_em = now()
          where organization_id = '${PAYING}';`);
    suspend(PAYING, "cobranca");
    expect(reactivate(PAYING, "cobranca")).toEqual({ changed: true });
    expect(notice(PAYING)).toBe("-|true");
  });

  it("reactivation that doesn't change anything doesn't change the warning", () => {
    sql(`update public.cobranca_assinaturas set ultimo_aviso = 'venceu', ultimo_aviso_em = now() where organization_id = '${WITH_NOTICE}';`);
    expect(reactivate(WITH_NOTICE, "cobranca")).toEqual({ changed: false, motivo: "nao_suspensa" });
    expect(notice(WITH_NOTICE)).toBe("venceu|false");
  });

  it("reactivating exempt org continues to work (there is no line to reset)", () => {
    suspend(EXEMPT, "administrativa");
    expect(reactivate(EXEMPT, "administrativa")).toEqual({ changed: true });
    expect(state(EXEMPT)).toBe("active/-");
  });

  it("⭐ the return mentions the single shot schedule turned off and the follow-up step discarded (finish 22)", () => {
    suspend(PAYING, "cobranca");
    sql(`${appointmentDisabled(PAYING, CONTACT)}
         -- recorrente só ADIADO pelo scheduler: segue vivo, não entra
         insert into public.cron_jobs (organization_id, contact_id, kind, interval_ms, next_run_at, last_error)
           values ('${PAYING}', '${CONTACT}', 'every', 60000, now() + interval '1 day', 'org_nao_operante');
         -- disparo único desligado ANTES desta suspensão: não é dela
         insert into public.cron_jobs (organization_id, contact_id, kind, next_run_at, enabled, last_error, updated_at)
           values ('${PAYING}', '${CONTACT}', 'at', now() - interval '10 days', false, 'org_nao_operante', now() - interval '10 days');
         ${stepDiscarded(PAYING, CONTACT, "classify")}`);
    expect(reactivate(PAYING, "cobranca")).toEqual({ changed: true });
    expect(bodyOfNotice(PAYING)).toBe(
      "1 agendamento de disparo único venceu durante a suspensão e não foi disparado. " +
        "1 passo de follow-up foi descartado durante a suspensão; confira o follow-up do contato.",
    );
    expect(countsOfReturns(PAYING)).toBe("1|1");
  });

  it("the next lap does not tell again what the previous one already told", () => {
    suspend(PAYING_2, "cobranca");
    sql(`${appointmentDisabled(PAYING_2, CONTACT_2)} ${stepDiscarded(PAYING_2, CONTACT_2, "plan_timing")}`);
    reactivate(PAYING_2, "cobranca");
    expect(countsOfReturns(PAYING_2)).toBe("1|1");
    suspend(PAYING_2, "cobranca");
    expect(reactivate(PAYING_2, "cobranca")).toEqual({ changed: true });
    expect(countsOfReturns(PAYING_2)).toBe("0|0");
  });

  it("the return only counts the single follow-up shot, the same cut as in the AI queue › Follow-ups", () => {
    const contact = uuid(P, 203);
    sql(`insert into public.contacts (id, organization_id, display_name)
           values ('${contact}', '${ADMINISTRATIVE}', 'Contato 0510 3') on conflict (id) do nothing;`);
    suspend(ADMINISTRATIVE, "administrativa");
    sql(`${appointmentDisabled(ADMINISTRATIVE, contact)}
         -- outro job_kind: a fila não o lista (queue/route.ts filtra followup_turn), o aviso não o conta
         insert into public.cron_jobs (organization_id, contact_id, kind, job_kind, next_run_at, enabled, last_error)
           values ('${ADMINISTRATIVE}', '${contact}', 'at', 'case_reply_turn', now(), false, 'org_nao_operante');`);
    expect(reactivate(ADMINISTRATIVE, "administrativa")).toEqual({ changed: true });
    expect(countsOfReturns(ADMINISTRATIVE)).toBe("1|0");
  });

  it("⭐ turning off the key only releases those suspended due to charging, through the reactivation port", () => {
    suspend(PAYING, "cobranca");
    suspend(PAYING_2, "cobranca");
    suspend(ADMINISTRATIVE, "administrativa");
    const before = [PAYING, PAYING_2].map((o) => eventos(o, "tenant.reactivated"));
    expect(release()).toBe(2);
    expect(state(PAYING)).toBe("active/-");
    expect(state(PAYING_2)).toBe("active/-");
    expect(state(ADMINISTRATIVE)).toBe("suspended/administrativa");
    expect([PAYING, PAYING_2].map((o) => eventos(o, "tenant.reactivated"))).toEqual(before.map((n) => n + 1));
    expect(release()).toBe(0);
  });

  it("no session executes fn_cobranca_liberar_suspensoes", () => {
    const call = `select public.fn_cobranca_liberar_suspensoes('${OWNER}')`;
    expect(erroDe(comoUsuario(ADMIN, call))).toContain("permission denied for function");
    expect(erroDe(comoAnon(call))).toContain("permission denied for function");
  });
});
