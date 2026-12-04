import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { lastLine, sql } from "./gov-helpers";

const ORG = "05870587-0000-4000-8000-000000000001";
const CONTACT = "05870587-0000-4000-8000-000000000002";
const CONTACT_2 = "05870587-0000-4000-8000-000000000003";
const CONTACT_3 = "05870587-0000-4000-8000-000000000004";
const SESSION = "05870587-0000-4000-8000-000000000005";
const SESSION_2 = "05870587-0000-4000-8000-000000000006";
const CONVERSATION = "05870587-0000-4000-8000-000000000007";

const FUNCTIONS = [
  "fn_expurgar_telemetria_de_ia_vencida",
  "fn_expurgar_ritmo_de_envio_vencido",
  "fn_expurgar_copias_enviadas_vencidas",
  "fn_expurgar_checkpoints_superados",
] as const;

const account = (q: string): number => Number(lastLine(sql(q)));


function checkpoint(opts: {
  contato?: string;
  fronteira?: [string | null, number | null, string | null, number | null];
  idadeDias: number;
  jobId?: string | null;
}): string {
  const [conv, rev, dem, demRev] = opts.fronteira ?? [null, null, null, null];
  const lit = (v: string | number | null) => (v === null ? "null" : typeof v === "number" ? String(v) : `'${v}'`);
  return lastLine(


    sql(`
      with novo as (
        insert into lead_checkpoints
          (organization_id, contact_id, job_id, conversation_id, service_revision, demanda_id, demanda_revision, created_at)
        values ('${ORG}', '${opts.contato ?? CONTACT}', ${lit(opts.jobId ?? null)}, ${lit(conv)}, ${lit(rev)},
                ${lit(dem)}, ${lit(demRev)}, now() - interval '${opts.idadeDias} days')
        returning id
      )
      select id from novo;
    `),
  );
}

const there = (id: string): boolean => account(`select count(*) from lead_checkpoints where id = '${id}'`) === 1;

beforeAll(() => {
  sql(`
    insert into organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'org-retencao-0587', 'Org Retencao 0587 LTDA', 'Org 0587')
      on conflict (id) do nothing;
    insert into contacts (id, organization_id, name, phone_number) values
      ('${CONTACT}', '${ORG}', 'Lead 0587 A', '+5511900587001'),
      ('${CONTACT_2}', '${ORG}', 'Lead 0587 B', '+5511900587002'),
      ('${CONTACT_3}', '${ORG}', 'Lead 0587 C', '+5511900587003')
      on conflict (id) do nothing;
    insert into channel_sessions (id, organization_id, webhook_secret_encrypted, waha_session_name) values
      ('${SESSION}', '${ORG}', '\\x00', 'retencao-0587-a'),
      ('${SESSION_2}', '${ORG}', '\\x00', 'retencao-0587-b')
      on conflict (id) do nothing;
    insert into conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'ai_handling')
      on conflict (id) do nothing;
  `);
});

beforeEach(() => {
  sql(`
    delete from lead_checkpoints where organization_id = '${ORG}';
    delete from job_queue where organization_id = '${ORG}';
    delete from pacing_ledger where organization_id = '${ORG}';
    delete from outbound_copies where organization_id = '${ORG}';
    delete from channel_knobs where organization_id = '${ORG}';
    delete from llm_calls where organization_id = '${ORG}';
    delete from metrics where organization_id = '${ORG}';
    delete from skill_activations where organization_id = '${ORG}';
    delete from ai_router_decisions where organization_id = '${ORG}';
  `);
});

