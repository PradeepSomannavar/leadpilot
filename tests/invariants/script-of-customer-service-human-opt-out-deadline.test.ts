import { execFileSync } from "node:child_process";

import { beforeAll, describe, expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db`");
const containerName: string = container;

function sql(script: string): string {
  return execFileSync(
    "docker",
    [
      "exec", "-i", containerName, "psql", "-U", "postgres", "-d", "postgres",
      "-v", "ON_ERROR_STOP=1", "-tA", "-f", "-",
    ],
    { input: script, encoding: "utf8" },
  ).trim();
}

function last(out: string): string {
  const rows = out.split("\n");
  return rows[rows.length - 1] ?? "";
}

const ORG = "03970000-0000-4000-8000-00000000000a";
const SESSION = "03970000-2222-4000-8000-00000000000a";
const SCRIPT = "03970000-3333-4000-8000-00000000000a";
const VERSION = "03970000-4444-4000-8000-00000000000a";
const SCRIPT_24_H = "03970000-3333-4000-8000-0000000000b1";
const VERSION_24_H = "03970000-4444-4000-8000-0000000000b1";
const HUMAN = "03970000-5555-4000-8000-000000000001";
const OPT_OUT = "03970000-5555-4000-8000-000000000002";
const PHONE = "03970000-5555-4000-8000-000000000003";
const WON = "03970000-5555-4000-8000-000000000004";
const RECENT = "03970000-5555-4000-8000-000000000005";
const DEADLINE_SHORT = "03970000-5555-4000-8000-000000000006";
const CONVERSATION_PHONE = "03970000-6666-4000-8000-000000000003";

function graph(settings: Record<string, unknown>): string {
  return JSON.stringify({
    nodes: [
      { id: "t", type: "trigger", label: "Start", position: { x: 0, y: 0 }, config: {} },
      {
        id: "c1",
        type: "collect",
        label: "Name",
        position: { x: 0, y: 0 },
        config: { key: "nome_completo", label: "Full name", type: "text", required: true, permite_correcao: true },
      },
      { id: "e", type: "end", label: "End", position: { x: 0, y: 0 }, config: { outcome: "converted" } },
    ],
    edges: [
      { id: "a", source: "t", target: "c1", priority: 0, condition: { type: "always" } },
      { id: "b", source: "c1", target: "e", priority: 0, condition: { type: "always" } },
    ],
    settings,
  });
}

function scriptLocal(contact: string, opts: { pointer?: string; versao?: string; inicio?: string } = {}): string {
  return `
    insert into public.followup_enrollments
      (organization_id, pointer_id, version_id, contact_id, current_node_id, status, next_eval_at, started_at)
    values ('${ORG}', '${opts.pointer ?? SCRIPT}', '${opts.versao ?? VERSION}', '${contact}', 't', 'coletando', null,
            ${opts.inicio ?? "now()"});`;
}

function status(contact: string): string {
  return sql(`
    select e.status || '|' || coalesce(e.cancel_reason, '') || '|' ||
           coalesce((select string_agg(ev.event_type || ':' || coalesce(ev.payload->>'motivo', ''), ',' order by ev.created_at)
                       from public.followup_enrollment_events ev
                      where ev.enrollment_id = e.id and ev.event_type in ('roteiro_cancelado','roteiro_expirado')), '')
      from public.followup_enrollments e where e.contact_id = '${contact}';`);
}

beforeAll(() => {
  const contacts = [HUMAN, OPT_OUT, PHONE, WON, RECENT, DEADLINE_SHORT]
    .map((c, i) => `('${c}', '${ORG}', 'Contato ${i}')`)
    .join(", ");
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'roteiro-0397', 'Roteiro 0397', 'Roteiro 0397');
    insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
      values ('${SESSION}', '${ORG}', 'roteiro-0397', '\\x00'::bytea);
    insert into public.followup_flow_pointers (id, organization_id, name, status, surface) values
      ('${SCRIPT}', '${ORG}', 'Cadastro', 'active', 'atendimento'),
      ('${SCRIPT_24_H}', '${ORG}', 'Cadastro curto', 'active', 'atendimento');
    insert into public.followup_flow_versions (id, organization_id, pointer_id, graph) values
      ('${VERSION}', '${ORG}', '${SCRIPT}', '${graph({ max_tentativas_pergunta: 3 })}'::jsonb),
      ('${VERSION_24_H}', '${ORG}', '${SCRIPT_24_H}', '${graph({ max_tentativas_pergunta: 3, expira_em_horas: 24 })}'::jsonb);
    insert into public.contacts (id, organization_id, name) values ${contacts};
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION_PHONE}', '${ORG}', '${PHONE}', '${SESSION}', 'open');
    ${scriptLocal(HUMAN)}
    ${scriptLocal(OPT_OUT)}
    ${scriptLocal(PHONE)}
    ${scriptLocal(WON, { inicio: "now() - interval '80 hours'" })}
    ${scriptLocal(RECENT, { inicio: "now() - interval '80 hours'" })}
    ${scriptLocal(DEADLINE_SHORT, { pointer: SCRIPT_24_H, versao: VERSION_24_H, inicio: "now() - interval '30 hours'" })}
    -- O RECENTE começou há 80 h, mas o roteiro leu uma mensagem dele há 1 h.
    insert into public.followup_enrollment_events (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key, created_at)
      select '${ORG}', e.id, 'c1', 'roteiro_mensagem', '{}'::jsonb, 'roteiro_msg:recente', now() - interval '1 hour'
        from public.followup_enrollments e where e.contact_id = '${RECENT}';
  `);
});

