import { beforeAll, describe, expect, it } from "vitest";

import { lastLine, sql, writeCountAs } from "./gov-helpers";

const ORG = "40224022-aaaa-4000-8000-000000000001";
const ORG_B = "40224022-bbbb-4000-8000-000000000001";

const ANA = "40224022-1111-4000-8000-000000000001";
const NATALIA = "40224022-1111-4000-8000-000000000002";
const CAIO = "40224022-1111-4000-8000-000000000003";
const BIA = "40224022-1111-4000-8000-000000000004";
const MULT = "40224022-1111-4000-8000-000000000005";
const MANAGER = "40224022-1111-4000-8000-000000000006";
const ADMIN = "40224022-1111-4000-8000-000000000007";
const AGENT_B = "40224022-1112-4000-8000-000000000001";
const MANAGER_B = "40224022-1112-4000-8000-000000000002";

const ATACADO = "40224022-5ec0-4000-8000-000000000001";
const FINANCIAL = "40224022-5ec0-4000-8000-000000000002";
const PURCHASES_B = "40224022-5ec1-4000-8000-000000000001";


const COLLEAGUE = "40224022-c0a0-4000-8000-000000000001";
const QUEUEDOSETOR = "40224022-c0a0-4000-8000-000000000002";
const OTHERSETOR = "40224022-c0a0-4000-8000-000000000003";
const WITHOUTSETOR = "40224022-c0a0-4000-8000-000000000004";
const MY = "40224022-c0a0-4000-8000-000000000005";
const OF_BIA = "40224022-c0a0-4000-8000-000000000006";
const CONVERSATIONORGB = "40224022-c0b0-4000-8000-000000000001";

const ALL_OF_ORG = [COLLEAGUE, QUEUEDOSETOR, OTHERSETOR, WITHOUTSETOR, MY, OF_BIA];


function visible(user: string, organization: string = ORG): string[] {
  const output = sql(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
    select coalesce(string_agg(id::text, ',' order by id), 'vazio')
      from public.conversations
     where organization_id = '${organization}';
  `);
  const row = lastLine(output);
  return row === "vazio" ? [] : row.split(",");
}


function openById(user: string, conversation: string): number {
  return Number(
    lastLine(
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
        select count(*) from public.conversations where id = '${conversation}';
      `),
    ),
  );
}