describe("lead_checkpoints — the last one of each frontier survives", () => {
  it("only erases the OVERCOME within the same border, never the last of it", () => {


    const k1 = checkpoint({ fronteira: [CONVERSATION, 1, null, null], idadeDias: 400 });
    const k2 = checkpoint({ fronteira: [CONVERSATION, 1, null, null], idadeDias: 300 });
    const k3 = checkpoint({ fronteira: [CONVERSATION, 1, null, null], idadeDias: 200 });
    const k4 = checkpoint({ fronteira: [CONVERSATION, 2, null, null], idadeDias: 400 });


    const k5 = checkpoint({ idadeDias: 400 });
    const k6 = checkpoint({ idadeDias: 350 });

    const k7 = checkpoint({ contato: CONTACT_2, idadeDias: 400 });

    expect(account(`select public.fn_expurgar_checkpoints_superados(0, 10000)`)).toBe(3);
    expect([k1, k2, k5].map(there)).toEqual([false, false, false]);
    expect([k3, k4, k6, k7].map(there)).toEqual([true, true, true, true]);
  });

  it("the most recent of each contact and each conversation remains the same after pruning", () => {


    checkpoint({ fronteira: [CONVERSATION, 1, null, null], idadeDias: 300 });
    checkpoint({ fronteira: [CONVERSATION, 1, null, null], idadeDias: 200 });
    checkpoint({ idadeDias: 100 });
    const last = (filter: string) =>
      lastLine(sql(`select id from lead_checkpoints where organization_id = '${ORG}' ${filter} order by seq desc limit 1`));
    const before = [last(`and contact_id = '${CONTACT}'`), last(`and conversation_id = '${CONVERSATION}'`)];
    expect(account(`select public.fn_expurgar_checkpoints_superados(0, 10000)`)).toBe(1);
    expect([last(`and contact_id = '${CONTACT}'`), last(`and conversation_id = '${CONVERSATION}'`)]).toEqual(before);
  });

  it("does not delete the checkpoint that a pending/running job will read", () => {
    sql(`
      insert into job_queue (id, organization_id, contact_id, kind, payload, status, created_at) values
        ('05870587-1111-4000-8000-000000000001', '${ORG}', '${CONTACT}', 'inbound_turn', '{}'::jsonb, 'done', now() - interval '400 days'),
        ('05870587-1111-4000-8000-000000000002', '${ORG}', '${CONTACT}', 'operator_turn',
         '{"origin_job_id":"05870587-1111-4000-8000-000000000001"}'::jsonb, 'pending', now()),
        ('05870587-1111-4000-8000-000000000003', '${ORG}', '${CONTACT_3}', 'inbound_turn', '{}'::jsonb, 'running', now() - interval '400 days');
    `);


    const ofOperador = checkpoint({ idadeDias: 400, jobId: "05870587-1111-4000-8000-000000000001" });
    checkpoint({ idadeDias: 300 });

    const ofRunning = checkpoint({ contato: CONTACT_3, idadeDias: 400, jobId: "05870587-1111-4000-8000-000000000003" });
    checkpoint({ contato: CONTACT_3, idadeDias: 300 });

    expect(account(`select public.fn_expurgar_checkpoints_superados(0, 10000)`)).toBe(0);
    expect([ofOperador, ofRunning].map(there)).toEqual([true, true]);


    sql(`update job_queue set status = 'done' where organization_id = '${ORG}'`);
    expect(account(`select public.fn_expurgar_checkpoints_superados(0, 10000)`)).toBe(2);
    expect([ofOperador, ofRunning].map(there)).toEqual([false, false]);
  });

  it("the floor is not drilled: knob 1 does not turn off after 20 days", () => {
    const newValue = checkpoint({ idadeDias: 20 });
    checkpoint({ idadeDias: 10 });
    expect(account(`select public.fn_expurgar_checkpoints_superados(1, 10000)`)).toBe(0);
    expect(there(newValue)).toBe(true);
  });

  it("the oldest protected does not lock the batch (filter before limit)", () => {
    checkpoint({ contato: CONTACT_2, idadeDias: 900 });
    const old = checkpoint({ idadeDias: 400 });
    checkpoint({ idadeDias: 300 });
    expect(account(`select public.fn_expurgar_checkpoints_superados(0, 1)`)).toBe(1);
    expect(there(old)).toBe(false);
  });
});

describe("pacing_ledger — the last submission of each number is", () => {
  it("erase the old one with the newest shipment, keep the last one even if it is old, and respect the 2-day limit", () => {
    sql(`
      insert into pacing_ledger (organization_id, channel_session_id, sent_at) values
        ('${ORG}', '${SESSION}', now() - interval '10 days'),
        ('${ORG}', '${SESSION}', now() - interval '3 days'),
        ('${ORG}', '${SESSION}', now() - interval '1 day'),
        ('${ORG}', '${SESSION}', now() - interval '1 hour'),
        ('${ORG}', '${SESSION_2}', now() - interval '20 days'),
        ('${ORG}', '${SESSION_2}', now() - interval '15 days');
    `);


    expect(account(`select public.fn_expurgar_ritmo_de_envio_vencido(0, 10000)`)).toBe(3);
    expect(account(`select count(*) from pacing_ledger where channel_session_id = '${SESSION}'`)).toBe(2);
    expect(
      account(`select count(*) from pacing_ledger where channel_session_id = '${SESSION_2}' and sent_at < now() - interval '14 days'`),
    ).toBe(1);
  });
});

