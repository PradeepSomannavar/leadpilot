import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  GOV_AGENT_A,
  GOV_AGENT_B,
  GOV_CONV_AGENT_B,
  GOV_MANAGER,
  GOV_ORG,
  GOV_VIEWER,
  countAs,
  lastLine,
  seedGov,
  sql,
} from "./gov-helpers";

const EV_NOTE = "e0e0e0e0-0685-4000-8000-000000000011";
const EVMESSAGE = "e0e0e0e0-0685-4000-8000-000000000012";
const EV_JOB = "e0e0e0e0-0685-4000-8000-000000000013";
const EVMESSAGEIDWITHOUTFORMA = "e0e0e0e0-0685-4000-8000-000000000014";
const EVCONVERSATION = "e0e0e0e0-0685-4000-8000-000000000015";

const EV_NOTE_ONLY_ENTITY = "e0e0e0e0-0685-4000-8000-000000000019";

const EVUUIDWITHOUTCONVERSATION = "e0e0e0e0-0685-4000-8000-000000000031";
const EVREFWITHOUTCONVERSATION = "e0e0e0e0-0685-4000-8000-000000000032";
const UUIDWITHOUTCONVERSATION = "e0e0e0e0-0685-4000-8000-0000000000aa";

const ADMIN_PLATFORM = "e0e0e0e0-0685-4000-8000-0000000000fd";

const EV_MALFORMADOS = [
  "e0e0e0e0-0685-4000-8000-000000000016",
  "e0e0e0e0-0685-4000-8000-000000000017",
  "e0e0e0e0-0685-4000-8000-000000000018",
];


const EVCONVERSATIONWITHOUTENTIDADE = "e0e0e0e0-0685-4000-8000-000000000021";
const EVNOTAWITHOUTENTIDADE = "e0e0e0e0-0685-4000-8000-000000000022";

const AVISODACONVERSATION = "e0e0e0e0-0685-4000-8000-000000000023";
const AVISODECONTACT = "e0e0e0e0-0685-4000-8000-000000000024";
const countNotice = (notice: string) =>
  `select count(*) from public.event_log where event_type = 'central.aviso_criado' and entity_id = '${notice}';`;

const count = (id: string) => `select count(*) from public.event_log where id = '${id}';`;
const mode = (m: string) =>
  sql(`update public.organizations set settings = jsonb_set(coalesce(settings,'{}'), '{visibility_mode}', '"${m}"') where id = '${GOV_ORG}';`);

