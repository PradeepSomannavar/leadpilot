import { beforeAll, describe, expect, it } from "vitest";

import { motivoDoErro, sql } from "./psql-transporte";


const ORG = "02920000-0000-4000-8000-000000000001";
const ORG_B = "02920000-0000-4000-8000-000000000002";
const ADMIN = "02920000-1111-4000-8000-000000000001";
const MANAGER = "02920000-1111-4000-8000-000000000002";
const ATTENDANT = "02920000-1111-4000-8000-000000000003";
const READER = "02920000-1111-4000-8000-000000000004";
const ADMIN_B = "02920000-1111-4000-8000-000000000005";
const SESSIONA = "02920000-2222-4000-8000-000000000001";
const SESSIONB = "02920000-2222-4000-8000-000000000002";

const SESSIONDESCARTAVEL = "02920000-2222-4000-8000-000000000003";
const CONTACT = "02920000-3333-4000-8000-000000000001";
const CONVERSATION = "02920000-4444-4000-8000-000000000001";
const CASE = "02920000-5555-4000-8000-000000000001";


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

function value(query: string): string {
  return (sql(query).trim().split("\n").at(-1) ?? "").trim();
}

function boolean(query: string): boolean {
  const raw = value(query);
  if (raw === "t" || raw === "true") return true;
  if (raw === "f" || raw === "false") return false;
  throw new Error(`INSTRUMENTO: o psql não devolveu um booleano: ${JSON.stringify(raw)}`);
}

