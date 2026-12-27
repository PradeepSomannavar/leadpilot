import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql, writeCountAs } from "./gov-helpers";

const ORG = "c0de0496-0000-4000-8000-00000000000a";
const ORG_B = "c0de0496-0000-4000-8000-00000000000b";
const ORG_C = "c0de0496-0000-4000-8000-00000000000c";
const ORG_R = "c0de0496-0000-4000-8000-00000000000d";
const ORG_FORJADA = "c0de0496-0000-4000-8000-00000000000e";

const OWNER = "c0de0496-1111-4000-8000-000000000001";
const SUPPORT = "c0de0496-1111-4000-8000-000000000002";
const ADMIN = "c0de0496-1111-4000-8000-000000000003";

const SESSIONA = "c0de0496-2222-4000-8000-00000000000a";
const SESSIONB = "c0de0496-2222-4000-8000-00000000000b";
const CONTACTA_1 = "c0de0496-3333-4000-8000-0000000000a1";
const CONTACTA_2 = "c0de0496-3333-4000-8000-0000000000a2";
const CONTACT_B = "c0de0496-3333-4000-8000-0000000000b1";
const CONTACTGROUP = "c0de0496-3333-4000-8000-0000000000a3";
const CONVERSATIONA_1 = "c0de0496-4444-4000-8000-0000000000a1";
const CONVERSATIONA_2 = "c0de0496-4444-4000-8000-0000000000a2";
const CONVERSATION_B = "c0de0496-4444-4000-8000-0000000000b1";
const CONVERSATIONGROUP = "c0de0496-4444-4000-8000-0000000000a3";
const JOB = "c0de0496-5555-4000-8000-00000000000a";
const JOB_B = "c0de0496-5555-4000-8000-00000000000b";
const JOB_REMANESCENTE = "c0de0496-5555-4000-8000-00000000000c";
const MSG = "c0de0496-6666-4000-8000-00000000000a";
const MSG_B = "c0de0496-6666-4000-8000-00000000000b";
const ORDER_LGPD = "c0de0496-7777-4000-8000-000000000001";
const AGENT = "c0de0496-8888-4000-8000-00000000000a";
const VERSIONA = "c0de0496-8888-4000-8000-0000000000a1";
const JOB_DRAFT = "c0de0496-5555-4000-8000-0000000000d1";
const JOB_DELIVERY = "c0de0496-5555-4000-8000-0000000000e1";
const COMMITMENT = "c0de0496-9999-4000-8000-0000000000a1";

const REASON = "motivo de teste do invariante 0501";

type Result = { changed: boolean; motivo?: string };

function value(query: string): string {
  return lastLine(sql(query));
}


function server(call: string): Result {
  return JSON.parse(lastLine(sql(`set role service_role;\nselect ${call};`))) as Result;
}

function suspend(org: string, type: string): Result {
  return server(`public.fn_suspender_organizacao('${org}', '${type}', '${REASON}', '${OWNER}')`);
}

function reactivate(org: string, type: string): Result {
  return server(`public.fn_reativar_organizacao('${org}', '${type}', '${OWNER}')`);
}

function operante(org: string): string {
  return value(`set role service_role;\nselect public.fn_org_operante('${org}')::text;`);
}


function state(org: string): string {
  return value(
    `select status || '/' || coalesce(suspended_kind, '-') from public.organizations where id = '${org}';`,
  );
}

function events(org: string, type: string): number {
  return Number(
    value(`select count(*) from public.event_log where organization_id = '${org}' and event_type = '${type}';`),
  );
}


function userLocal(user: string, command: string): string {
  return `set role authenticated;
select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
${command};`;
}


function errorOf(script: string): string {
  try {
    sql(`\\set VERBOSITY verbose\n${script}`);
    return "";
  } catch (err) {
    return String((err as { stderr?: string }).stderr ?? err);
  }
}