function count(user: string, where: string, table = "public.conversations"): number {
  return Number(
    lastLine(
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
        select count(*) from ${table} where ${where};
      `),
    ),
  );
}


function sectorsOfScope(user: string): number {
  return Number(
    lastLine(
      sql(`
        set role authenticated;
        select set_config('request.jwt.claims', '{"sub":"${user}"}', false);
        select count(*) from public.fn_conversation_sector_scope();
      `),
    ),
  );
}

beforeAll(() => {
  sql(`
    insert into auth.users (id, email) values
      ('${ANA}',      'ana@4022.test'),
      ('${NATALIA}',  'natalia@4022.test'),
      ('${CAIO}',     'caio@4022.test'),
      ('${BIA}',      'bia@4022.test'),
      ('${MULT}',     'mult@4022.test'),
      ('${MANAGER}',  'gerente@4022.test'),
      ('${ADMIN}',    'admin@4022.test'),
      ('${AGENT_B}', 'agente-b@4022.test'),
      ('${MANAGER_B}','gerente-b@4022.test')
    on conflict (id) do nothing;

    insert into public.organizations (id, slug, legal_name, display_name, settings) values
      ('${ORG}', 'setor-a-4022', 'Setor A', 'Setor A', '{"visibility_mode":"own_and_sector"}'::jsonb),
      ('${ORG_B}', 'setor-b-4022', 'Setor B', 'Setor B', '{"visibility_mode":"own_and_sector"}'::jsonb)
    on conflict (id) do nothing;

    insert into public.user_organizations (user_id, organization_id, role, accepted_at) values
      ('${ANA}',      '${ORG}', 'agent',   now()),
      ('${NATALIA}',  '${ORG}', 'agent',   now()),
      ('${CAIO}',     '${ORG}', 'agent',   now()),
      ('${BIA}',      '${ORG}', 'agent',   now()),
      ('${MULT}',     '${ORG}', 'agent',   now()),
      ('${MANAGER}',  '${ORG}', 'manager', now()),
      ('${ADMIN}',    '${ORG}', 'admin',   now()),
      ('${AGENT_B}', '${ORG_B}', 'agent',   now()),
      ('${MANAGER_B}','${ORG_B}', 'manager', now())
    on conflict do nothing;

    do $canal$ begin
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('40224022-c2a0-4000-8000-000000000001', '${ORG}', 'setor-a-4022', '\\x00'::bytea);
      insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
        values ('40224022-c2b0-4000-8000-000000000001', '${ORG_B}', 'setor-b-4022', '\\x00'::bytea);
    exception when unique_violation then null; end $canal$;

    insert into public.contacts (id, organization_id, display_name) values
      ('40224022-c001-4000-8000-000000000001', '${ORG}', 'Contato do colega'),
      ('40224022-c001-4000-8000-000000000002', '${ORG}', 'Contato da fila do setor'),
      ('40224022-c001-4000-8000-000000000003', '${ORG}', 'Contato de outro setor'),
      ('40224022-c001-4000-8000-000000000004', '${ORG}', 'Contato sem setor'),
      ('40224022-c001-4000-8000-000000000005', '${ORG}', 'Contato meu'),
      ('40224022-c001-4000-8000-000000000006', '${ORG}', 'Contato da Bia'),
      ('40224022-c001-4000-8000-000000000011', '${ORG_B}', 'Contato da outra organizacao')
    on conflict (id) do nothing;

    insert into public.attendant_sectors (id, organization_id, name) values
      ('${ATACADO}',    '${ORG}', 'Atacado'),
      ('${FINANCIAL}', '${ORG}', 'Financeiro'),
      ('${PURCHASES_B}',  '${ORG_B}', 'Compras')
    on conflict (id) do nothing;

    insert into public.attendant_sector_members (organization_id, user_id, sector_id) values
      ('${ORG}', '${ANA}',     '${ATACADO}'),
      ('${ORG}', '${NATALIA}', '${ATACADO}'),
      ('${ORG}', '${CAIO}',    '${FINANCIAL}'),
      ('${ORG}', '${MULT}',    '${ATACADO}'),
      ('${ORG}', '${MULT}',    '${FINANCIAL}'),
      ('${ORG_B}', '${AGENT_B}','${PURCHASES_B}')
    on conflict do nothing;

    insert into public.conversations
      (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, sector_id)
    values
      ('${COLLEAGUE}',        '${ORG}', '40224022-c001-4000-8000-000000000001', '40224022-c2a0-4000-8000-000000000001', 'claimed', '${NATALIA}', now(), '${ATACADO}'),
      ('${QUEUEDOSETOR}', '${ORG}', '40224022-c001-4000-8000-000000000002', '40224022-c2a0-4000-8000-000000000001', 'open',    null,         null,  '${ATACADO}'),
      ('${OTHERSETOR}',   '${ORG}', '40224022-c001-4000-8000-000000000003', '40224022-c2a0-4000-8000-000000000001', 'claimed', '${CAIO}',    now(), '${FINANCIAL}'),
      ('${WITHOUTSETOR}',     '${ORG}', '40224022-c001-4000-8000-000000000004', '40224022-c2a0-4000-8000-000000000001', 'open',    null,         null,  null),
      ('${MY}',         '${ORG}', '40224022-c001-4000-8000-000000000005', '40224022-c2a0-4000-8000-000000000001', 'claimed', '${ANA}',     now(), '${ATACADO}'),
      ('${OF_BIA}',        '${ORG}', '40224022-c001-4000-8000-000000000006', '40224022-c2a0-4000-8000-000000000001', 'claimed', '${BIA}',     now(), '${ATACADO}'),
      ('${CONVERSATIONORGB}', '${ORG_B}', '40224022-c001-4000-8000-000000000011', '40224022-c2b0-4000-8000-000000000001', 'claimed', '${AGENT_B}', now(), '${PURCHASES_B}')
    on conflict (id) do nothing;

    insert into public.messages
      (id, organization_id, conversation_id, channel_session_id, contact_id, type, direction, body, status)
    values
      ('40224022-3e50-4000-8000-000000000001', '${ORG}', '${COLLEAGUE}',
       '40224022-c2a0-4000-8000-000000000001', '40224022-c001-4000-8000-000000000001',
       'text', 'inbound', 'mensagem que a colega recebeu', 'delivered')
    on conflict (id) do nothing;

    insert into public.conversation_notes
      (id, organization_id, conversation_id, created_by_user_id, body)
    values
      ('40224022-9e70-4000-8000-000000000001', '${ORG}', '${COLLEAGUE}', '${NATALIA}',
       'nota interna da colega')
    on conflict (id) do nothing;
  `);
});

describe("#4022 — the attendant sees conversations in their own department", () => {
  it("the attendant sees those in the sector, including the one with a colleague", () => {
    expect(visible(ANA).sort()).toEqual([COLLEAGUE, QUEUEDOSETOR, MY, OF_BIA].sort());
  });

  it("(a) the conversation from ANOTHER sector remains invisible", () => {
    expect(visible(ANA)).not.toContain(OTHERSETOR);


    expect(visible(CAIO)).toEqual([OTHERSETOR]);
  });

  it("(b) member WITHOUT a sector only sees conversations that are his", () => {
    expect(visible(BIA)).toEqual([OF_BIA]);
    expect(sectorsOfScope(BIA)).toBe(0);
  });

  it("(c) member with TWO sectors sees both", () => {
    expect(visible(MULT).sort()).toEqual(
      [COLLEAGUE, QUEUEDOSETOR, MY, OF_BIA, OTHERSETOR].sort(),
    );
    expect(sectorsOfScope(MULT)).toBe(2);
  });

  it("(d) manager and administrator see everything — except the other organization", () => {
    expect(visible(MANAGER).sort()).toEqual([...ALL_OF_ORG].sort());
    expect(visible(ADMIN).sort()).toEqual([...ALL_OF_ORG].sort());

    expect(sectorsOfScope(MANAGER)).toBe(0);
    expect(sectorsOfScope(ADMIN)).toBe(0);
  });

  it("(e) another organization remains isolated, in both directions", () => {
    expect(visible(AGENT_B, ORG_B)).toEqual([CONVERSATIONORGB]);
    expect(visible(MANAGER_B, ORG)).toEqual([]);
    expect(visible(MANAGER, ORG_B)).toEqual([]);

    expect(openById(ANA, CONVERSATIONORGB)).toBe(0);
  });

  it("(f) opening by ID respects the same rule", () => {


    expect(openById(ANA, COLLEAGUE)).toBe(1);
    expect(openById(ANA, QUEUEDOSETOR)).toBe(1);
    expect(openById(ANA, OTHERSETOR)).toBe(0);
    expect(openById(ANA, WITHOUTSETOR)).toBe(0);
    expect(openById(MANAGER, OTHERSETOR)).toBe(1);
  });

  it("(g) queue counters do not leak other people's sector", () => {


    expect(count(ANA, "assigned_to_user_id is null")).toBe(1);
    expect(count(CAIO, "assigned_to_user_id is null")).toBe(0);
    expect(count(BIA, "assigned_to_user_id is null")).toBe(0);
    expect(count(MANAGER, "assigned_to_user_id is null")).toBe(2);

    expect(count(ANA, "true")).toBe(4);
    expect(count(MANAGER, "true")).toBe(6);
  });

  it("colleague's conversation messages are readable; the INTERNAL NOTE does not", () => {


    expect(count(ANA, `conversation_id = '${COLLEAGUE}'`, "public.messages")).toBe(1);
    expect(count(ANA, `conversation_id = '${COLLEAGUE}'`, "public.conversation_notes")).toBe(0);
    expect(count(NATALIA, `conversation_id = '${COLLEAGUE}'`, "public.conversation_notes")).toBe(1);
  });

  it("the colleague's conversation is READ ONLY for those who are not responsible", () => {


    expect(
      writeCountAs(ANA, `update public.conversations set unread_count_for_assignee = 3 where id = '${COLLEAGUE}'`),
    ).toBe(0);
    expect(
      writeCountAs(NATALIA, `update public.conversations set unread_count_for_assignee = 3 where id = '${COLLEAGUE}'`),
    ).toBe(1);
    expect(
      writeCountAs(MANAGER, `update public.conversations set unread_count_for_assignee = 3 where id = '${COLLEAGUE}'`),
    ).toBe(1);
  });

  it("industry scope resolves once per query, not per row", () => {
    const output = sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${ANA}"}', false);
      explain (analyze, format json, costs off) select count(*) from public.conversations;
    `);
    const plan = JSON.stringify(JSON.parse(output.slice(output.indexOf("["))));


    expect(plan).not.toContain("fn_can_view_conversation");

    expect(plan).toContain("fn_conversation_sector_scope");

    const root = JSON.parse(output.slice(output.indexOf("["))) as Array<
      Record<string, unknown>
    >;
    const scopes: Array<Record<string, unknown>> = [];
    const empilhar = (inValue: Record<string, unknown> | undefined) => {
      if (!inValue) return;
      if (inValue["Function Name"] === "fn_conversation_sector_scope") scopes.push(inValue);
      for (const child of (inValue["Plans"] as Array<Record<string, unknown>> | undefined) ?? []) {
        empilhar(child);
      }
    };
    empilhar((root[0]?.["Plan"] ?? root[0]) as Record<string, unknown>);
    expect(scopes.length).toBeGreaterThan(0);
    for (const inValue of scopes) expect(inValue["Actual Loops"]).toBe(1);
  });

  it("new mode doesn't enlarge anything outside of own_and_sector (negative control)", () => {
    expect(sectorsOfScope(ANA)).toBe(1);
    sql(`
      update public.organizations
         set settings = jsonb_set(settings, '{visibility_mode}', '"lixo"'::jsonb)
       where id = '${ORG}';
    `);
    try {
      expect(visible(ANA)).toEqual([MY]);
      expect(sectorsOfScope(ANA)).toBe(0);
    } finally {
      sql(`
        update public.organizations
           set settings = jsonb_set(settings, '{visibility_mode}', '"own_and_sector"'::jsonb)
         where id = '${ORG}';
      `);
    }
  });
});