describe("human assumed and opt-out close the script, in one place", () => {
  it("⭐ force_human turning true: canceled, with event human_assumed", () => {
    sql(`update public.contacts set force_human = true where id = '${HUMAN}';`);
    expect(status(HUMAN)).toBe("cancelled|Humano assumiu o atendimento|roteiro_cancelado:humano_assumiu");
  });

  it("⭐ opt-out (is_blocked turning true): canceled, with opt_out event", () => {
    sql(`update public.contacts set is_blocked = true where id = '${OPT_OUT}';`);
    expect(status(OPT_OUT)).toBe("cancelled|Contato pediu para parar (opt-out)|roteiro_cancelado:opt_out");
  });

  it("the short pause for cell phone response DOES NOT end — the script returns with the AI", () => {
    sql(`update public.conversations set bot_silenced_until = now() + interval '2 hours', last_handoff_at = now()
          where id = '${CONVERSATION_PHONE}';`);
    expect(status(PHONE)).toBe("coletando||");
  });

  it("recording force_human again (already true) doesn't duplicate anything", () => {
    sql(`update public.contacts set force_human = true where id = '${HUMAN}';`);
    expect(status(HUMAN)).toBe("cancelled|Humano assumiu o atendimento|roteiro_cancelado:humano_assumiu");
  });
});

describe("deadline: fn_encerrar_roteiros_vencidos", () => {
  it("anon and authenticated don't run it", () => {
    expect(
      sql(`select has_function_privilege('anon', 'public.fn_encerrar_roteiros_vencidos(int)', 'execute')::text || ',' ||
                  has_function_privilege('authenticated', 'public.fn_encerrar_roteiros_vencidos(int)', 'execute')::text;`),
    ).toBe("false,false");
  });

  it("⭐ closes the expired one (default 72 hours and the deadline in the graph), not the one that read the message just now", () => {
    const closed = Number(last(sql(`select public.fn_encerrar_roteiros_vencidos(1000);`)));
    expect(closed).toBeGreaterThanOrEqual(2);
    expect(status(WON)).toBe("cancelled|Roteiro expirou sem resposta|roteiro_expirado:");
    expect(status(DEADLINE_SHORT)).toBe("cancelled|Roteiro expirou sem resposta|roteiro_expirado:");
    expect(status(RECENT)).toBe("coletando||");
    expect(status(PHONE)).toBe("coletando||");
  });

  it("running again does not close or record anything else", () => {
    sql(`select public.fn_encerrar_roteiros_vencidos(1000);`);
    expect(status(WON)).toBe("cancelled|Roteiro expirou sem resposta|roteiro_expirado:");
    expect(status(RECENT)).toBe("coletando||");
  });
});
