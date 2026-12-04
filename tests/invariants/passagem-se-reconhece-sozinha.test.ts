import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";

const ORG = "02930003-0000-4000-8000-000000000001";
const SESSION = "02930003-2222-4000-8000-000000000001";
const CONTACT = "02930003-3333-4000-8000-000000000001";
const OTHERCONTACT = "02930003-3333-4000-8000-000000000002";
const CONVERSATION = "02930003-4444-4000-8000-000000000001";
const OTHERCONVERSATION = "02930003-4444-4000-8000-000000000002";
const OWNER = "02930003-5555-4000-8000-000000000001";
const ESPECTADOR = "02930003-5555-4000-8000-000000000002";

function text(query: string): string {
  return (sql(query).trim().split("\n").at(-1) ?? "").trim();
}

function value(query: string): number {
  const output = text(query);
  if (!/^-?\d+$/.test(output)) throw new Error(`saída inesperada do psql: ${output}`);
  return Number(output);
}


function seed(conversation = CONVERSATION): void {
  sql(`
    delete from public.passagens_de_atendimento where organization_id = '${ORG}';
    delete from public.agent_inbox_items where organization_id = '${ORG}';
    update public.conversations set assigned_to_user_id = null, assignee_kind = null
      where organization_id = '${ORG}';
    insert into public.passagens_de_atendimento
      (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body)
      values ('${ORG}', '${CONTACT}', '${conversation}', 'engine', 'pedido_explicito',
              'requested_human', 'o briefing que quem assume le');
    insert into public.agent_inbox_items
      (organization_id, kind, severity, title, body, ref_kind, ref_id, status)
      values ('${ORG}', 'handoff', 'critical', 'assumir a conversa',
              'O cliente pediu para falar com uma pessoa', 'conversation', '${conversation}', 'open');
  `);
}

function recognized(): number {
  return value(
    `select count(*) from public.passagens_de_atendimento
      where organization_id = '${ORG}' and reconhecido_em is not null;`,
  );
}

function noticesAbertos(): number {
  return value(
    `select count(*) from public.agent_inbox_items
      where organization_id = '${ORG}' and kind = 'handoff' and status = 'open';`,
  );
}

beforeAll(() => {
  sql(`
    -- So (id, email): o stub de auth.users do banco efemero
    -- (scripts/test-db.sh) NAO tem aud nem role -- quem os pede leva
    -- 'column aud of relation users does not exist', e o arquivo INTEIRO e
    -- pulado: o rodape diz '10 skipped', nao '10 failed'. Medido.
    -- (sem crase nesta prosa: o bloco inteiro e um template literal de JS.)
    insert into auth.users (id, email)
      values ('${OWNER}',        'passagem-0293-dono@invariant.test'),
             ('${ESPECTADOR}',  'passagem-0293-viewer@invariant.test')
      on conflict do nothing;
    insert into public.organizations (id, slug, legal_name, display_name)
      values ('${ORG}', 'passagem-0293', 'Passagem 0293', 'Passagem 0293')
      on conflict do nothing;
    -- accepted_at, e nao status: a tabela nao tem coluna status, e e o
    -- accepted_at preenchido que fn_member_role_in_org le como membro ATIVO --
    -- sem ele, fn_conversation_assign recusa com assignee_not_eligible_member e
    -- o gatilho nunca chegaria a ser exercitado.
    -- (sem crase nesta prosa: o bloco inteiro e um template literal de JS.)
    insert into public.user_organizations (user_id, organization_id, role, accepted_at)
      values ('${OWNER}', '${ORG}', 'agent', now()),
             ('${ESPECTADOR}', '${ORG}', 'viewer', now()) on conflict do nothing;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSION}', '${ORG}', 'passagem-0293', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    insert into public.contacts (id, organization_id, display_name) values
      ('${CONTACT}',       '${ORG}', 'Passagem 0293 Contato'),
      ('${OTHERCONTACT}', '${ORG}', 'Passagem 0293 Vizinho')
      on conflict do nothing;
    -- Contatos DIFERENTES de propósito -- ver OUTRO_CONTATO.
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}',       '${ORG}', '${CONTACT}',       '${SESSION}', 'open'),
             ('${OTHERCONVERSATION}', '${ORG}', '${OTHERCONTACT}', '${SESSION}', 'open')
      on conflict do nothing;
    -- CONTROLE DA SEMENTE: sem isto, uma conversa engolida pelo unique parcial
    -- faria o caso da vizinha reprovar por violacao de FK, e quem lesse o
    -- vermelho culparia o gatilho em vez do seed.
    do $chk$ begin
      if (select count(*) from public.conversations where organization_id = '${ORG}') < 2 then
        raise exception 'seed incompleto: as duas conversas precisam existir';
      end if;
    end $chk$;
  `);
});

beforeEach(() => seed());

