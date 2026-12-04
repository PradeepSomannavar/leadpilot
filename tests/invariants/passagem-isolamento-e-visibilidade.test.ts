import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "02910000-0000-4000-8000-000000000001";

const ATTENDANT = "02910000-1111-4000-8000-000000000001";

const ATTENDANT_B = "02910000-1111-4000-8000-000000000002";
const MANAGER = "02910000-1111-4000-8000-000000000003";
const READER = "02910000-1111-4000-8000-000000000004";
const SESSION = "02910000-2222-4000-8000-000000000001";
const CONTACT = "02910000-3333-4000-8000-000000000001";
const CONVERSATION = "02910000-4444-4000-8000-000000000001";
const HANDOFF = "02910000-7777-4000-8000-000000000001";

function member(userId: string): string {
  return `set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);`;
}

function accountMember(userId: string, query: string): number {
  const output = sql(`${member(userId)}\n${query};`).trim();
  const last = output.split("\n").at(-1) ?? "";
  if (!/^\d+$/.test(last)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(last);
}

const HOWMANY_PASSAGES = `select count(*) from public.passagens_de_atendimento
   where organization_id = '${ORG}' and conversation_id = '${CONVERSATION}'`;

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ATTENDANT}', 'passagem-0291-a@invariant.test'),
      ('${ATTENDANT_B}', 'passagem-0291-b@invariant.test'),
      ('${MANAGER}',      'passagem-0291-gestor@invariant.test'),
      ('${READER}',      'passagem-0291-leitor@invariant.test')
      on conflict do nothing;

    -- visibility_mode = 'own' é o modo mais estrito, e é o único em que o
    -- recorte por atendente aparece: em 'all' todo mundo lê, e em
    -- 'own_and_unassigned' (o default) uma conversa SEM dono é visível a todos.
    -- Medir no default seria medir o caso em que a policy não faz diferença.
    insert into public.organizations (id, slug, legal_name, display_name, settings)
      values ('${ORG}', 'passagem-0291', 'Passagem 0291 Invariant', 'Passagem 0291',
              '{"visibility_mode":"own"}'::jsonb)
      on conflict (id) do update set settings = excluded.settings;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ATTENDANT}', '${ORG}', 'agent',   now()),
      ('${ATTENDANT_B}', '${ORG}', 'agent',   now()),
      ('${MANAGER}',      '${ORG}', 'manager', now()),
      ('${READER}',      '${ORG}', 'viewer',  now())
      on conflict do nothing;

    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'passagem-0291', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Passagem 0291 Contato')
      on conflict do nothing;

    -- A conversa tem DONO, e é isso que faz a medição existir.
    insert into public.conversations
        (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSION}', 'open', '${ATTENDANT}')
      on conflict (id) do update set assigned_to_user_id = excluded.assigned_to_user_id;

    insert into public.passagens_de_atendimento
        (id, organization_id, contact_id, conversation_id, motor, origem, motivo_codigo,
         title, body, notes)
      select '${HANDOFF}', '${ORG}', '${CONTACT}', '${CONVERSATION}', 'engine',
             'pedido_explicito', 'requested_human',
             'quer falar com alguem sobre a cobranca',
             'Por que a IA passou: O cliente pediu para falar com uma pessoa',
             'isso esta errado, quero falar com uma pessoa'
       where not exists (select 1 from public.passagens_de_atendimento
                          where organization_id = '${ORG}' and id = '${HANDOFF}');
  `);
});

describe("0291 — the passage respects the visibility of the conversation", () => {
  it("VACUITY CONTROL: the line exists in the bank", () => {
    const total = sql(`${HOWMANY_PASSAGES};`).trim().split("\n").at(-1);
    expect(Number(total), "a semente da passagem não entrou").toBe(1);
  });

  it("the OWNER of the conversation reads the briefing (positive control)", () => {
    expect(accountMember(ATTENDANT, HOWMANY_PASSAGES)).toBe(1);
  });

  it("the COLLEAGUE who does not see the conversation DOES NOT read the briefing", () => {
    expect(
      accountMember(ATTENDANT_B, HOWMANY_PASSAGES),
      "um atendente leu o briefing de uma conversa que a RLS lhe esconde",
    ).toBe(0);
  });

  it("the MANAGER reads — by design, not by accident", () => {
    expect(accountMember(MANAGER, HOWMANY_PASSAGES)).toBe(1);
  });

  it("the READER does not read — the policy requires paper `agent` or above", () => {
    expect(accountMember(READER, HOWMANY_PASSAGES)).toBe(0);
  });

  it("none of the four INSERT — the server writes", () => {
    for (const who of [ATTENDANT, ATTENDANT_B, MANAGER, READER]) {
      let error: string | null = null;
      try {
        sql(`${member(who)}
          insert into public.passagens_de_atendimento
            (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body)
          values ('${ORG}', '${CONTACT}', '${CONVERSATION}', 'engine', 'pedido_explicito',
                  'requested_human', 'forjado');`);
      } catch (err) {
        error = motivoDoErro(err);
      }
      expect(error, `${who} inseriu na tabela SEM erro — a escrita está exposta`).not.toBeNull();
      expect(error).toContain("permission denied");
    }
  });

  it("none of the four ALTER or DELETE — the fact does not rewrite itself", () => {
    for (const who of [ATTENDANT, MANAGER]) {
      for (const command of [
        `update public.passagens_de_atendimento set body = 'reescrito'
           where organization_id = '${ORG}' and id = '${HANDOFF}';`,
        `delete from public.passagens_de_atendimento
           where organization_id = '${ORG}' and id = '${HANDOFF}';`,
      ]) {
        let error: string | null = null;
        try {
          sql(`${member(who)}\n${command}`);
        } catch (err) {
          error = motivoDoErro(err);
        }
        expect(error, `${who} executou "${command.slice(0, 40)}…" sem erro`).not.toBeNull();
        expect(error).toContain("permission denied");
      }
    }
    const remained = sql(
      `select count(*) from public.passagens_de_atendimento where id = '${HANDOFF}';`,
    )
      .trim()
      .split("\n")
      .at(-1);
    expect(Number(remained)).toBe(1);
  });

  it("coherence CHECK refuses `reconhecido_por` without `reconhecido_em`", () => {
    let error: string | null = null;
    try {
      sql(`update public.passagens_de_atendimento
             set reconhecido_por = '${ATTENDANT}', reconhecido_em = null
           where id = '${HANDOFF}';`);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "o banco aceitou dono sem data de reconhecimento").not.toBeNull();
    expect(error).toContain("passagens_reconhecimento_coerente");

    sql(`update public.passagens_de_atendimento
           set reconhecido_por = null, reconhecido_em = now() where id = '${HANDOFF}';
         update public.passagens_de_atendimento
           set reconhecido_por = null, reconhecido_em = null where id = '${HANDOFF}';`);
  });

  it("CHECK of `tentativas` refuses what is not list", () => {


    let error: string | null = null;
    try {
      sql(`update public.passagens_de_atendimento
             set tentativas = '{"o_que":"isto nao e uma lista"}'::jsonb
           where id = '${HANDOFF}';`);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "o banco aceitou `tentativas` que não é array").not.toBeNull();
    expect(error).toContain("tentativas");
  });
});