const CONFIGS_VISIBLE = "select count(*) from public.config_aviso_de_caso";
const DELIVERIES_VISIBLE = "select count(*) from public.entregas_de_aviso_de_caso";

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ADMIN}',     'aviso-0292-admin-a@invariant.test'),
      ('${MANAGER}',    'aviso-0292-gestor-a@invariant.test'),
      ('${ATTENDANT}', 'aviso-0292-agent-a@invariant.test'),
      ('${READER}',    'aviso-0292-viewer-a@invariant.test'),
      ('${ADMIN_B}',     'aviso-0292-admin-b@invariant.test')
      on conflict do nothing;

    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG}', 'aviso-0292-a', 'Aviso 0292 A', 'Aviso 0292 A'),
      ('${ORG_B}', 'aviso-0292-b', 'Aviso 0292 B', 'Aviso 0292 B')
      on conflict do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ADMIN}',     '${ORG}', 'admin',   now()),
      ('${MANAGER}',    '${ORG}', 'manager', now()),
      ('${ATTENDANT}', '${ORG}', 'agent',   now()),
      ('${READER}',    '${ORG}', 'viewer',  now()),
      ('${ADMIN_B}',     '${ORG_B}', 'admin',   now())
      on conflict do nothing;

    -- DO + exception (não ON CONFLICT): channel_sessions tem unique DEFERRABLE
    -- (phone_per_org), que ON CONFLICT sem arbiter rejeita.
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONA}', '${ORG}', 'aviso-0292-a', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;
    do $seed$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('${SESSIONB}', '${ORG_B}', 'aviso-0292-b', '\\x00'::bytea);
    exception when unique_violation then null; end $seed$;

    insert into public.contacts (id, organization_id, display_name)
      values ('${CONTACT}', '${ORG}', 'Aviso 0292 Contato') on conflict do nothing;
    insert into public.conversations (id, organization_id, contact_id, channel_session_id, status)
      values ('${CONVERSATION}', '${ORG}', '${CONTACT}', '${SESSIONA}', 'open')
      on conflict do nothing;
    insert into public.agent_cases (id, organization_id, conversation_id, status, source, title, summary, blocker)
      values ('${CASE}', '${ORG}', '${CONVERSATION}', 'awaiting_human', 'agent', 'Aviso 0292 Caso', 'resumo do caso', 'o que travou')
      on conflict do nothing;

    -- Uma linha de configuração e uma de entrega em CADA organização: sem a do
    -- vizinho, "o vizinho lê zero" seria satisfeito por tabela vazia.
    insert into public.config_aviso_de_caso
        (organization_id, channel_session_id, telefone_destino, ligado)
      values ('${ORG}', '${SESSIONA}', '+5531998966398', true)
      on conflict (organization_id) do update
        set channel_session_id = excluded.channel_session_id, ligado = excluded.ligado;
    insert into public.config_aviso_de_caso
        (organization_id, channel_session_id, telefone_destino, ligado)
      values ('${ORG_B}', '${SESSIONB}', '+5511988887777', true)
      on conflict (organization_id) do update
        set channel_session_id = excluded.channel_session_id, ligado = excluded.ligado;

    insert into public.entregas_de_aviso_de_caso
        (organization_id, case_id, destino, channel_session_id, status)
      values ('${ORG}', '${CASE}', '+5531998966398', '${SESSIONA}', 'enviado')
      on conflict do nothing;
  `);
});

describe("0292 — the warning configuration is read by the administrator", () => {
  it("POSITIVE CONTROL: the organization admin reads the configuration itself", () => {


    expect(accountMember(ADMIN, CONFIGS_VISIBLE)).toBe(1);
  });

  it("NEIGHBOR admin does not read A's configuration", () => {


    expect(accountMember(ADMIN_B, CONFIGS_VISIBLE)).toBe(1);
    expect(
      accountMember(
        ADMIN_B,
        `${CONFIGS_VISIBLE} where organization_id = '${ORG}'`,
      ),
      "o admin do vizinho leu o número de aviso de outra empresa",
    ).toBe(0);
  });

  it("`agent` and `viewer` from the SAME organization do not read the configuration", () => {


    expect(accountMember(ATTENDANT, CONFIGS_VISIBLE)).toBe(0);
    expect(accountMember(READER, CONFIGS_VISIBLE)).toBe(0);
  });
});

describe("0292 — the delivery history is read by the operator", () => {
  it("POSITIVE CONTROL: the manager reads the history of the organization itself", () => {
    expect(accountMember(MANAGER, DELIVERIES_VISIBLE)).toBe(1);
  });

  it("`viewer` does not read history; neither does the neighbor", () => {
    expect(accountMember(READER, DELIVERIES_VISIBLE)).toBe(0);
    expect(accountMember(ADMIN_B, DELIVERIES_VISIBLE)).toBe(0);
  });
});

describe("0292 — `authenticated` does not write to either", () => {
  const writes: Array<[string, string]> = [
    [
      "insert na configuração",
      `insert into public.config_aviso_de_caso (organization_id, telefone_destino) values ('${ORG}', '+5531900000000')`,
    ],
    [
      "update na configuração",
      `update public.config_aviso_de_caso set telefone_destino = '+5531900000000' where organization_id = '${ORG}'`,
    ],
    [
      "delete na configuração",
      `delete from public.config_aviso_de_caso where organization_id = '${ORG}'`,
    ],
    [
      "insert na entrega",
      `insert into public.entregas_de_aviso_de_caso (organization_id, case_id, destino) values ('${ORG}', '${CASE}', '+5531900000000')`,
    ],
    [
      "update na entrega",
      `update public.entregas_de_aviso_de_caso set status = 'enviado' where organization_id = '${ORG}'`,
    ],
    [
      "delete na entrega",
      `delete from public.entregas_de_aviso_de_caso where organization_id = '${ORG}'`,
    ],
  ];

  for (const [name, command] of writes) {
    it(`${name} is refused even for admin`, () => {


      let error = "";
      try {
        sql(`${member(ADMIN)}\n${command};`);
      } catch (e) {
        error = motivoDoErro(e);
      }
      expect(error, `${name} passou — a tabela ganhou uma porta de escrita`).not.toBe("");
      expect(error).toMatch(/permission denied|row-level security|violates/i);
    });
  }
});

describe("0292 — fn_definir_aviso_de_caso is the only port, and it checks the role", () => {
  it("`agent` is refused with 42501", () => {
    let error = "";
    try {
      sql(
        `${member(ATTENDANT)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531977776666', null, true, false);`,
      );
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toMatch(/aviso_de_caso_forbidden|permission denied/i);
  });

  it("`viewer` is refused", () => {
    let error = "";
    try {
      sql(
        `${member(READER)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531977776666', null, true, false);`,
      );
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toMatch(/aviso_de_caso_forbidden|permission denied/i);
  });

  it("POSITIVE CONTROL: organization admin is accepted", () => {


    const output = sql(
      `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531977776666', 'Plantão', true, false);`,
    );
    expect(output).toContain("trocou_numero");
  });

  it("admin from ANOTHER organization is declined", () => {
    let error = "";
    try {
      sql(
        `${member(ADMIN_B)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531977775555', null, true, false);`,
      );
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toMatch(/aviso_de_caso_forbidden/i);
  });

  it("NEIGHBOR's channel is rejected — the simple FK alone would let it through", () => {
    let error = "";
    try {
      sql(
        `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONB}', '+5531977774444', null, true, false);`,
      );
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toMatch(/aviso_de_caso_canal_invalido/i);
  });

  it("OWN organization's number is refused — it's the robot-to-robot bond", () => {
    sql(`update public.channel_sessions set phone_number = '+5531955554444' where id = '${SESSIONA}';`);
    let error = "";
    try {
      sql(
        `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531955554444', null, true, false);`,
      );
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toMatch(/aviso_de_caso_numero_da_propria_org/i);
    sql(`update public.channel_sessions set phone_number = null where id = '${SESSIONA}';`);
  });

  it("ARCHIVED connection does not count — her number becomes a valid destination again", () => {
    sql(`update public.channel_sessions set phone_number = '+5531966665555' where id = '${SESSIONA}';`);
    let active = "";
    try {
      sql(
        `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', null, '+5531966665555', null, true, false);`,
      );
    } catch (e) {
      active = motivoDoErro(e);
    }
    expect(active, "a conexão ATIVA deixou de bloquear — o laço voltou a ser possível").toMatch(
      /aviso_de_caso_numero_da_propria_org/i,
    );

    sql(`update public.channel_sessions set archived_at = now() where id = '${SESSIONA}';`);
    const archived = sql(
      `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', null, '+5531966665555', null, true, false);`,
    );
    expect(
      archived,
      "a conexão arquivada continuou contando como número da própria organização",
    ).toContain("trocou_numero");

    sql(
      `update public.channel_sessions set archived_at = null, phone_number = null where id = '${SESSIONA}';`,
    );
  });

  it("number that IS ALREADY A CUSTOMER requires confirmation — and passes with it", () => {
    sql(`update public.contacts set phone_number = '+5531944443333' where id = '${CONTACT}';`);
    let error = "";
    try {
      sql(
        `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531944443333', null, true, false);`,
      );
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error).toMatch(/aviso_de_caso_numero_de_cliente/i);

    const withConfirmation = sql(
      `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531944443333', null, true, true);`,
    );
    expect(withConfirmation).toContain("trocou_numero");
    sql(`update public.contacts set phone_number = null where id = '${CONTACT}';`);
  });

  it("both spellings of the ninth digit are the SAME person for customer verification", () => {


    sql(`update public.contacts set phone_number = '+553193333222' where id = '${CONTACT}';`);
    let error = "";
    try {
      sql(
        `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', '${SESSIONA}', '+5531993333222', null, true, false);`,
      );
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(
      error,
      "a checagem comparou a string crua — o contato com a outra grafia do nono dígito passou batido",
    ).toMatch(/aviso_de_caso_numero_de_cliente/i);
    sql(`update public.contacts set phone_number = null where id = '${CONTACT}';`);
  });

  it("the team person's WhatsApp cannot also be a connected number (#3803)", () => {
    sql(`update public.channel_sessions set phone_number = '+553188887777' where id = '${SESSIONA}';`);
    const whatsappOfAdmin = () =>
      sql(
        `select coalesce(whatsapp_e164, 'nulo') from public.user_organizations where organization_id = '${ORG}' and user_id = '${ADMIN}';`,
      ).trim();
    const define = (whatsapp: string) =>
      sql(
        `${member(ADMIN)}\nselect public.fn_definir_aviso_de_caso('${ORG}', null, '+5531977772222', null, true, false, false, 'responsavel', '[{"user_id":"${ADMIN}","whatsapp":"${whatsapp}"}]'::jsonb);`,
      );

    for (const grafia of ["+553188887777", "+5531988887777"]) {
      let error = "";
      try {
        define(grafia);
      } catch (e) {
        error = motivoDoErro(e);
      }
      expect(error, `o número conectado ${grafia} foi aceito como WhatsApp da pessoa`).toMatch(
        /aviso_de_caso_numero_da_propria_org/i,
      );
      expect(whatsappOfAdmin(), "a recusa deixou o número gravado").not.toContain("88887777");
    }



    expect(define("+5531911112222")).toContain("trocou_numero");
    expect(whatsappOfAdmin()).toContain("+5531911112222");

    sql(
      `update public.channel_sessions set phone_number = null where id = '${SESSIONA}';
       update public.user_organizations set whatsapp_e164 = null where organization_id = '${ORG}' and user_id = '${ADMIN}';`,
    );
  });

  it("anon does not have EXECUTE in the function", () => {
    expect(
      boolean(
        `select has_function_privilege('anon', 'public.fn_definir_aviso_de_caso(uuid,uuid,text,text,boolean,boolean,boolean,text,jsonb,uuid)', 'EXECUTE')::text`,
      ),
      "a função nasceu exposta à anon key, que vai para o browser",
    ).toBe(false);
  });
});

describe("0292 — B4: deleting the pointed connection CANNOT fail", () => {
  it("the DELETE of the connection passes, and the configuration is turned off by itself", () => {
    sql(`
      do $seed$ begin
        insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
          values ('${SESSIONDESCARTAVEL}', '${ORG}', 'aviso-0292-descartavel', '\\x00'::bytea);
      exception when unique_violation then null; end $seed$;
      update public.config_aviso_de_caso
         set channel_session_id = '${SESSIONDESCARTAVEL}', ligado = true
       where organization_id = '${ORG}';
    `);
    expect(
      boolean(`select ligado::text from public.config_aviso_de_caso where organization_id = '${ORG}'`),
      "a semente não ficou ligada — o caso mediria o estado errado",
    ).toBe(true);

    let error = "";
    try {
      sql(`delete from public.channel_sessions where id = '${SESSIONDESCARTAVEL}';`);
    } catch (e) {
      error = motivoDoErro(e);
    }
    expect(error, "apagar a conexão falhou por causa da configuração de aviso").toBe("");

    expect(
      boolean(`select channel_session_id is null from public.config_aviso_de_caso where organization_id = '${ORG}'`),
    ).toBe(true);
    expect(
      boolean(`select ligado::text from public.config_aviso_de_caso where organization_id = '${ORG}'`),
      "o aviso ficou LIGADO sem canal — uma configuração que a tela mostra ativa e que nunca dispara",
    ).toBe(false);
  });
});

describe("0292 — both server roles are not reachable by the log-in", () => {
  for (const signature of [
    "public.fn_registrar_jid_do_aviso(uuid,text)",
    "public.fn_contar_mensagem_ignorada(uuid)",
    "public.fn_expurgar_avisos_de_caso_vencidos(int,int)",
  ]) {
    it(`${signature} is closed to anon and authenticated`, () => {
      expect(boolean(`select has_function_privilege('anon', '${signature}', 'EXECUTE')::text`)).toBe(
        false,
      );
      expect(
        boolean(`select has_function_privilege('authenticated', '${signature}', 'EXECUTE')::text`),
      ).toBe(false);
    });
  }
});