beforeAll(() => {
  seedGov();
  sql(`
    insert into public.event_log (id, organization_id, event_type, entity_kind, entity_id, payload, status) values
      ('${EV_NOTE}',     '${GOV_ORG}', 'user.mentioned', 'conversation_note', '${GOV_CONV_AGENT_B}',
        jsonb_build_object('conversation_id', '${GOV_CONV_AGENT_B}', 'body_preview', 'nota interna'), 'done'),
      ('${EVMESSAGE}', '${GOV_ORG}', 'message.sent', 'message', gen_random_uuid(),
        jsonb_build_object('conversation_id', '${GOV_CONV_AGENT_B}'), 'done'),
      ('${EVCONVERSATIONWITHOUTENTIDADE}', '${GOV_ORG}', 'conversation.claimed', 'conversation', null,
        jsonb_build_object('conversation_id', '${GOV_CONV_AGENT_B}'), 'done'),
      ('${EVNOTAWITHOUTENTIDADE}', '${GOV_ORG}', 'user.mentioned', 'conversation_note', null,
        jsonb_build_object('conversation_id', '${GOV_CONV_AGENT_B}'), 'done'),
      ('${EV_JOB}',      '${GOV_ORG}', 'conversation.autonomous_turn_revoked', 'job', gen_random_uuid(),
        jsonb_build_object('conversation_id', '${GOV_CONV_AGENT_B}'), 'done'),
      ('${EVMESSAGEIDWITHOUTFORMA}', '${GOV_ORG}', 'message.sent', 'message', gen_random_uuid(),
        jsonb_build_object('conversation_id', '5511999999999@c.us'), 'done'),
      ('${EVCONVERSATION}', '${GOV_ORG}', 'conversation.claimed', 'conversation', '${GOV_CONV_AGENT_B}', '{}'::jsonb, 'done'),
      ('${EV_NOTE_ONLY_ENTITY}', '${GOV_ORG}', 'user.mentioned', 'conversation_note', '${GOV_CONV_AGENT_B}',
        jsonb_build_object('body_preview', 'nota interna'), 'done'),
      ('${EVUUIDWITHOUTCONVERSATION}', '${GOV_ORG}', 'message.sent', 'message', gen_random_uuid(),
        jsonb_build_object('conversation_id', '${UUIDWITHOUTCONVERSATION}'), 'done'),
      ('${EVREFWITHOUTCONVERSATION}', '${GOV_ORG}', 'central.aviso_criado', 'agent_inbox_item', gen_random_uuid(),
        jsonb_build_object('ref_kind', 'conversation', 'ref_id', '${UUIDWITHOUTCONVERSATION}'), 'done'),
      ('${EV_MALFORMADOS[0]}', '${GOV_ORG}', 'message.sent', 'message', gen_random_uuid(), '{"conversation_id":"x"}'::jsonb, 'done'),
      ('${EV_MALFORMADOS[1]}', '${GOV_ORG}', 'message.sent', 'message', gen_random_uuid(), '{"conversation_id":""}'::jsonb, 'done'),
      ('${EV_MALFORMADOS[2]}', '${GOV_ORG}', 'message.sent', 'message', gen_random_uuid(), '{"conversation_id":12345}'::jsonb, 'done')
      on conflict (id) do nothing;
    insert into public.agent_inbox_items (id, organization_id, kind, ref_kind, ref_id, title) values
      ('${AVISODACONVERSATION}', '${GOV_ORG}', 'other', 'conversation', '${GOV_CONV_AGENT_B}', 'aviso da conversa'),
      ('${AVISODECONTACT}',  '${GOV_ORG}', 'other', 'contact',      gen_random_uuid(),     'aviso de contato')
      on conflict (id) do nothing;
  `);
});

beforeEach(() => {
  mode("own");
  sql(`update public.conversations set assigned_to_user_id = '${GOV_AGENT_B}', assignee_kind = 'user', status = 'claimed'
        where id = '${GOV_CONV_AGENT_B}';`);
});