describe("#4022 — industry scope edges", () => {
  const PERSONAL = "40224022-c0a0-4000-8000-0000000000f1";
  const REPEALED = "40224022-1111-4000-8000-0000000000f2";
  beforeAll(() => {
    sql(`
      insert into public.contacts (id, organization_id, display_name, is_personal) values
        ('40224022-c001-4000-8000-0000000000f1', '${ORG}', 'Contato pessoal da colega', true)
      on conflict (id) do nothing;
      insert into public.conversations
        (id, organization_id, contact_id, channel_session_id, status, assigned_to_user_id, assigned_at, sector_id)
      values ('${PERSONAL}', '${ORG}', '40224022-c001-4000-8000-0000000000f1',
              '40224022-c2a0-4000-8000-000000000001', 'claimed', '${NATALIA}', now(), '${ATACADO}')
      on conflict (id) do nothing;
      insert into auth.users (id, email) values ('${REPEALED}', 'revogado@4022.test') on conflict (id) do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at, revoked_at)
        values ('${REPEALED}', '${ORG}', 'agent', now(), now()) on conflict do nothing;
      insert into public.attendant_sector_members (organization_id, user_id, sector_id)
        values ('${ORG}', '${REPEALED}', '${ATACADO}') on conflict do nothing;
    `);
  });
  it("PERSONAL contact conversation with industry colleague remains out of reach", () => {
    expect(openById(ANA, PERSONAL)).toBe(0);
  });
  it("control: in standard mode the same conversation is also not reachable", () => {
    sql(`update public.organizations set settings = jsonb_set(settings, '{visibility_mode}', '"own_and_unassigned"'::jsonb) where id = '${ORG}';`);
    try { expect(openById(ANA, PERSONAL)).toBe(0); }
    finally { sql(`update public.organizations set settings = jsonb_set(settings, '{visibility_mode}', '"own_and_sector"'::jsonb) where id = '${ORG}';`); }
  });
  it("REVOKED member with sector link sees nothing", () => {
    expect(visible(REPEALED)).toEqual([]);
    expect(sectorsOfScope(REPEALED)).toBe(0);
  });
});