function restart(): void {
  sql(`
    update public.organizations
       set status = 'active', suspended_kind = null, suspended_at = null,
           suspended_reason = null, suspended_by = null, redacted_at = null
     where id in ('${ORG}', '${ORG_B}', '${ORG_C}');
    update public.job_queue set status = 'pending', last_error = null
     where id in ('${JOB}', '${JOB_B}', '${JOB_DRAFT}', '${JOB_DELIVERY}');
    update public.ai_reply_drafts set status = 'approved', error_code = null where send_job_id = '${JOB_DRAFT}';
    update public.calendar_appointments set meeting_delivery = '{"state":"queued","generation":"1"}' where id = '${COMMITMENT}';
    delete from public.agent_inbox_items where organization_id = '${ORG}' and ref_kind = 'appointment';
    update public.messages set status = 'queued', error_code = null where id in ('${MSG}', '${MSG_B}');
    update public.conversations set last_inbound_at = null
     where id in ('${CONVERSATIONA_1}', '${CONVERSATIONA_2}', '${CONVERSATIONGROUP}');
    delete from public.agent_inbox_items where organization_id = '${ORG}' and kind = 'org_reativada';
  `);
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${OWNER}', 'dono-0501@invariant.test'),
      ('${SUPPORT}', 'suporte-0501@invariant.test'),
      ('${ADMIN}', 'admin-a-0501@invariant.test')
      on conflict do nothing;
    insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason) values
      ('${OWNER}', '${OWNER}', 'full', false, 'fixture do invariante 0501'),
      ('${SUPPORT}', '${OWNER}', 'support_readonly', false, 'fixture do invariante 0501')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'org-0501-a', 'Org 0501 A', 'Org 0501 A'),
      ('${ORG_B}', 'org-0501-b', 'Org 0501 B', 'Org 0501 B'),
      ('${ORG_C}', 'org-0501-c', 'Org 0501 C', 'Org 0501 C'),
      ('${ORG_R}', 'org-0501-r', 'Org 0501 R', 'Org 0501 R')
      on conflict (id) do nothing;
    -- 0552: a suspensão por cobrança só alcança org COM assinatura (sem linha =
    -- isenta, spec §3.1). A org A é a que os casos suspendem por cobrança.
    insert into public.cobranca_planos (id, nome, preco_cents, intervalo) values
      ('c0de0501-8888-4000-8000-000000000001', 'Plano do invariante 0501', 4990, 'mes')
      on conflict (id) do nothing;
    insert into public.cobranca_assinaturas (organization_id, plano_id) values
      ('${ORG}', 'c0de0501-8888-4000-8000-000000000001')
      on conflict (organization_id) do nothing;
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${ADMIN}', '${ORG}', 'admin', now()) on conflict do nothing;
    do $s$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted) values
        ('${SESSIONA}', '${ORG}', 'org-0501-a', '\\x00'::bytea),
        ('${SESSIONB}', '${ORG_B}', 'org-0501-b', '\\x00'::bytea);
    exception when unique_violation then null; end $s$;
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACTA_1}', '${ORG}', 'Contato 0501 A1'),
      ('${CONTACTA_2}', '${ORG}', 'Contato 0501 A2'),
      ('${CONTACT_B}', '${ORG_B}', 'Contato 0501 B'),
      ('${CONTACTGROUP}', '${ORG}', 'Grupo 0501 A')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status) values
      ('${CONVERSATIONA_1}', '${ORG}', '${CONTACTA_1}', '${SESSIONA}', 'open'),
      ('${CONVERSATIONA_2}', '${ORG}', '${CONTACTA_2}', '${SESSIONA}', 'open'),
      ('${CONVERSATION_B}', '${ORG_B}', '${CONTACT_B}', '${SESSIONB}', 'open')
      on conflict (id) do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, is_group)
      values ('${CONVERSATIONGROUP}', '${ORG}', '${CONTACTGROUP}', '${SESSIONA}', 'open', true)
      on conflict (id) do nothing;
    -- 'watchdog' não tem contato nem fronteira de atendimento (fn_job_service_boundary
    -- devolve cedo): é a forma mais barata de um job 'pending' de verdade.
    insert into public.job_queue (id, organization_id, kind, status) values
      ('${JOB}', '${ORG}', 'watchdog', 'pending'),
      ('${JOB_B}', '${ORG_B}', 'watchdog', 'pending')
      on conflict (id) do nothing;
    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, status, sent_via, body) values
      ('${MSG}', '${ORG}', '${CONVERSATIONA_1}', '${SESSIONA}', '${CONTACTA_1}', 'text', 'outbound', 'queued', 'user', 'resposta na fila'),
      ('${MSG_B}', '${ORG_B}', '${CONVERSATION_B}', '${SESSIONB}', '${CONTACT_B}', 'text', 'outbound', 'queued', 'user', 'resposta na fila')
      on conflict (id) do nothing;
    -- Rascunho aprovado com o envio na fila, e link do Meet com a entrega na fila:
    -- os dois estados que dependem de um job 'pending' e que o acerto normal
    -- (fn_reply_settle / fn_meet_delivery_settle) nunca alcança se o job é
    -- falhado por fora.
    insert into public.ai_agents (id, organization_id, name, system_prompt)
      values ('${AGENT}', '${ORG}', 'Agente 0501', 'x') on conflict (id) do nothing;
    insert into public.ai_agent_versions (id, organization_id, agent_id, version_number, system_prompt, provider, model)
      values ('${VERSIONA}', '${ORG}', '${AGENT}', 1, 'x', 'anthropic', 'm') on conflict (id) do nothing;
    insert into public.job_queue (id, organization_id, contact_id, kind, status) values
      ('${JOB_DRAFT}', '${ORG}', '${CONTACTA_1}', 'approved_reply', 'pending'),
      ('${JOB_DELIVERY}', '${ORG}', '${CONTACTA_1}', 'transactional_delivery', 'pending')
      on conflict (id) do nothing;
    insert into public.ai_reply_drafts
      (organization_id, conversation_id, contact_id, agent_id, agent_version_id, channel_session_id,
       service_boundary, context_revision, operation_revision, status, send_job_id)
      values ('${ORG}', '${CONVERSATIONA_1}', '${CONTACTA_1}', '${AGENT}', '${VERSIONA}', '${SESSIONA}',
              '{}', 1, 1, 'approved', '${JOB_DRAFT}')
      on conflict do nothing;
    insert into public.calendar_appointments (id, organization_id, title, starts_at, ends_at, contact_id)
      values ('${COMMITMENT}', '${ORG}', 'Reunião 0501', now() + interval '1 day', now() + interval '1 day 1 hour', '${CONTACTA_1}')
      on conflict (id) do nothing;
    update public.calendar_appointments set meeting_delivery_job_id = '${JOB_DELIVERY}' where id = '${COMMITMENT}';
  `);
});

beforeEach(restart);

describe("fn_org_operante — the SQL ruler of the predicate", () => {
  it("only `active` operates; suspended, archived, redacted and non-existent do not operate", () => {
    sql(`
      update public.organizations set status = 'suspended', suspended_kind = 'administrativa', suspended_at = now() where id = '${ORG}';
      update public.organizations set status = 'archived' where id = '${ORG_C}';
      update public.organizations set status = 'redacted', suspended_kind = 'cobranca' where id = '${ORG_R}';
    `);
    expect(operante(ORG_B)).toBe("true");
    expect(operante(ORG)).toBe("false");
    expect(operante(ORG_C)).toBe("false");
    expect(operante(ORG_R)).toBe("false");
    expect(operante(ORG_FORJADA)).toBe("false");
  });

  it("the COMMENT of the column that every self-hoster writes cites the right migration (0501; in main, 0495 to 0499 are from other PRs)", () => {
    expect(
      value(`select col_description('public.organizations'::regclass, (select attnum from pg_attribute where attrelid = 'public.organizations'::regclass and attname = 'suspended_kind'));`),
    ).toContain("(migration 0501)");
  });

  it("⭐ suspension type is closed vocabulary", () => {
    const e = errorOf(`update public.organizations set suspended_kind = 'fraude' where id = '${ORG}';`);
    expect(e).toContain("23514");
    expect(e).toContain("organizations_suspended_kind_check");
  });

  it("the session does not execute fn_org_operante (EXECUTE only the service_role)", () => {
    const e = errorOf(userLocal(ADMIN, `select public.fn_org_operante('${ORG}')`));
    expect(e).toContain("42501");
    expect(e).toContain("permission denied");
  });
});

describe("inv. 2 — status and suspension only change via the server", () => {
  for (const [scope, user] of [
    ["support_readonly", SUPPORT],
    ["full", OWNER],
  ] as const) {

    const refusalUpdate = (dml: string, label?: string): void => {
      if (scope === "support_readonly") {
        expect(writeCountAs(user, dml), label).toBe(0);
        return;
      }
      const e = errorOf(userLocal(user, dml));
      expect(e, label).toContain("42501");
      expect(e, label).toContain("estado_da_organizacao_so_pelo_servidor");
    };

    it(`⭐ platform admin ${scope} does not reactivate a suspension by PostgREST`, () => {
      sql(`update public.organizations set status = 'suspended', suspended_kind = 'cobranca', suspended_at = now() where id = '${ORG_C}';`);
      refusalUpdate(`update public.organizations set status = 'active' where id = '${ORG_C}'`);
      expect(state(ORG_C)).toBe("suspended/cobranca");
    });

    it(`⭐ platform admin ${scope} does not change the suspension type`, () => {
      sql(`update public.organizations set status = 'suspended', suspended_kind = 'administrativa', suspended_at = now() where id = '${ORG_C}';`);
      refusalUpdate(`update public.organizations set suspended_kind = 'cobranca' where id = '${ORG_C}'`);
      expect(state(ORG_C)).toBe("suspended/administrativa");
    });

    it(`⭐ platform admin ${scope} does not suspend or rewrite authorship by PostgREST`, () => {
      for (const assignment of [
        `status = 'suspended'`,
        `suspended_at = now()`,
        `suspended_reason = 'forjado'`,
        `suspended_by = '${user}'`,
        `created_by = '${user}'`,
      ]) {
        refusalUpdate(`update public.organizations set ${assignment} where id = '${ORG_C}'`, assignment);
      }
      expect(state(ORG_C)).toBe("active/-");
    });

    it(`⭐ platform admin ${scope} does not record the anonymization date by PostgREST`, () => {
      refusalUpdate(`update public.organizations set redacted_at = now() where id = '${ORG_C}'`);
      expect(value(`select coalesce(redacted_at::text, '-') from public.organizations where id = '${ORG_C}';`)).toBe("-");
    });

    it(`⭐ platform admin ${scope} does not create organization via PostgREST`, () => {
      const e = errorOf(
        userLocal(
          user,
          `insert into public.organizations (id, slug, legal_name, display_name) values ('${ORG_FORJADA}', 'forjada-0501', 'Forjada', 'Forjada')`,
        ),
      );
      expect(e).toContain("42501");
      expect(e).toContain("organizacao_nasce_so_pelo_servidor");
      expect(value(`select count(*) from public.organizations where id = '${ORG_FORJADA}';`)).toBe("0");
    });
  }

  it("control: RLS lets the owner write name and zone for the session (which updateTenant writes)", () => {
    expect(
      writeCountAs(
        OWNER,
        `update public.organizations set display_name = 'Org 0501 C renomeada', timezone = 'America/Manaus' where id = '${ORG_C}'`,
      ),
    ).toBe(1);
    expect(value(`select display_name || '|' || timezone from public.organizations where id = '${ORG_C}';`)).toBe(
      "Org 0501 C renomeada|America/Manaus",
    );
  });

  it("control: service_role (server route, LGPD worker) writes status", () => {
    sql(`set role service_role;\nupdate public.organizations set status = 'redacted' where id = '${ORG_C}';`);
    expect(state(ORG_C)).toBe("redacted/-");

    sql(`set role service_role;\nupdate public.organizations set redacted_at = now() where id = '${ORG_C}';`);
    expect(value(`select (redacted_at is not null)::text from public.organizations where id = '${ORG_C}';`)).toBe("true");
  });
});

describe("inv. 4 — fn_suspender_organizacao to the queue and writes in a single transaction", () => {
  it("⭐ suspend: type and authorship recorded, pending → failed, queued → failed; the neighbor remains untouched", () => {
    const before = events(ORG, "tenant.suspended");
    expect(suspend(ORG, "administrativa")).toEqual({ changed: true });
    expect(state(ORG)).toBe("suspended/administrativa");
    expect(
      value(
        `select suspended_reason || '|' || suspended_by || '|' || (suspended_at is not null)::text from public.organizations where id = '${ORG}';`,
      ),
    ).toBe(`${REASON}|${OWNER}|true`);
    expect(value(`select status || '|' || last_error from public.job_queue where id = '${JOB}';`)).toBe(
      "failed|org_nao_operante",
    );
    expect(value(`select status || '|' || error_code from public.messages where id = '${MSG}';`)).toBe(
      "failed|org_suspensa",
    );
    expect(events(ORG, "tenant.suspended")).toBe(before + 1);
    expect(
      value(
        `select payload->>'kind' || '|' || status from public.event_log where organization_id = '${ORG}' and event_type = 'tenant.suspended' order by created_at desc limit 1;`,
      ),
    ).toBe("administrativa|done");
    expect(state(ORG_B)).toBe("active/-");
    expect(value(`select status from public.job_queue where id = '${JOB_B}';`)).toBe("pending");
    expect(value(`select status from public.messages where id = '${MSG_B}';`)).toBe("queued");
  });

  it("⭐ the approved draft whose submission was in the queue becomes failed|org_suspensa, and is no longer 'awaiting submission'", () => {
    expect(suspend(ORG, "administrativa")).toEqual({ changed: true });
    expect(value(`select status || '|' || last_error from public.job_queue where id = '${JOB_DRAFT}';`)).toBe(
      "failed|org_nao_operante",
    );
    expect(value(`select status || '|' || error_code from public.ai_reply_drafts where send_job_id = '${JOB_DRAFT}';`)).toBe(
      "failed|org_suspensa",
    );
  });

  it("⭐ the Meet link whose delivery was in the queue has a state failed and is notified in the Center", () => {
    expect(suspend(ORG, "administrativa")).toEqual({ changed: true });
    expect(
      value(
        `select (meeting_delivery->>'state') || '|' || (meeting_delivery->>'error') || '|' || (meeting_delivery ? 'settled_at')::text from public.calendar_appointments where id = '${COMMITMENT}';`,
      ),
    ).toBe("failed|org_suspensa|true");
    expect(
      value(
        `select count(*) from public.agent_inbox_items where organization_id = '${ORG}' and ref_kind = 'appointment' and ref_id = '${COMMITMENT}' and status = 'open';`,
      ),
    ).toBe("1");
  });

  it("idempotent: suspending again for the same type does not change anything or emit a 2nd event", () => {
    suspend(ORG, "cobranca");
    const before = events(ORG, "tenant.suspended");
    expect(suspend(ORG, "cobranca")).toEqual({ changed: false, motivo: "ja_suspensa" });
    expect(events(ORG, "tenant.suspended")).toBe(before);
    expect(state(ORG)).toBe("suspended/cobranca");
  });

  it("the administrative one prevails in both directions, without restarting the beginning of the suspension", () => {
    suspend(ORG, "administrativa");
    expect(suspend(ORG, "cobranca")).toEqual({ changed: false, motivo: "administrativa_prevalece" });
    expect(state(ORG)).toBe("suspended/administrativa");

    restart();
    suspend(ORG, "cobranca");
    const start = value(`select suspended_at::text from public.organizations where id = '${ORG}';`);
    expect(suspend(ORG, "administrativa")).toEqual({ changed: true });
    expect(state(ORG)).toBe("suspended/administrativa");
    expect(value(`select suspended_at::text from public.organizations where id = '${ORG}';`)).toBe(start);
  });

  it("the event is born in the SAME transaction: visible before commit, disappears on rollback", () => {
    const before = events(ORG, "tenant.suspended");
    const output = sql(`
      begin;
      set local role service_role;
      select public.fn_suspender_organizacao('${ORG}', 'administrativa', '${REASON}', '${OWNER}');
      reset role;
      select 'dentro:' || count(*) from public.event_log where organization_id = '${ORG}' and event_type = 'tenant.suspended';
      rollback;
    `);
    expect(output.split("\n")).toContain(`dentro:${before + 1}`);
    expect(events(ORG, "tenant.suspended")).toBe(before);
    expect(state(ORG)).toBe("active/-");
    expect(value(`select status from public.job_queue where id = '${JOB}';`)).toBe("pending");
  });

  it("type out of vocabulary is 22023; non-existent organization is P0002", () => {
    expect(errorOf(`set role service_role;\nselect public.fn_suspender_organizacao('${ORG}', 'fraude', '${REASON}', null);`)).toContain("22023");
    expect(errorOf(`set role service_role;\nselect public.fn_suspender_organizacao('${ORG_FORJADA}', 'administrativa', '${REASON}', null);`)).toContain("P0002");
    expect(state(ORG)).toBe("active/-");
  });

  it("⭐ no session performs the suspend function", () => {
    for (const user of [OWNER, SUPPORT, ADMIN]) {
      const e = errorOf(
        userLocal(user, `select public.fn_suspender_organizacao('${ORG}', 'administrativa', '${REASON}', '${user}')`),
      );
      expect(e, user).toContain("42501");
      expect(e, user).toContain("permission denied");
    }
    expect(state(ORG)).toBe("active/-");
  });
});

describe("inv. 3 — with the org suspended, the bus and the LGPD remain alive", () => {
  beforeEach(() => {
    suspend(ORG, "administrativa");
  });

  it("emit_event by the server (what LGPD approval does) writes to the suspended org", () => {
    const before = events(ORG, "lgpd.data_request_received");
    sql(`set role service_role;
      select public.emit_event('lgpd.data_request_received', 'lgpd_request', '${ORDER_LGPD}',
        jsonb_build_object('request_id', '${ORDER_LGPD}', 'manually_approved', true), '{}'::jsonb, '${ORG}');`);
    expect(events(ORG, "lgpd.data_request_received")).toBe(before + 1);
  });

  it("emit_event by suspended org admin session continues to work", () => {
    const before = events(ORG, "contact.updated");
    sql(userLocal(ADMIN, `select public.emit_event('contact.updated', 'contact', '${CONTACTA_1}', '{}'::jsonb, '{}'::jsonb, '${ORG}')`));
    expect(events(ORG, "contact.updated")).toBe(before + 1);
  });

  it("the active neighbor continues normally: operating, queue intact, bus alive", () => {
    expect(operante(ORG)).toBe("false");
    expect(operante(ORG_B)).toBe("true");
    expect(value(`select status from public.job_queue where id = '${JOB_B}';`)).toBe("pending");
    expect(value(`select status from public.messages where id = '${MSG_B}';`)).toBe("queued");
    const before = events(ORG_B, "contact.updated");
    sql(`set role service_role;
      select public.emit_event('contact.updated', 'contact', '${CONTACT_B}', '{}'::jsonb, '{}'::jsonb, '${ORG_B}');`);
    expect(events(ORG_B, "contact.updated")).toBe(before + 1);
  });
});

describe("inv. 4 — fn_reativar_organizacao returns without a burst and calls the human", () => {
  const bodyOfItem = () =>
    value(
      `select coalesce(string_agg(severity || '|' || coalesce(ref_kind, 'null') || '|' || body, ' ## '), '-') from public.agent_inbox_items where organization_id = '${ORG}' and kind = 'org_reativada';`,
    );

  it("⭐ reactivates the administrative, resets the suspension, fails the remaining pending and opens ONE item with the count", () => {
    suspend(ORG, "administrativa");

    sql(`
      update public.conversations set last_inbound_at = clock_timestamp() where id in ('${CONVERSATIONA_1}', '${CONVERSATIONA_2}');
      insert into public.job_queue (id, organization_id, kind, status) values ('${JOB_REMANESCENTE}', '${ORG}', 'watchdog', 'pending');
    `);
    const before = events(ORG, "tenant.reactivated");

    expect(reactivate(ORG, "administrativa")).toEqual({ changed: true });

    expect(state(ORG)).toBe("active/-");
    expect(
      value(
        `select (suspended_at is null and suspended_reason is null and suspended_by is null)::text from public.organizations where id = '${ORG}';`,
      ),
    ).toBe("true");
    expect(value(`select count(*) from public.job_queue where organization_id = '${ORG}' and status = 'pending';`)).toBe("0");

    expect(value(`select status || '|' || last_error from public.job_queue where id = '${JOB_REMANESCENTE}';`)).toBe(
      "failed|org_nao_operante",
    );
    expect(bodyOfItem()).toBe(
      "warn|null|2 conversas receberam mensagem enquanto a conta estava suspensa.",
    );
    expect(events(ORG, "tenant.reactivated")).toBe(before + 1);
    expect(
      value(
        `select payload->>'conversas_com_mensagem' from public.event_log where organization_id = '${ORG}' and event_type = 'tenant.reactivated' order by created_at desc limit 1;`,
      ),
    ).toBe("2");
  });

  it("a single conversation: singular phrase; message from BEFORE suspension does not count", () => {
    sql(`update public.conversations set last_inbound_at = now() - interval '1 day' where id = '${CONVERSATIONA_2}';`);
    suspend(ORG, "administrativa");
    sql(`update public.conversations set last_inbound_at = clock_timestamp() where id = '${CONVERSATIONA_1}';`);
    expect(reactivate(ORG, "administrativa")).toEqual({ changed: true });
    expect(bodyOfItem()).toBe(
      "warn|null|1 conversa recebeu mensagem enquanto a conta estava suspensa.",
    );
  });

  it("⭐ group conversation does not count: the AI does not answer groups", () => {
    suspend(ORG, "administrativa");
    sql(`update public.conversations set last_inbound_at = clock_timestamp() where id in ('${CONVERSATIONA_1}', '${CONVERSATIONGROUP}');`);
    expect(reactivate(ORG, "administrativa")).toEqual({ changed: true });
    expect(bodyOfItem()).toBe("warn|null|1 conversa recebeu mensagem enquanto a conta estava suspensa.");
  });

  it("no new conversation: reactivates without opening item", () => {
    suspend(ORG, "administrativa");
    expect(reactivate(ORG, "administrativa")).toEqual({ changed: true });
    expect(bodyOfItem()).toBe("-");
  });

  it("⭐ the type is required: administrative does not undo billing, billing does not undo administrative", () => {
    suspend(ORG, "cobranca");
    expect(reactivate(ORG, "administrativa")).toEqual({ changed: false, motivo: "suspensao_de_cobranca" });
    expect(state(ORG)).toBe("suspended/cobranca");
    expect(reactivate(ORG, "cobranca")).toEqual({ changed: true });
    expect(state(ORG)).toBe("active/-");

    suspend(ORG, "administrativa");
    expect(reactivate(ORG, "cobranca")).toEqual({ changed: false, motivo: "suspensao_administrativa" });
    expect(state(ORG)).toBe("suspended/administrativa");
  });

  it("idempotent: reactivating an active org is eventless no-op", () => {
    const before = events(ORG, "tenant.reactivated");
    expect(reactivate(ORG, "administrativa")).toEqual({ changed: false, motivo: "nao_suspensa" });
    expect(events(ORG, "tenant.reactivated")).toBe(before);
  });

  it("written with residual type: neither suspends, nor reactivates, nor breaks", () => {
    sql(`update public.organizations set status = 'redacted', suspended_kind = 'cobranca' where id = '${ORG_R}';`);
    expect(suspend(ORG_R, "administrativa")).toEqual({ changed: false, motivo: "org_encerrada" });
    expect(reactivate(ORG_R, "cobranca")).toEqual({ changed: false, motivo: "nao_suspensa" });
    expect(state(ORG_R)).toBe("redacted/cobranca");
    expect(operante(ORG_R)).toBe("false");
  });

  it("legacy suspension without type (image before 0501) is valid as administrative", () => {
    sql(`update public.organizations set status = 'suspended', suspended_at = now() where id = '${ORG}';`);
    expect(reactivate(ORG, "cobranca")).toEqual({ changed: false, motivo: "suspensao_administrativa" });
    expect(reactivate(ORG, "administrativa")).toEqual({ changed: true });
    expect(state(ORG)).toBe("active/-");
  });
});