describe("0685 — events linked to a conversation follow its visibility", () => {
  it.each([EV_NOTE, EV_NOTE_ONLY_ENTITY, EVMESSAGE, EV_JOB])("the owner reads (positive control) and the colleague in own mode does not (%s)", (ev) => {
    expect(countAs(GOV_AGENT_B, count(ev))).toBe(1);
    expect(countAs(GOV_AGENT_A, count(ev))).toBe(0);
  });

  it("all mode: the colleague reads again", () => {
    mode("all");
    expect(countAs(GOV_AGENT_A, count(EV_NOTE))).toBe(1);
    expect(countAs(GOV_AGENT_A, count(EVMESSAGE))).toBe(1);
  });

  it("conversation_id without form of uuid does not restrict anything", () => {
    expect(countAs(GOV_AGENT_A, count(EVMESSAGEIDWITHOUTFORMA))).toBe(1);
  });

  it.each([EVUUIDWITHOUTCONVERSATION, EVREFWITHOUTCONVERSATION])(
    "uuid that does not point to the organization's conversation is hidden from the attendant, and management reads (%s)",
    (ev) => {
      expect(countAs(GOV_AGENT_A, count(ev))).toBe(0);
      expect(countAs(GOV_AGENT_B, count(ev))).toBe(0);
      expect(countAs(GOV_MANAGER, count(ev))).toBe(1);
    },
  );

  it("platform administrator outside the organization reads the events linked to the conversation", () => {
    sql(`insert into auth.users (id, email) values ('${ADMIN_PLATFORM}', 'plataforma-0685@invariant.test') on conflict do nothing;
         insert into public.platform_admins (user_id, granted_by, scope, mfa_required, reason)
           values ('${ADMIN_PLATFORM}', '${ADMIN_PLATFORM}', 'full', false, 'invariante 0685') on conflict (user_id) do nothing;`);
    for (const ev of [EV_NOTE, EVMESSAGE, EVUUIDWITHOUTCONVERSATION]) expect(countAs(ADMIN_PLATFORM, count(ev))).toBe(1);
  });

  it("management reads the events linked to any attendant's conversation", () => {
    for (const ev of [EV_NOTE, EV_NOTE_ONLY_ENTITY, EVMESSAGE, EV_JOB]) expect(countAs(GOV_MANAGER, count(ev))).toBe(1);
  });

  it("Malformed conversation_id does not drop reading and follows organization membership", () => {
    const ids = EV_MALFORMADOS.map((id) => `'${id}'`).join(", ");
    expect(countAs(GOV_AGENT_A, `select count(*) from public.event_log where id in (${ids});`)).toBe(3);

    expect(countAs(GOV_AGENT_A, "select count(*) from public.event_log;")).toBeGreaterThanOrEqual(3);
    const outside = "e0e0e0e0-0685-4000-8000-0000000000fe";
    sql(`insert into auth.users (id, email) values ('${outside}', 'fora-0685b@invariant.test') on conflict do nothing;`);
    expect(countAs(outside, `select count(*) from public.event_log where id in (${ids});`)).toBe(0);
  });

  it.each([EVCONVERSATIONWITHOUTENTIDADE, EVNOTAWITHOUTENTIDADE])(
    "conversation/note without entity_id falls into payload.conversation_id: owner and management read it, own colleague does not (%s)",
    (ev) => {
      expect(countAs(GOV_AGENT_B, count(ev))).toBe(1);
      expect(countAs(GOV_MANAGER, count(ev))).toBe(1);
      expect(countAs(GOV_AGENT_A, count(ev))).toBe(0);
    },
  );

  it("Central notice about a conversation follows its visibility by ref_id", () => {

    expect(Number(lastLine(sql(countNotice(AVISODACONVERSATION))))).toBe(1);
    expect(countAs(GOV_AGENT_B, countNotice(AVISODACONVERSATION))).toBe(1);
    expect(countAs(GOV_MANAGER, countNotice(AVISODACONVERSATION))).toBe(1);
    expect(countAs(GOV_AGENT_A, countNotice(AVISODACONVERSATION))).toBe(0);
  });

  it("warning from the Center that it is not for conversation follows belonging to the organization (control)", () => {
    expect(Number(lastLine(sql(countNotice(AVISODECONTACT))))).toBe(1);
    expect(countAs(GOV_AGENT_A, countNotice(AVISODECONTACT))).toBe(1);
  });

  it("viewer reads from the wide view, as in fn_can_view_conversation", () => {
    expect(countAs(GOV_VIEWER, `select count(*) from public.conversations where id = '${GOV_CONV_AGENT_B}';`)).toBe(1);
    for (const ev of [EVCONVERSATION, EV_NOTE, EVMESSAGE]) expect(countAs(GOV_VIEWER, count(ev))).toBe(1);
  });
});

describe("0685 — Out-of-visibility conversation assignment does not block the line", () => {

  const lockedRow = (who: string, expected: string) => {
    const out = sql(`
      set role authenticated;
      begin;
      select set_config('request.jwt.claims', '{"sub":"${who}"}', true);
      select 'n=' || count(*) from public.fn_conversation_assign('${GOV_ORG}', '${GOV_CONV_AGENT_B}', '${GOV_AGENT_A}', 'transfer', '${expected}', true);
      select 'xid=' || (txid_current_if_assigned() is not null);
      rollback;
    `);
    return { linhas: out.match(/n=(\d+)/)?.[1], travou: out.match(/xid=(\w+)/)?.[1] };
  };

  it("hidden conversation: zero lines and no locks", () => {
    expect(lockedRow(GOV_AGENT_A, GOV_AGENT_B)).toEqual({ linhas: "0", travou: "false" });
  });

  it("visible conversation with wrong expected: zero lines, but the line was locked (control)", () => {
    expect(lockedRow(GOV_AGENT_B, GOV_AGENT_A)).toEqual({ linhas: "0", travou: "true" });
  });
});