describe("0293 — the recognition trigger", () => {
  it("POSITIVE CONTROL: the seed is born open on both sides", () => {


    expect(recognized()).toBe(0);
    expect(noticesAbertos()).toBe(1);
  });

  it("taking over the conversation marks the passage and resolves the warning", () => {
    sql(
      `select public.fn_conversation_assign('${ORG}', '${CONVERSATION}', '${OWNER}', 'claim', null, false);`,
    );
    expect(recognized()).toBe(1);
    expect(
      text(`select coalesce(reconhecido_por::text, '<null>')
               from public.passagens_de_atendimento where organization_id = '${ORG}';`),
    ).toBe(OWNER);
    expect(noticesAbertos(), "o aviso ficaria aberto para sempre").toBe(0);
  });

  it("RELEASE (to_user_id null) DOES NOT mark — no one took over", () => {


    sql(
      `select public.fn_conversation_assign('${ORG}', '${CONVERSATION}', '${OWNER}', 'claim', null, false);
       delete from public.passagens_de_atendimento where organization_id = '${ORG}';
       insert into public.passagens_de_atendimento
         (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body)
         values ('${ORG}', '${CONTACT}', '${CONVERSATION}', 'engine', 'pedido_explicito',
                 'requested_human', 'segunda passagem');
       select public.fn_conversation_assign('${ORG}', '${CONVERSATION}', null, 'release', null, false);`,
    );
    expect(recognized()).toBe(0);
  });

  it("the trigger only reaches the conversation from THAT event", () => {
    sql(`
      insert into public.passagens_de_atendimento
        (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body)
        values ('${ORG}', '${OTHERCONTACT}', '${OTHERCONVERSATION}', 'crm', 'sentimento',
                'low_sentiment', 'passagem de outra conversa');
    `);
    sql(
      `select public.fn_conversation_assign('${ORG}', '${CONVERSATION}', '${OWNER}', 'claim', null, false);`,
    );
    expect(
      value(`select count(*) from public.passagens_de_atendimento
               where organization_id = '${ORG}' and conversation_id = '${OTHERCONVERSATION}'
                 and reconhecido_em is null;`),
      "reconheceu a passagem de uma conversa que ninguém assumiu",
    ).toBe(1);
  });

  it("Direct INSERT with incoherent state does not mark anything", () => {
    sql(`
      insert into public.conversation_assignment_events
        (organization_id, conversation_id, from_user_id, to_user_id, changed_by, reason)
        values ('${ORG}', '${CONVERSATION}', null, '${OWNER}', null, 'claim');
    `);
    expect(recognized()).toBe(0);
    expect(noticesAbertos()).toBe(1);
  });

  it("After recognition, the NEXT passage is opened again", () => {


    sql(
      `select public.fn_conversation_assign('${ORG}', '${CONVERSATION}', '${OWNER}', 'claim', null, false);`,
    );
    expect(noticesAbertos()).toBe(0);
    sql(`
      insert into public.passagens_de_atendimento
        (organization_id, contact_id, conversation_id, motor, origem, motivo_codigo, body)
        values ('${ORG}', '${CONTACT}', '${CONVERSATION}', 'engine', 'pedido_explicito',
                'requested_human', 'ele pediu de novo');
      insert into public.agent_inbox_items
        (organization_id, kind, severity, title, body, ref_kind, ref_id, status)
        values ('${ORG}', 'handoff', 'critical', 'assumir a conversa',
                'O cliente pediu para falar com uma pessoa', 'conversation', '${CONVERSATION}', 'open');
    `);
    expect(noticesAbertos(), "o segundo pedido do cliente nasceu invisível").toBe(1);
    expect(
      value(`select count(*) from public.passagens_de_atendimento
               where organization_id = '${ORG}' and reconhecido_em is null;`),
    ).toBe(1);
  });
});

describe("0293 — fn_passagem_returnida", () => {
  it("closes the episode WITHOUT owner: `reconhecido_em` yes, `reconhecido_por` no", () => {
    expect(value(`select public.fn_passagem_devolvida('${ORG}', '${CONVERSATION}');`)).toBe(1);
    expect(
      text(`select coalesce(reconhecido_por::text, '<null>')
               from public.passagens_de_atendimento where organization_id = '${ORG}';`),
      "devolver ao automático não dá dono a ninguém",
    ).toBe("<null>");
    expect(recognized()).toBe(1);
    expect(noticesAbertos()).toBe(0);
  });

  it("is idempotent: the second call closes zero and does not rewrite the stamp", () => {
    sql(`select public.fn_passagem_devolvida('${ORG}', '${CONVERSATION}');`);
    const before = text(
      `select reconhecido_em::text from public.passagens_de_atendimento where organization_id = '${ORG}';`,
    );
    expect(value(`select public.fn_passagem_devolvida('${ORG}', '${CONVERSATION}');`)).toBe(0);
    expect(
      text(
        `select reconhecido_em::text from public.passagens_de_atendimento where organization_id = '${ORG}';`,
      ),
      "o carimbo foi reescrito — a hora do fechamento é um fato, não um relógio",
    ).toBe(before);
  });

  it("does not cross the organization", () => {


    expect(
      value(`select public.fn_passagem_devolvida('00000000-0000-4000-8000-000000000999', '${CONVERSATION}');`),
    ).toBe(0);
    expect(recognized()).toBe(0);
  });

  it("a `viewer` from the organization itself DOES NOT close the passage", () => {
    let error: string | null = null;
    try {
      sql(`set role authenticated;
           select set_config('request.jwt.claims', '{"sub":"${ESPECTADOR}"}', false);
           select public.fn_passagem_devolvida('${ORG}', '${CONVERSATION}');`);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "um viewer fechou a passagem — a guarda de papel não pegou").not.toBeNull();
    expect(error).toContain("caller_not_authorized_for_org");
    expect(recognized(), "a linha foi tocada mesmo com o erro").toBe(0);
  });

  it("NOT executable by `anon` — anonymous key goes to browser", () => {
    let error: string | null = null;
    try {
      sql(`set role anon;
           select public.fn_passagem_devolvida('${ORG}', '${CONVERSATION}');`);
    } catch (err) {
      error = motivoDoErro(err);
    }
    expect(error, "a função está exposta como RPC pela anon key").not.toBeNull();
    expect(error).toContain("permission denied");
  });
});