describe("outbound_copies — the anti-replay window is", () => {
  function copias(session: string, n: number, ageDays: number): void {
    sql(`
      insert into outbound_copies (organization_id, channel_session_id, normalized_text, normalized_hash, sent_at)
      select '${ORG}', '${session}', 'copia ' || g, md5('copia ' || g), now() - make_interval(days => ${ageDays}, secs => g)
        from generate_series(1, ${n}) g;
    `);
  }

  it("saves the last 20 of the number even when old and deletes the rest after the deadline", () => {
    copias(SESSION, 25, 60);
    expect(account(`select public.fn_expurgar_copias_enviadas_vencidas(0, 10000)`)).toBe(5);
    expect(account(`select count(*) from outbound_copies where channel_session_id = '${SESSION}'`)).toBe(20);
  });

  it("windowSize knob greater than 20 enlarges what is left", () => {
    sql(`
      insert into channel_knobs (organization_id, channel_session_id, spinning_knobs)
      values ('${ORG}', '${SESSION_2}', '{"windowSize": 30}'::jsonb);
    `);
    copias(SESSION_2, 25, 60);
    expect(account(`select public.fn_expurgar_copias_enviadas_vencidas(0, 10000)`)).toBe(0);
  });

  it("the 7-day floor is not drilled, even outside the window", () => {
    copias(SESSION, 25, 3);
    expect(account(`select public.fn_expurgar_copias_enviadas_vencidas(1, 10000)`)).toBe(0);
  });
});

describe("AI telemetry — single deadline, floor 100, legacy copy preserved", () => {
  it("erase the old one from the four tables, keep the one above the floor", () => {
    sql(`
      insert into llm_calls (organization_id, provider, model, created_at) values
        ('${ORG}', 'anthropic', 'claude', now() - interval '150 days'),
        ('${ORG}', 'anthropic', 'claude', now() - interval '50 days');
      insert into metrics (organization_id, name, value, created_at) values
        ('${ORG}', 'run_cost_cents', 1, now() - interval '150 days'),
        ('${ORG}', 'run_cost_cents', 1, now() - interval '50 days');
      insert into skill_activations (organization_id, skill_name, trigger, created_at) values
        ('${ORG}', 'agendar', 'hard', now() - interval '150 days'),
        ('${ORG}', 'agendar', 'hard', now() - interval '50 days');
      insert into ai_router_decisions (organization_id, outcome, created_at) values
        ('${ORG}', 'fallback', now() - interval '150 days'),
        ('${ORG}', 'fallback', now() - interval '50 days');
    `);

    expect(account(`select public.fn_expurgar_telemetria_de_ia_vencida(1, 10000)`)).toBe(4);
    for (const t of ["llm_calls", "metrics", "skill_activations", "ai_router_decisions"]) {
      expect(account(`select count(*) from ${t} where organization_id = '${ORG}'`), t).toBe(1);
    }
  });

  it("the legacy copy of 0130 never comes out (update.sh would recopy it)", () => {
    sql(`
      insert into llm_calls (organization_id, provider, model, created_at, legacy_invocation_id)
      values ('${ORG}', 'desconhecido', 'gpt', now() - interval '900 days', gen_random_uuid());
    `);
    expect(account(`select public.fn_expurgar_telemetria_de_ia_vencida(0, 10000)`)).toBe(0);
  });
});

describe("the four functions are neither executable by anon nor authenticated", () => {
  it.each(FUNCTIONS)("%s", (fn) => {
    for (const role of ["anon", "authenticated"]) {
      expect(sql(`select has_function_privilege('${role}', 'public.${fn}(int,int)', 'EXECUTE')`), role).toBe("f");
    }


    expect(sql(`select has_function_privilege('service_role', 'public.${fn}(int,int)', 'EXECUTE')`)).toBe("t");
  });
});
